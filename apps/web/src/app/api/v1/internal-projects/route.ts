import { InternalProjectCreateSchema } from '@vndesign/core';
import { apiRoute, json, parseJson } from '@/server/http';
import { createInternalProject, listInternalProjects } from '@/server/services/internal-projects';

/** GET /api/v1/internal-projects — "Os meus projetos" (os que são meus, não de clientes). */
export const GET = apiRoute(async (_req, ctx) => json({ data: await listInternalProjects(ctx) }));

/** POST /api/v1/internal-projects — cria um projeto próprio. */
export const POST = apiRoute(async (req, ctx) => {
  const input = await parseJson(req, InternalProjectCreateSchema);
  return json({ data: await createInternalProject(ctx, input) }, { status: 201 });
});
