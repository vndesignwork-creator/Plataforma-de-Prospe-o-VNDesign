/**
 * Cifra dos segredos guardados na base de dados (AES-256-GCM): as palavras-passe
 * dos acessos dos clientes, a da conta de envio de email, as chaves de IA e a do
 * Turnstile.
 *
 * A chave de cifra vem de AI_KEYS_SECRET ou, se não existir, da SUPABASE_SECRET_KEY
 * (HKDF).
 *
 * **Trocar de chave sem perder nada:** põe a nova em AI_KEYS_SECRET e, se já havia
 * uma AI_KEYS_SECRET antes, a antiga em AI_KEYS_SECRET_PREVIOUS (vindo da chave do
 * Supabase não é preciso: essa é sempre tentada). O que foi cifrado com a antiga
 * continua a abrir, e o que se gravar de novo já usa a nova. Depois corre
 * `npm run recifrar` para passar tudo para a nova.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const VERSION = 'v1';

/**
 * A chave em uso primeiro e, a seguir, as anteriores: para trocar de chave sem
 * perder o que já está cifrado. A chave do Supabase entra sempre como anterior,
 * porque era ela que cifrava antes de existir a AI_KEYS_SECRET.
 */
function secrets(): string[] {
  const supabase = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const current = process.env.AI_KEYS_SECRET?.trim() || supabase;
  if (!current) throw new Error('Falta AI_KEYS_SECRET (ou SUPABASE_SECRET_KEY) no servidor para cifrar os segredos guardados.');
  const older = [process.env.AI_KEYS_SECRET_PREVIOUS?.trim(), supabase];
  return [current, ...older.filter((s): s is string => Boolean(s) && s !== current)];
}

function masterKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'vndesign-leads', 'ai-provider-keys', 32));
}

/** Cifra sempre com a chave em uso (nunca com a anterior). */
export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(secrets()[0]), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.');
}

/** Tenta a chave em uso e, se não abrir, a anterior. null = não abre com nenhuma (chave perdida ou texto adulterado). */
export function openSecret(sealed: string): string | null {
  const [version, iv, tag, data] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || !data) return null;
  for (const secret of secrets()) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', masterKey(secret), Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      // chave errada: tenta a seguinte
    }
  }
  return null;
}

/** Já está cifrado com a chave em uso? (serve ao comando que troca a chave). */
export function sealedWithCurrentKey(sealed: string): boolean {
  const [version, iv, tag, data] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || !data) return false;
  try {
    const decipher = createDecipheriv('aes-256-gcm', masterKey(secrets()[0]), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]);
    return true;
  } catch {
    return false;
  }
}

/** "…a1b2" — só para reconhecer a chave, sem a revelar. */
export function keyHint(key: string): string {
  return `…${key.slice(-4)}`;
}

/** Assina um valor curto (ex.: "leadId.momento"): `valor.assinatura`, para ligações públicas que não se podem adivinhar. */
function signingKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'vndesign-leads', `sign:${purpose}`, 32));
}

export function signValue(value: string, purpose: string): string {
  const mac = createHmac('sha256', signingKey(secrets()[0], purpose)).update(value).digest('base64url').slice(0, 22);
  return `${Buffer.from(value).toString('base64url')}.${mac}`;
}

/** O valor assinado, ou null se a assinatura não bater certo. */
export function verifySigned(signed: string, purpose: string): string | null {
  const [encoded, mac] = signed.split('.');
  if (!encoded || !mac) return null;
  const value = Buffer.from(encoded, 'base64url').toString('utf8');
  const a = Buffer.from(mac);
  // Durante uma troca de chave, as assinaturas feitas com a anterior continuam válidas.
  for (const secret of secrets()) {
    const b = Buffer.from(createHmac('sha256', signingKey(secret, purpose)).update(value).digest('base64url').slice(0, 22));
    if (a.length === b.length && timingSafeEqual(a, b)) return value;
  }
  return null;
}
