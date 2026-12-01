/**
 * Comparar o site do lead com os dos concorrentes: velocidade (PageSpeed e
 * tempo de resposta), telemóvel e HTTPS lado a lado — e a frase pronta para
 * pôr no email ("o site do X abre em 1,2 s; o seu em 5,8 s").
 */
import { z } from 'zod';

/** Quantos concorrentes se comparam de uma vez (cada um é uma análise completa). */
export const MAX_COMPETITOR_SITES = 3;

export const CompetitorSiteSchema = z
  .object({
    id: z.uuid(),
    name: z.string().nullable().meta({ description: 'Nome do concorrente (null = mostra-se o domínio)' }),
    url: z.string(),
    status: z.enum(['done', 'error']),
    pagespeed_mobile: z.int().nullable(),
    response_ms: z.int().nullable(),
    https: z.boolean().nullable(),
    ssl_valid: z.boolean().nullable(),
    has_viewport: z.boolean().nullable(),
    cms: z.string().nullable(),
    error: z.string().nullable(),
    checked_at: z.string(),
  })
  .meta({ id: 'CompetitorSite' });
export type CompetitorSite = z.infer<typeof CompetitorSiteSchema>;

export const CompetitorCompareSchema = z
  .object({
    sites: z
      .array(
        z.object({
          url: z.string().trim().min(1, { error: 'Falta o endereço do site.' }).max(500),
          name: z.string().trim().max(200).nullish().transform((v) => v || null),
        }),
      )
      .min(1, { error: 'Escolhe pelo menos um concorrente.' })
      .max(MAX_COMPETITOR_SITES, { error: `No máximo ${MAX_COMPETITOR_SITES} concorrentes de cada vez.` }),
  })
  .meta({ id: 'CompetitorCompare' });
export type CompetitorCompare = z.output<typeof CompetitorCompareSchema>;

/** O que se compara: o site do lead e o de cada concorrente têm os mesmos números. */
export interface SiteNumbers {
  name?: string | null;
  url?: string | null;
  pagespeed_mobile: number | null;
  response_ms: number | null;
  has_viewport?: boolean | null;
  https?: boolean | null;
}

/** "1,2 s" a partir de milissegundos. */
export function seconds(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined) return null;
  return `${(ms / 1000).toLocaleString('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
}

/** O domínio, sem "www." nem caminho (para mostrar quando não se sabe o nome). */
export function siteName(site: Pick<SiteNumbers, 'name' | 'url'>): string {
  if (site.name) return site.name;
  const url = site.url ?? '';
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** O concorrente que está melhor (PageSpeed primeiro; empatado, o mais rápido a responder). */
export function bestCompetitor<T extends SiteNumbers>(competitors: readonly T[]): T | null {
  const usable = competitors.filter((c) => c.pagespeed_mobile !== null || c.response_ms !== null);
  if (!usable.length) return null;
  return [...usable].sort((a, b) => {
    const score = (b.pagespeed_mobile ?? -1) - (a.pagespeed_mobile ?? -1);
    if (score !== 0) return score;
    return (a.response_ms ?? Number.MAX_SAFE_INTEGER) - (b.response_ms ?? Number.MAX_SAFE_INTEGER);
  })[0]!;
}

/**
 * A frase para o email, quando o lead está pior do que o melhor concorrente.
 * null quando não há com que comparar, ou quando o lead não está pior (não se
 * manda um email a dizer que o site do lead está melhor do que o do vizinho).
 */
export function comparisonSentence(lead: SiteNumbers, competitors: readonly SiteNumbers[]): string | null {
  const best = bestCompetitor(competitors);
  if (!best) return null;

  const fasterBy =
    lead.response_ms !== null && best.response_ms !== null && lead.response_ms - best.response_ms >= 500
      ? `abre em ${seconds(best.response_ms)}, o seu em ${seconds(lead.response_ms)}`
      : null;
  const better =
    lead.pagespeed_mobile !== null && best.pagespeed_mobile !== null && best.pagespeed_mobile - lead.pagespeed_mobile >= 10
      ? `tem ${best.pagespeed_mobile}/100 de velocidade no telemóvel, o seu tem ${lead.pagespeed_mobile}/100`
      : null;
  const mobile = lead.has_viewport === false && best.has_viewport === true ? 'está preparado para telemóvel, o seu não' : null;
  const secure = lead.https === false && best.https === true ? 'abre em ligação segura (cadeado), o seu não' : null;

  const parts = [fasterBy, better, mobile, secure].filter(Boolean) as string[];
  if (!parts.length) return null;
  const nome = siteName(best);
  const lista = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]!}`;
  return `O site de ${nome} ${lista}.`;
}
