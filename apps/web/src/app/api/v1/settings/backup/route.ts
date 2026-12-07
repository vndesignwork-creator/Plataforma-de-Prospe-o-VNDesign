import { ApiError, apiRoute, json } from '@/server/http';
import { sendBackup } from '@/server/services/backup';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/v1/settings/backup — envia já a cópia de segurança (todos os leads em Excel) por email.
 * Só o dono e os administradores: a cópia leva a base de dados toda e, sem destinatário
 * escolhido nas definições, vai para o email de quem carrega no botão (como as cópias
 * guardadas em /backup/snapshots, que já eram só deles).
 */
export const POST = apiRoute(async (_req, ctx) => {
  if (ctx.role !== 'owner' && ctx.role !== 'admin') {
    throw new ApiError(403, 'Sem acesso', 'Só o dono e os administradores enviam a cópia de segurança.');
  }
  return json({ data: await sendBackup(ctx) });
});
