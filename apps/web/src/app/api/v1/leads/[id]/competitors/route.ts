import { CompetitorCompareSchema } from '@vndesign/core';
import { apiRoute, json, parseId, parseJson } from '@/server/http';
import { compareCompetitors, listCompetitorSites, suggestedCompetitorSites } from '@/server/services/competitors';

// Comparar analisa até três sites (o PageSpeed leva 10–40 s em cada um).
export const runtime = 'nodejs';
export const maxDuration = 120;

type Params = { id: string };

/** GET /api/v1/leads/{id}/competitors — a última comparação e sugestões de concorrentes. */
export const GET = apiRoute<Params>(async (_req, ctx, { id }) => {
  const leadId = parseId(id);
  const [sites, suggestions] = await Promise.all([listCompetitorSites(ctx, leadId), suggestedCompetitorSites(ctx, leadId)]);
  return json({ data: { sites, suggestions } });
});

/** POST /api/v1/leads/{id}/competitors — analisa os sites dados e guarda a comparação. */
export const POST = apiRoute<Params>(async (req, ctx, { id }) => {
  const input = await parseJson(req, CompetitorCompareSchema);
  return json({ data: await compareCompetitors(ctx, parseId(id), input) });
});
