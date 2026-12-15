/**
 * "Partilhar → VNDesign Leads": transforma o que chegou do Google Maps, do
 * Instagram, do Facebook ou de um site num lead novo (por gravar).
 *  - Google Maps: resolve o link curto (sem abrir a página da Google) para ler o
 *    nome; com GOOGLE_PLACES_API_KEY pede também o telefone, o site e a morada.
 *  - Site: lê a página (com a mesma proteção da análise de sites) para o nome,
 *    o telefone e o email.
 */
import {
  businessStatusFromGoogle,
  cityFromAddress,
  formatSharedPhone,
  looksLikeAddress,
  nameFromSocialText,
  pageContacts,
  parseMapsPlaceUrl,
  prettifyHandle,
  shareLinkKind,
  socialHandle,
  splitShared,
  type BusinessStatus,
  type SharePayload,
  type SharedLeadDraft,
} from '@vndesign/core';
import { safeGet } from '../audit/safe-request';
import { ApiError } from '../http';

const PLACES_ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';

/** Segue o link curto do Maps até ao endereço longo (para antes de abrir a página da Google). */
async function resolveMapsLink(url: string): Promise<string> {
  if (!/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(url)) return url;
  try {
    const res = await safeGet(url, {
      timeoutMs: 8_000,
      maxBytes: 100_000,
      maxRedirects: 4,
      stopAt: (next) => /\/maps\/place\/|[?&]q=/.test(next.toString()) || next.hostname.startsWith('consent.'),
    });
    return res.url;
  } catch {
    return url;
  }
}

type Place = { name: string | null; address: string | null; phone: string | null; website: string | null; status: BusinessStatus | null };

/**
 * Resultado da procura no Google: distingue "a Google respondeu e não há nada"
 * de "a Google recusou ou não respondeu".
 *
 * A diferença importa: quem grava a resposta na ficha do lead não pode tomar uma
 * recusa por uma ausência — marcaria como inexistente um negócio que está aberto.
 */
type PlaceSearch = { ok: true; places: Place[] } | { ok: false; motivo: string };

async function searchPlace(query: string): Promise<PlaceSearch> {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return { ok: false, motivo: 'Falta a chave do Google Maps (GOOGLE_PLACES_API_KEY) nas definições do servidor.' };
  if (!query.trim()) return { ok: true, places: [] };
  try {
    const res = await fetch(process.env.GOOGLE_PLACES_ENDPOINT || PLACES_ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.businessStatus',
      },
      // Cinco candidatos, não um: o primeiro resultado de um nome curto pode ser
      // outra empresa. Quem grava a resposta confirma qual é a certa (ver `confirma`).
      body: JSON.stringify({ textQuery: query, languageCode: 'pt-PT', regionCode: 'PT', pageSize: 5 }),
      signal: AbortSignal.timeout(8_000),
    });
    const json = (await res.json().catch(() => null)) as {
      places?: { displayName?: { text?: string }; formattedAddress?: string; nationalPhoneNumber?: string; internationalPhoneNumber?: string; websiteUri?: string; businessStatus?: string }[];
      error?: { message?: string };
    } | null;
    if (!res.ok) {
      return {
        ok: false,
        motivo: `A Google respondeu: ${json?.error?.message ?? `HTTP ${res.status}`}. Confirma a chave GOOGLE_PLACES_API_KEY, que a Places API (New) está ativada e que os endereços do servidor (IPv4 e IPv6) estão autorizados na chave.`,
      };
    }
    return {
      ok: true,
      places: (json?.places ?? []).map((p) => ({
        name: p.displayName?.text ?? null,
        address: p.formattedAddress ?? null,
        phone: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
        website: p.websiteUri ?? null,
        status: businessStatusFromGoogle(p.businessStatus),
      })),
    };
  } catch (error) {
    return { ok: false, motivo: `Não foi possível falar com o Google Maps: ${error instanceof Error ? error.message : 'erro desconhecido'}.` };
  }
}

/**
 * Google Places como extra: se falhar, fica sem resposta e o resto segue.
 * Usado a enriquecer contactos, onde não saber é aceitável.
 */
export async function lookupPlace(query: string): Promise<Place | null> {
  const r = await searchPlace(query);
  return r.ok ? (r.places[0] ?? null) : null;
}

