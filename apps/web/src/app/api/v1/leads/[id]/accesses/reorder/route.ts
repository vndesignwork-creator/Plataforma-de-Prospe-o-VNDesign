import { LeadAccessReorderSchema } from '@vndesign/core';
import { apiRoute, json, parseId, parseJson } from '@/server/http';
import { reorderAccesses } from '@/server/services/brand-kit';

/** POST /api/v1/leads/{id}/accesses/reorder — nova ordem dos acessos ({ ids } pela ordem pretendida). */
export const POST = apiRoute<{ id: string }>(async (req, ctx, { id }) => {
  const { ids } = await parseJson(req, LeadAccessReorderSchema);
  return json({ data: await reorderAccesses(ctx, parseId(id), ids) });
});
