import { apiRoute, json } from '@/server/http';
import { planB } from '@/server/services/plan-b';

/** GET /api/v1/plan-b — o essencial para alguém assumir o negócio (sem palavras-passe). */
export const GET = apiRoute(async (_req, ctx) => json({ data: await planB(ctx) }));
