/**
 * Garante que a normalização em TypeScript dá o mesmo resultado que as funções
 * SQL (fonte de verdade da deteção de duplicados).
 * Só corre com uma base de dados disponível:
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_KEY=<publishable key> npm test
 */
import { describe, expect, it } from 'vitest';
import { workingDay } from '../src/format';
import { isDirectoryUrl, isSocialUrl } from '../src/links';
import { emailBusinessDomain, normalizeCompanyName, normalizeEmail, websiteKey } from '../src/normalize';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_KEY;

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${await res.text()}`);
  return res.json();
}

const NAMES = [
  'KUBRATECH, UNIPESSOAL, LDA',
  'MOBILITY 24, S.A.',
  'ELECTRO COLINA DO SOL - \nCOMÉRCIO E ASSISTÊNCIA \nA ELECTRODOMÉSTICOS, LDA',
  'Ventura’s Snack Bar',
  'Mineiro – Rodízio Brasileiro (Brandoa)',
  'Clínica Sá',
  'Construções Silva SA',
  'Assoalfra Associação de Solidariedade\nde Alfragide',
  'A Charrua da Quinta Grande',
  'Pão & Companhia, Lda.',
  'Ørsted Æble Œuvre Straße Łódź Þór',
  '--',
];
const WEBSITES = [
  'http://www.ecs.com.pt/',
  'HTTPS://WWW.SFRAA.PT/sobre?x=1#topo',
  'sfraa.pt',
  'https://m.facebook.com/people/Brasa-do-Bairro/100043995408869/',
  'https://casquinha.eatbu.com/?lang=pt',
  'https://www.sluurpy.com/pt/alg%C3%A9s/restaurant/2209799/restaurante-a-casinha',
  'https://www.facebook.com/',
  '--',
];
const LINKS = [
  ...WEBSITES,
  'https://wanderlog.com/list/geoCategory/37054',
  'sluurpy.pt/lisboa/x',
  'https://pt.tripadvisor.pt/Restaurant_Review-g1',
  'https://www.google.com/maps/place/x',
  'https://maps.app.goo.gl/abc',
  'https://user@www.restaurantguru.com:443/x',
  'oquintal.mdig.pt',
  'https://olagar.pt',
  // Com @ no caminho (o nome de utilizador do TikTok e do YouTube) e sem protocolo.
  'https://youtube.com/@canal',
  'https://www.tiktok.com/@padaria',
  '//facebook.com/x',
];
const EMAILS = [' geral@aad.pt', 'Geral@SFRAA.pt ', 'a@x.pt; b@y.pt', 'oliveira@gmail.com', '--'];

describe.skipIf(!url || !key)('paridade TypeScript ↔ SQL', () => {
  it.each(NAMES)('vnd_normalize_company(%j)', async (name) => {
    expect(await rpc('vnd_normalize_company', { p: name })).toBe(normalizeCompanyName(name));
  });
  it.each(WEBSITES)('vnd_website_key(%j)', async (site) => {
    expect(await rpc('vnd_website_key', { p: site })).toBe(websiteKey(site));
  });
  it.each(LINKS)('vnd_is_directory_url(%j)', async (link) => {
    expect(await rpc('vnd_is_directory_url', { p: link })).toBe(isDirectoryUrl(link));
  });
  it.each(LINKS)('vnd_is_social_url(%j)', async (link) => {
    expect(await rpc('vnd_is_social_url', { p: link })).toBe(isSocialUrl(link));
  });
  it.each(['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26'])('vnd_working_day(%j)', async (day) => {
    expect(await rpc('vnd_working_day', { p_settings: {}, p_date: day })).toBe(workingDay(day));
    expect(await rpc('vnd_working_day', { p_settings: { work_weekends: true }, p_date: day })).toBe(workingDay(day, true));
  });
  it.each(EMAILS)('vnd_normalize_email(%j)', async (email) => {
    const normalized = await rpc('vnd_normalize_email', { p: email });
    expect(normalized).toBe(normalizeEmail(email));
    expect(await rpc('vnd_email_business_domain', { p_email: normalized })).toBe(emailBusinessDomain(email));
  });
});
