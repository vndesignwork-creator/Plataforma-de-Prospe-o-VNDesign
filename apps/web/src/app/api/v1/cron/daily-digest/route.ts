import { cronAuthorized } from '@/server/cron-auth';
import { cronStep } from '@/server/cron-step';
import { handleError, json, problemResponse } from '@/server/http';
import { publicOrigin } from '@/lib/public-url';
import { createSupabaseAdminClient } from '@/server/supabase-admin';
import { sendDailyDigests } from '@/server/services/digest';
import { autoArchiveLeads, retryLostLeads } from '@/server/services/leads';
import { sendNotificationEmails } from '@/server/services/team-work';
import { saveDailyAlerts, sendDailyPushes } from '@/server/services/push';
import { runDueSchedules } from '@/server/services/lead-generation-schedules';
import { runWeeklyBackups } from '@/server/services/backup';
import { purgeExpiredTrash } from '@/server/services/lead-trash';
import { purgeOldActivities } from '@/server/services/activity-cleanup';
import { runMonthlyUpdateReminders, saveCoolingAlerts } from '@/server/services/periodic-alerts';
import { runRenewalReminders } from '@/server/services/renewals';
import { runSiteAnniversaries } from '@/server/services/anniversary';
import { runProposalExpiryAlerts } from '@/server/services/proposal-expiry';
import { syncProspectWatch } from '@/server/services/site-monitors';
import { runTimedRules } from '@/server/services/automation';
import { runFreeAuditFollowUps } from '@/server/services/free-audit';
import { runWeeklyReports } from '@/server/services/weekly-report';
import { cronHeartbeat } from '@/server/services/platform';

export const dynamic = 'force-dynamic';

/**
 * GET/POST /api/v1/cron/daily-digest — arquiva os leads "Sem interesse" antigos
 * (nos workspaces com o arquivo automático ligado), traz de volta à prospeção os
 * "agora não" com a data chegada, envia os avisos da equipa por email, envia a cópia de segurança
 * semanal (no dia escolhido), esvazia a reciclagem (mais de 30 dias), apaga os "Lead editado" antigos
 * (onde a limpeza automática está ligada), à segunda-feira avisa dos leads a arrefecer, no dia 1
 * prepara o ponto de situação mensal dos projetos (tarefa + aviso), avisa dos aniversários dos sites entregues há um ano (tarefa + aviso), envia o resumo diário a todos
 * os workspaces com o resumo ativo, avisa das renovações e avenças a chegar (tarefa + aviso), a notificação push a todos os dispositivos
 * subscritos e o mesmo resumo no sino. Autenticação: "Authorization: Bearer CRON_SECRET"
 * (o Vercel Cron envia-o automaticamente). ?dry_run=true não envia.
 */
async function handler(req: Request) {
  if (!cronAuthorized(req)) return problemResponse(401, 'Não autorizado', 'CRON_SECRET em falta ou inválido.');
  try {
    const url = new URL(req.url);
    const dryRun = url.searchParams.get('dry_run') === 'true';
    // Primeiro o arquivo automático, para o resumo já não contar esses leads.
    const archived = await cronStep('arquivo automático', () => autoArchiveLeads(createSupabaseAdminClient(), dryRun));
    // Os leads "agora não" com a data de voltar a tentar chegada voltam à prospeção (e ao resumo de hoje).
    const retried = await cronStep('voltar a tentar', () => retryLostLeads(createSupabaseAdminClient(), dryRun));
    const [results, push, alerts, leadGeneration, backups, trashPurged, notificationEmails, activitiesPurged, cooling, monthlyUpdates, renewals, rules, prospectWatch, freeAuditFollowUps, weeklyReports, anniversaries, proposalExpiryAlerts] = await Promise.all([
      cronStep('resumo diário', () => sendDailyDigests({ appUrl: publicOrigin(req), dryRun })),
      cronStep('notificações push', () => sendDailyPushes({ dryRun })),
      // O mesmo resumo (atrasados e para hoje) no sino do dono e dos administradores.
      cronStep('avisos no sino', () => saveDailyAlerts({ dryRun })),
      // Se o cron dos lembretes não estiver ligado, as pesquisas automáticas correm pelo menos aqui.
      cronStep('pesquisas automáticas', () => runDueSchedules({ appUrl: publicOrigin(req), dryRun })),
      // Cópia de segurança semanal (no dia escolhido em Definições → Funcionalidades).
      cronStep('cópia de segurança', () => runWeeklyBackups({ dryRun })),
      // Reciclagem: o que foi apagado há mais de 30 dias sai de vez.
      cronStep('esvaziar a reciclagem', () => purgeExpiredTrash({ dryRun })),
      // Avisos da equipa por email para quem não tem notificações push.
      cronStep('avisos da equipa', () => sendNotificationEmails({ appUrl: publicOrigin(req), dryRun })),
      // Limpeza automática dos "Lead editado" antigos (só nos workspaces que a ligaram).
      cronStep('limpeza da linha do tempo', () => purgeOldActivities({ dryRun })),
      // Segunda-feira: leads em conversa sem novidades há mais de 14 dias.
      cronStep('leads a arrefecer', () => saveCoolingAlerts({ dryRun })),
      // Dia 1: ponto de situação mensal (tarefa em cada projeto em curso + aviso).
      cronStep('ponto de situação mensal', () => runMonthlyUpdateReminders({ dryRun })),
      // Renovações e avenças com a data a chegar: tarefa + aviso (uma vez por data).
      cronStep('renovações', () => runRenewalReminders({ dryRun })),
      // Regras automáticas que dependem do tempo ("parado na fase há N dias").
      cronStep('regras automáticas', () => runTimedRules({ dryRun })),
      // Leads quentes cujo site se vigia (os de maior pontuação): junta os novos e tira os que saíram.
      cronStep('vigiar sites de leads', () => syncProspectWatch({ dryRun })),
      // Análise grátis: follow-up a quem recebeu o PDF há N dias e não respondeu (uma vez).
      dryRun ? Promise.resolve({ sent: 0, skipped: 0 }) : cronStep('follow-up da análise grátis', () => runFreeAuditFollowUps()),
      // Segunda-feira: o resumo da semana por email ao dono e aos administradores.
      cronStep('resumo da semana', () => runWeeklyReports({ appUrl: publicOrigin(req), dryRun })),
      // Aniversário do site: um ano depois da entrega, tarefa + aviso (uma vez por ano).
      cronStep('aniversários dos sites', () => runSiteAnniversaries({ dryRun })),
      // Propostas enviadas a perder a validade (aviso antes e depois, uma vez cada).
      cronStep('propostas a expirar', () => runProposalExpiryAlerts({ dryRun })),
    ]);
    if (!dryRun) await cronHeartbeat('digest');
    return json({ data: results, push, alerts, archived, retried, lead_generation: leadGeneration, backups, trash_purged: trashPurged, notification_emails: notificationEmails, activities_purged: activitiesPurged, cooling, monthly_updates: monthlyUpdates, renewals, automation_rules: rules, prospect_watch: prospectWatch, free_audit_follow_ups: freeAuditFollowUps, weekly_reports: weeklyReports, site_anniversaries: anniversaries, proposal_expiry: proposalExpiryAlerts });
  } catch (e) {
    return handleError(e);
  }
}

export const GET = handler;
export const POST = handler;
