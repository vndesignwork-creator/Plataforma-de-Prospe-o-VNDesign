#!/usr/bin/env node
/**
 * Troca a chave que cifra os segredos guardados (AI_KEYS_SECRET).
 *
 *   npm run recifrar              → mostra o que ia mudar, sem gravar nada
 *   npm run recifrar -- --gravar  → grava
 *
 * Abre cada segredo com a chave ANTIGA e volta a cifrá-lo com a NOVA. Toca em:
 *   lead_accesses.secret_ciphertext   (palavras-passe dos acessos dos clientes)
 *   mail_accounts.password_ciphertext (conta de envio de email)
 *   ai_providers.api_key_ciphertext   (chaves de IA)
 *   workspaces.settings->free_audit->turnstile_secret
 *
 * A cifra é a mesma de apps/web/src/server/ai/secret-box.ts — se um dia lá mudar,
 * tem de mudar aqui também, senão a aplicação deixa de abrir o que este comando grava.
 *
 * Nada é gravado sem antes abrir de novo o texto cifrado e confirmar que dá o mesmo
 * de origem. Um segredo que não abra com nenhuma das chaves fica como está.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { cleanSecret, readEnvFile } from './lib.mjs';

const VERSION = 'v1';
const GRAVAR = process.argv.includes('--gravar');
/** Só para testes: deixa correr contra o Supabase local. */
const LOCAL = process.argv.includes('--local');

const masterKey = (secret) => Buffer.from(hkdfSync('sha256', secret, 'vndesign-leads', 'ai-provider-keys', 32));

function seal(plain, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(secret), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

function open(sealed, secret) {
  const [version, iv, tag, data] = String(sealed).split('.');
  if (version !== VERSION || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', masterKey(secret), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Chaves e ligação
// -----------------------------------------------------------------------------
// O .env.hostinger.local (produção) manda sobre tudo: senão o .env.local do
// desenvolvimento apontava este comando ao Supabase local, que é a base errada.
const env = { ...readEnvFile('apps/web/.env.local'), ...process.env, ...readEnvFile('.env.hostinger.local') };
const url = (env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const service = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
const nova = cleanSecret(env.AI_KEYS_SECRET || '');
// Sem AI_KEYS_SECRET_PREVIOUS, a chave antiga é a do Supabase (o que a aplicação usava).
const antiga = cleanSecret(env.AI_KEYS_SECRET_PREVIOUS || service || '');

const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

if (!url || !service) fail('Faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SECRET_KEY (no .env.hostinger.local ou no ambiente).');
if (!LOCAL && /^https?:\/\/(127\.|localhost|0\.0\.0\.0|\[::1\])/.test(url)) {
  fail(`Isto aponta para o Supabase local (${url}), não para o de produção.\nConfirma que o .env.hostinger.local tem o NEXT_PUBLIC_SUPABASE_URL e a SUPABASE_SECRET_KEY do projeto na nuvem.\n(Para recifrar de propósito a base local, acrescenta --local.)`);
}
if (!nova) fail('Falta AI_KEYS_SECRET: é a chave NOVA, a que fica a valer.');
if (!antiga) fail('Falta AI_KEYS_SECRET_PREVIOUS: é a chave ANTIGA, a que cifrou o que está guardado.');
if (nova === antiga) fail('AI_KEYS_SECRET e AI_KEYS_SECRET_PREVIOUS são iguais: não há nada para trocar.');
if (nova.length < 32) fail(`A chave nova só tem ${nova.length} carateres. Usa 40 ou mais.`);

const rest = async (path, init = {}) => {
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};

console.log(`\nProjeto: ${url}`);
// Só o tamanho: nem um pedaço das chaves vai para o ecrã (podia acabar num screenshot).
console.log(`Chave antiga: ${antiga.length} carateres`);
console.log(`Chave nova:   ${nova.length} carateres`);
console.log(GRAVAR ? '\nModo: GRAVAR\n' : '\nModo: só mostrar (usa --gravar para gravar a sério)\n');

const total = { ok: 0, ja: 0, falhou: 0 };

/** Recifra uma coluna de texto de uma tabela. */
async function coluna(tabela, campo) {
  const rows = await rest(`${tabela}?select=id,${campo}&${campo}=not.is.null`);
  for (const row of rows) {
    const sealed = row[campo];
    if (open(sealed, nova) !== null) {
      total.ja += 1;
      continue;
    }
    const plain = open(sealed, antiga);
    if (plain === null) {
      total.falhou += 1;
      console.log(`  ! ${tabela} ${row.id}: não abre com nenhuma das chaves — fica como está`);
      continue;
    }
    const novo = seal(plain, nova);
    if (open(novo, nova) !== plain) fail(`${tabela} ${row.id}: o texto recifrado não volta a abrir. Nada foi gravado.`);
    if (GRAVAR) await rest(`${tabela}?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ [campo]: novo }) });
    total.ok += 1;
  }
  console.log(`  ${tabela}.${campo}: ${rows.length} com valor`);
}

/** O Turnstile vive dentro do JSON das definições do workspace. */
async function turnstile() {
  const rows = await rest('workspaces?select=id,settings');
  for (const row of rows) {
    const sealed = row.settings?.free_audit?.turnstile_secret;
    if (!sealed) continue;
    if (open(sealed, nova) !== null) {
      total.ja += 1;
      continue;
    }
    const plain = open(sealed, antiga);
    if (plain === null) {
      total.falhou += 1;
      console.log(`  ! workspaces ${row.id} (turnstile): não abre com nenhuma das chaves`);
      continue;
    }
    const novo = seal(plain, nova);
    if (open(novo, nova) !== plain) fail(`workspaces ${row.id}: o texto recifrado não volta a abrir. Nada foi gravado.`);
    const settings = { ...row.settings, free_audit: { ...row.settings.free_audit, turnstile_secret: novo } };
    if (GRAVAR) await rest(`workspaces?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ settings }) });
    total.ok += 1;
  }
  console.log('  workspaces.settings → turnstile_secret');
}

try {
  await coluna('lead_accesses', 'secret_ciphertext');
  await coluna('mail_accounts', 'password_ciphertext');
  await coluna('ai_providers', 'api_key_ciphertext');
  await turnstile();
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}

console.log(`\n${GRAVAR ? 'Recifrados' : 'A recifrar'}: ${total.ok} · já na chave nova: ${total.ja} · não abriram: ${total.falhou}`);
if (!GRAVAR) console.log('\nNada foi gravado. Corre outra vez com --gravar quando estiveres pronto.');
else if (total.falhou) console.log('\n! Os que não abriram ficaram como estavam: volta a escrevê-los na plataforma.');
else console.log('\n✔ Já podes tirar o AI_KEYS_SECRET_PREVIOUS das variáveis do servidor.');
console.log('');
