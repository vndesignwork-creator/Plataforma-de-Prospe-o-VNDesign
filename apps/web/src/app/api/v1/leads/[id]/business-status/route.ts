import { apiRoute, json, parseId } from '@/server/http';
import { checkBusinessStatus } from '@/server/services/business-status';

export const maxDuration = 30;
type Params = { id: string };

/** POST /api/v1/leads/{id}/business-status — pergunta ao Google Maps se o negócio ainda está aberto (guarda no lead). */
export const POST = apiRoute<Params>(async (_req, ctx, { id }) => json({ data: await checkBusinessStatus(ctx, parseId(id)) }));
