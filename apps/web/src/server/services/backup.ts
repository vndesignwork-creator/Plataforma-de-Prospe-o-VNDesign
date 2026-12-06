/**
 * Cópia de segurança semanal: todos os leads (também os arquivados) num Excel,
 * por email, no dia da semana escolhido (cron do resumo diário). O ficheiro é
 * o mesmo da exportação e pode ser reimportado. Liga/desliga em Definições →
 * Funcionalidades.
 */
import { WorkspaceSettingsSchema, todayIso, type WorkspaceSettings } from '@vndesign/core';
import { selectAllPages } from '../batch';
import type { ApiContext } from '../context';
import { ApiError } from '../http';
import { isMailConfigured, sendMail, sendWithAccount } from '../mailer';
import { createSupabaseAdminClient } from '../supabase-admin';
import { systemContext } from '../system-context';
import { leadsToXlsx, type BackupTask } from './export';
import { listAllLeads } from './leads';
import { loadSmtpAccount } from './mail-account';
import { loadServiceCatalog } from './service-catalog';
import { taskInternalReady, taskListsReady } from './tasks';
import { getSettings } from './workspace';
import { problemDetail, reportProblem, resolveProblem } from './platform';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const isoWeekday = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
};

/** Envia já a cópia (botão "Enviar uma cópia agora" e cron). */
export async function sendBackup(ctx: ApiContext): Promise<{ sent_to: string; leads: number }> {
  const settings = await getSettings(ctx);
  const recipient = settings.weekly_backup.recipient || ctx.user.email;
  if (!recipient) throw new ApiError(422, 'Falta o destinatário', 'Indica para que email vai a cópia em Definições → Funcionalidades.');
  const { filename, content, leads, tasks } = await buildBackup(ctx);
  // Fica também guardada na plataforma (mesmo que o email falhe).
  await storeBackup(ctx.workspaceId, filename, content).catch((e) => console.warn('[cópia] guardar', e instanceof Error ? e.message : e));
  const attachment = { filename, content, contentType: XLSX };
  const today = todayIso();
  const text = [
    'Olá!',
    '',
    `Em anexo segue a cópia de segurança semanal dos teus leads (${leads.length}, incluindo os arquivados) e das tarefas (${tasks.length}, as dos leads e as dos cartões).`,
    'Guarda-a numa pasta tua (ex.: Google Drive). Se alguma vez precisares, carrega-a em Definições → Repor a partir de uma cópia: repõe só o que faltar.',
    '',
    'Para mudar o dia ou desligar: Definições → Funcionalidades.',
  ].join('\n');
  const message = {
    to: recipient,
    subject: `Cópia de segurança dos leads — ${today.split('-').reverse().join('/')}`,
    text,
    html: `<p>${text.replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>')}</p>`,
    attachments: [attachment],
  };
  // Pela conta de envio do utilizador; sem ela, pelo SMTP do servidor.
  const account = await loadSmtpAccount(ctx).catch(() => null);
  if (account) await sendWithAccount(account.account, message);
  else if (isMailConfigured()) await sendMail(message);
  else throw new ApiError(422, 'Sem email para enviar', 'Liga a tua conta em Definições → Email de envio para receber a cópia.');

  await saveLastSent(ctx.workspaceId, settings);
  return { sent_to: recipient, leads: leads.length };
}

/** O Excel da cópia: todos os leads (também os arquivados) e, na folha "Tarefas", as tarefas. */
async function buildBackup(ctx: ApiContext): Promise<{ filename: string; content: Buffer; leads: { length: number }; tasks: BackupTask[] }> {
  const [leads, services] = await Promise.all([listAllLeads(ctx, { archived: 'include' }), loadServiceCatalog(ctx)]);
  const tasks = await backupTasks(ctx, leads);
  return { filename: `copia-leads-vndesign-${todayIso()}.xlsx`, content: await leadsToXlsx(leads, services, [], tasks), leads, tasks };
}

// ---------------------------------------------------------------------------
// Cópias guardadas na plataforma (as últimas 8), para repor sem procurar o email.
// ---------------------------------------------------------------------------
const BUCKET = 'backups';
export const KEEP_BACKUPS = 8;