/**
 * Google Places quando a resposta vai ser guardada na ficha:
 *  - uma recusa dá erro, nunca passa por "não encontrado";
 *  - e `confirma` decide qual dos candidatos é mesmo a empresa do lead. Sem isso,
 *    um nome curto ("LMFL") traz a primeira empresa parecida e a ficha ficaria
 *    com o estado de outra casa.
 */
export async function lookupPlaceOrThrow(query: string, confirma?: (p: Place) => boolean): Promise<Place | null> {
  const r = await searchPlace(query);
  if (!r.ok) throw new ApiError(502, 'Google Maps', r.motivo);
  if (!confirma) return r.places[0] ?? null;
  return r.places.find(confirma) ?? null;
}

/** Nome, telefone e email a partir do site. */
async function readWebsite(url: string): Promise<{ title: string | null; phone: string | null; email: string | null } | null> {
  try {
    const page = await safeGet(url, { timeoutMs: 10_000, maxBytes: 1_500_000 });
    if (page.status >= 400) return null;
    const found = pageContacts(page.body);
    return { title: found.title, phone: found.phones[0] ?? null, email: found.emails[0] ?? null };
  } catch {
    return null;
  }
}

export async function parseSharedLead(payload: SharePayload): Promise<SharedLeadDraft> {
  const { urls, lines } = splitShared(payload);
  const draft: SharedLeadDraft = {
    company_name: null,
    website: null,
    phone: null,
    email: null,
    address: null,
    city: null,
    source_url: null,
    channel: null,
    found: [],
  };
  const note = (what: string) => {
    if (!draft.found.includes(what)) draft.found.push(what);
  };

  const maps = urls.find((u) => shareLinkKind(u) === 'maps') ?? null;
  const social = urls.find((u) => shareLinkKind(u) === 'instagram' || shareLinkKind(u) === 'facebook') ?? null;
  const website = urls.find((u) => shareLinkKind(u) === 'website') ?? null;
  const textLines = lines.filter((l) => !/^(veja|see|check out|olha)\b/i.test(l) || /\(@/.test(l));

  // Texto partilhado pelo Maps: "Nome\nMorada\n<link>".
  const address = textLines.find(looksLikeAddress) ?? null;
  if (address) draft.address = address;

  if (maps) {
    draft.source_url = maps;
    draft.channel = 'google_maps';
    const place = parseMapsPlaceUrl(await resolveMapsLink(maps));
    draft.company_name = place.name?.split(',')[0]?.trim() || textLines.find((l) => l !== address) || null;
    if (draft.company_name) note('Google Maps');
  }
  if (social) {
    const kind = shareLinkKind(social) as 'instagram' | 'facebook';
    if (kind === 'instagram') draft.channel ??= 'instagram';
    draft.source_url ??= social;
    const handle = socialHandle(social);
    draft.company_name ??= nameFromSocialText(lines) ?? (handle ? prettifyHandle(handle) : null);
    if (draft.company_name) note(kind === 'instagram' ? 'Instagram' : 'Facebook');
  }
  if (!draft.company_name) draft.company_name = textLines.find((l) => l !== address && l.length <= 120) ?? null;

  // Google Places (opcional): telefone, site e morada.
  if (maps || (draft.company_name && address)) {
    const place = await lookupPlace([draft.company_name, draft.address].filter(Boolean).join(', '));
    if (place) {
      draft.company_name = draft.company_name ?? place.name;
      draft.address = place.address ?? draft.address;
      draft.phone = place.phone ? formatSharedPhone(place.phone) : null;
      draft.website = place.website;
      note('Google (telefone e site)');
    }
  }

  draft.website ??= website;
  if (draft.website && (!draft.phone || !draft.email || !draft.company_name)) {
    const site = await readWebsite(draft.website);
    if (site) {
      draft.company_name ??= site.title;
      draft.phone ??= site.phone ? formatSharedPhone(site.phone) : null;
      draft.email ??= site.email;
      note('site da empresa');
    }
  }
  draft.city = cityFromAddress(draft.address);
  if (draft.company_name) draft.company_name = draft.company_name.slice(0, 200);
  return draft;
}
