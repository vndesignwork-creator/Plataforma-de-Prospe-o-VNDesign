import { publicOrigin } from '@/lib/public-url';
import { cronAuthorized } from '@/server/cron-auth';
import { cronStep } from '@/server/cron-step';
import { handleError, json, problemResponse } from '@/server/http';
import { sendTaskReminders } from '@/server/services/push';
import { runDueSchedules } from '@/server/services/lead-generation-schedules';
import { checkAllInboxes } from '@/server/services/inbox';
import { advancePomodoros } from '@/server/services/pomodoro';
import { runSiteMonitors } from '@/server/services/site-monitors';
import { cronHeartbeat } from '@/server/services/platform';

export const dynamic = 'force-dynamic';

/**
 * GET/POST /api/v1/cron/reminders — envia as notificações dos lembretes das
 * tarefas que já chegaram à hora, lança as pesquisas automáticas do gerador
 * de leads, lê as caixas de entrada (respostas dos leads, de 10 em 10 minutos),
 * avança os pomodoros que acabaram com a
 * app fechada (notificação "Pausa" / "Volta ao trabalho") e verifica os sites dos
 * clientes vigiados (de hora a hora cada um).
 * Chamar de 5 em 5 minutos (tarefa agendada do servidor).
 * Autenticação: "Authorization: Bearer CRON_SECRET". ?dry_run=true não envia.
 */
async function handler(req: Request) {
  if (!cronAuthorized(req)) return problemResponse(401, 'Não autorizado', 'CRON_SECRET em falta ou inválido.');
  try {
    const dryRun = new URL(req.url).searchParams.get('dry_run') === 'true';
    // Um problema num deles nunca pode parar os outros nem o sinal de vida do cron.
    const [data, leadGeneration, replies, pomodoros, sites] = await Promise.all([
      cronStep('lembretes das tarefas', () => sendTaskReminders({ dryRun })),
      cronStep('pesquisas automáticas', () => runDueSchedules({ appUrl: publicOrigin(req), dryRun })),
      cronStep('caixas de entrada', () => checkAllInboxes({ dryRun })),
      cronStep('pomodoros', () => advancePomodoros({ dryRun })),
      cronStep('vigilância dos sites', () => runSiteMonitors({ dryRun })),
    ]);
    // Estado da plataforma: as tarefas automáticas correram (se pararem, a plataforma avisa).
    if (!dryRun) await cronHeartbeat('reminders');
    return json({ data, lead_generation: leadGeneration, replies, pomodoros, sites });
  } catch (e) {
    return handleError(e);
  }
}

export const GET = handler;
export const POST = handler;
