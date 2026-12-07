/**
 * Comparar o site do lead com os dos concorrentes: corre a mesma análise que o
 * "Analisar site" em cada um e guarda só os números que se comparam. A última
 * comparação fica guardada (substitui a anterior).
 */
import { MAX_COMPETITOR_SITES, ensureUrlProtocol, type CompetitorCompare, type CompetitorSite } from '@vndesign/core';
import { collectAudit } from '../audit/run-audit';
import type { ApiContext } from '../context';
import { ApiError, fromPostgrest } from '../http';
import { getLead } from './leads';
import { listVisibilityChecks } from './ai-visibility';

const SELECT = 'id, name, url, status, pagespeed_mobile, response_ms, https, ssl_valid, has_viewport, cms, error, checked_at';

export async function listCompetitorSites(ctx: ApiContext, leadId: string): Promise<CompetitorSite[]> {
  await getLead(ctx, leadId);
  const { data, error } = await ctx.supabase
    .from('lead_competitor_sites')
    .select(SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', leadId)
    .order('checked_at', { ascending: false });
  if (error) throw fromPostgrest(error);
  return (data ?? []) as CompetitorSite[];
}

/** O mesmo site (sem "www.", sem barra no fim) — para não comparar o lead consigo próprio. */
function sameSite(a: string, b: string): boolean {
  const host = (u: string) => {
    try {
      return new URL(ensureUrlProtocol(u)).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return u.trim().toLowerCase();
    }
  };
  return host(a) === host(b);
}

/**
 * Sugestões de concorrentes: os que o "Aparece nas IAs?" encontrou com site
 * (os que as IAs recomendam em vez deste lead).
 */
export async function suggestedCompetitorSites(ctx: ApiContext, leadId: string): Promise<{ name: string; url: string }[]> {
  const lead = await getLead(ctx, leadId);
  const latest = (await listVisibilityChecks(ctx, leadId)).find((c) => c.status === 'done');
  const seen = new Set<string>();
  const out: { name: string; url: string }[] = [];
  for (const c of latest?.competitors ?? []) {
    if (!c.website) continue;
    if (lead.website && sameSite(lead.website, c.website)) continue;
    const key = c.website.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: c.name, url: c.website });
    if (out.length >= MAX_COMPETITOR_SITES) break;
  }
  return out;
}

/** Analisa cada concorrente e guarda a comparação (substitui a anterior deste lead). */
export async function compareCompetitors(ctx: ApiContext, leadId: string, input: CompetitorCompare): Promise<CompetitorSite[]> {
  const lead = await getLead(ctx, leadId);
  if (lead.anonymized_at) throw new ApiError(422, 'Lead anonimizado', 'Este lead já não tem dados para comparar.');

  const seen = new Set<string>();
  const targets: { name: string | null; url: string }[] = [];
  for (const site of input.sites) {
    const url = ensureUrlProtocol(site.url.trim());
    if (lead.website && sameSite(lead.website, url)) {
      throw new ApiError(422, 'Esse é o site do lead', 'Põe aqui os sites dos concorrentes, não o do próprio lead.');
    }
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ name: site.name, url });
  }
  if (!targets.length) throw new ApiError(422, 'Sem concorrentes', 'Escolhe pelo menos um site para comparar.');

  // Os três ao mesmo tempo: cada análise espera pela pontuação do PageSpeed (10–40 s) e,
  // um a seguir ao outro, a comparação passava dos dois minutos — tempo em que o servidor
  // já cortava o pedido e, no ecrã, parecia que a comparação tinha falhado.
  const rows = await Promise.all(
    targets.map(async (target) => {
      const { record } = await collectAudit(target.url);
      // Sem pontuação de velocidade guarda-se o motivo (limite do PageSpeed, certificado
      // inválido): senão a coluna fica num "—" que não explica nada.
      const pagespeedError = typeof record.metrics.pagespeed_error === 'string' ? record.metrics.pagespeed_error : null;
      return {
        workspace_id: ctx.workspaceId,
        lead_id: leadId,
        name: target.name,
        url: target.url,
        status: record.status,
        pagespeed_mobile: record.pagespeed_mobile,
        response_ms: record.response_ms,
        https: record.https,
        ssl_valid: record.ssl_valid,
        has_viewport: record.has_viewport,
        cms: record.cms,
        error: (record.error ?? pagespeedError)?.slice(0, 500) ?? null,
        checked_at: new Date().toISOString(),
      } satisfies Record<string, unknown>;
    }),
  );

  const { error: clearError } = await ctx.supabase
    .from('lead_competitor_sites')
    .delete()
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', leadId);
  if (clearError) throw fromPostgrest(clearError);
  const { data, error } = await ctx.supabase.from('lead_competitor_sites').insert(rows).select(SELECT);
  if (error) throw fromPostgrest(error);
  return (data ?? []) as CompetitorSite[];
}