async function storeBackup(workspaceId: string, filename: string, content: Buffer): Promise<string> {
  const storage = createSupabaseAdminClient().storage.from(BUCKET);
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}__${filename}`;
  const { error } = await storage.upload(`${workspaceId}/${name}`, content, { contentType: XLSX, upsert: false });
  if (error) throw new Error(error.message);
  // Só as últimas 8.
  const { data } = await storage.list(workspaceId, { limit: 100, sortBy: { column: 'name', order: 'desc' } });
  const old = (data ?? []).filter((f) => f.name.endsWith('.xlsx')).slice(KEEP_BACKUPS);
  if (old.length) await storage.remove(old.map((f) => `${workspaceId}/${f.name}`));
  return name;
}

/** Guarda já uma cópia (sem email): "Fazer uma cópia agora". */
export async function saveBackupNow(ctx: ApiContext): Promise<{ id: string; leads: number; tasks: number }> {
  const { filename, content, leads, tasks } = await buildBackup(ctx);
  const id = await storeBackup(ctx.workspaceId, filename, content);
  return { id, leads: leads.length, tasks: tasks.length };
}

/** As cópias guardadas (a mais recente primeiro). */
export async function listStoredBackups(ctx: ApiContext): Promise<{ id: string; created_at: string; size: number | null }[]> {
  const { data, error } = await createSupabaseAdminClient().storage.from(BUCKET).list(ctx.workspaceId, { limit: 100, sortBy: { column: 'name', order: 'desc' } });
  if (error) return [];
  return (data ?? [])
    .filter((f) => f.name.endsWith('.xlsx'))
    .map((f) => ({ id: f.name, created_at: f.created_at ?? new Date().toISOString(), size: (f.metadata as { size?: number } | null)?.size ?? null }));
}

/** Uma cópia guardada, como ficheiro (para a reposição). */
export async function storedBackupFile(ctx: ApiContext, id: string): Promise<File> {
  if (!/^[\w.-]+\.xlsx$/.test(id)) throw new ApiError(400, 'Cópia inválida');
  const { data, error } = await createSupabaseAdminClient().storage.from(BUCKET).download(`${ctx.workspaceId}/${id}`);
  if (error || !data) throw new ApiError(404, 'Cópia não encontrada', 'Esta cópia já não está guardada (ficam as últimas 8).');
  return new File([await data.arrayBuffer()], id.split('__').pop() ?? id, { type: XLSX });
}

async function saveLastSent(workspaceId: string, settings: WorkspaceSettings) {
  // Com a chave de serviço: um membro sem permissão de alterar definições também a pode enviar.
  await createSupabaseAdminClient()
    .from('workspaces')
    .update({ settings: { ...settings, weekly_backup: { ...settings.weekly_backup, last_sent_at: new Date().toISOString() } } })
    .eq('id', workspaceId);
}

export interface BackupCronResult {
  workspace_id: string;
  status: 'sent' | 'error' | 'dry_run';
  leads?: number;
  error?: string;
}

/** Cron (todas as manhãs): envia a cópia aos workspaces cujo dia é hoje. */
export async function runWeeklyBackups(options: { dryRun?: boolean; now?: Date } = {}): Promise<BackupCronResult[]> {
  const admin = createSupabaseAdminClient();
  const today = todayIso(options.now);
  const { data, error } = await admin.from('workspaces').select('id, settings');
  if (error) throw new Error(error.message);
  const results: BackupCronResult[] = [];
  for (const row of (data ?? []) as { id: string; settings: unknown }[]) {
    const settings = WorkspaceSettingsSchema.parse(row.settings ?? {});
    const backup = settings.weekly_backup;
    if (!backup.enabled || isoWeekday(today) !== backup.weekday) continue;
    // Uma por semana (o cron pode correr mais do que uma vez no mesmo dia).
    if (backup.last_sent_at && Date.now() - new Date(backup.last_sent_at).getTime() < 6 * 86_400_000) continue;
    if (options.dryRun) {
      results.push({ workspace_id: row.id, status: 'dry_run' });
      continue;
    }
    const ctx = await systemContext(row.id, null);
    if (!ctx) continue;
    try {
      const sent = await sendBackup(ctx);
      results.push({ workspace_id: row.id, status: 'sent', leads: sent.leads });
      await resolveProblem(row.id, 'backup', 'weekly');
    } catch (e) {
      const message = problemDetail(e);
      results.push({ workspace_id: row.id, status: 'error', error: message });
      await reportProblem(row.id, { area: 'backup', key: 'weekly', title: 'A cópia de segurança semanal não foi enviada', detail: message, notify: true });
    }
  }
  return results;
}

/**
 * As tarefas da cópia (folha "Tarefas"): as dos leads e também as que não são de
 * nenhum lead — as dos cartões (listas) e as soltas da página Tarefas, que antes
 * ficavam de fora da cópia e não havia como repor.
 */
async function backupTasks(ctx: ApiContext, leads: readonly { id: string; number: number; company_name: string }[]): Promise<BackupTask[]> {
  const byId = new Map(leads.map((l) => [l.id, l]));
  const out: BackupTask[] = [];
  // Só as tarefas que escreveste: os lembretes da plataforma (renovações, sites em
  // baixo, portefólio) são criados outra vez por ela e, repostos de uma cópia,
  // entravam na página do cliente como se fossem tuas.
  const onlyMine = await taskInternalReady();
  const withLists = await taskListsReady();
  const listTitles = new Map<string, string>();
  if (withLists) {
    const lists = await selectAllPages<{ id: string; title: string }>((from, to) =>
      ctx.supabase.from('task_lists').select('id, title').eq('workspace_id', ctx.workspaceId).order('id').range(from, to),
    );
    for (const l of lists) listTitles.set(l.id, l.title);
  }
  for (let from = 0; from < 50_000; from += 1000) {
    const page = ctx.supabase
      .from('lead_tasks')
      .select(`lead_id, title, due_on, done_at${withLists ? ', list_id' : ''}`)
      .eq('workspace_id', ctx.workspaceId)
      // Pela data e depois pelo id: muitas tarefas criadas de uma vez ficam com a
      // mesma data e, sem o id a desempatar, podiam repetir-se ou faltar entre páginas.
      .order('created_at')
      .order('id')
      .range(from, from + 999);
    const { data, error } = await (onlyMine ? page.eq('internal', false) : page);
    if (error) break;
    for (const t of (data ?? []) as unknown as Row[]) {
      if (t.lead_id) {
        const lead = byId.get(t.lead_id);
        if (lead) out.push({ number: lead.number, company_name: lead.company_name, list: null, title: t.title, due_on: t.due_on, done_at: t.done_at });
        continue;
      }
      out.push({
        number: null,
        company_name: '',
        list: (t.list_id && listTitles.get(t.list_id)) || null,
        title: t.title,
        due_on: t.due_on,
        done_at: t.done_at,
      });
    }
    if ((data?.length ?? 0) < 1000) break;
  }
  return out;
}

type Row = { lead_id: string | null; list_id?: string | null; title: string; due_on: string | null; done_at: string | null };
