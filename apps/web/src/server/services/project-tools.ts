/**
 * Ferramentas dos projetos: prazo e fase, link para o cliente, rondas de
 * revisão, registo de horas, ficheiros/entregas, calendário e a página de
 * acompanhamento (/p/<código>, sem sessão).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  PIN_IMAGE_MAX_BYTES,
  PIN_IMAGE_TYPES,
  type DeliverablePin,
  type DeliverablePinCreate,
  type DeliverablePinUpdate,
  pinTaskTitle,
  DEFAULT_PROJECT_INFO,
  PROJECT_STAGE_LABELS,
  WorkspaceSettingsSchema,
  entrySeconds,
  hourlyRate,
  summarizePayments,
  timeByTask,
  todayIso,
  type CalendarEvent,
  type ProjectDeliverable,
  type ProjectDeliverableCreate,
  type ProjectDeliverableUpdate,
  type ProjectInfo,
  type ProjectInfoUpdate,
  type ProjectRevision,
  type ProjectRevisionCreate,
  type ProjectStartResult,
  type ProjectTime,
  type RunningTimer,
  type SharedProject,
  type TimeEntry,
  type TimeEntryCreate,
  type TimeEntryUpdate,
  type ClientDeliverableAction,
  type ProjectExpense,
  type ProjectExpenseCreate,
  projectProfit,
} from '@vndesign/core';
import type { ApiContext } from '../context';
import { selectAllInBatches, selectInBatches } from '../batch';
import { ApiError, fromPostgrest } from '../http';
import { createSupabaseAdminClient } from '../supabase-admin';
import { getLead } from './leads';
import { createTask, setTaskDone, taskInternalReady } from './tasks';
import { alertUser } from './push';

async function logActivity(ctx: ApiContext, leadId: string, type: string, body: string | null, payload: Record<string, unknown> = {}) {
  await ctx.supabase.from('lead_activities').insert({
    workspace_id: ctx.workspaceId,
    lead_id: leadId,
    type,
    body,
    payload,
    actor_user_id: ctx.user.id,
  });
}

// -----------------------------------------------------------------------------
// Prazo, fase e link do cliente
// -----------------------------------------------------------------------------

const INFO_SELECT = 'lead_id, due_on, stage, revisions_included, share_token, manual_notes';
type InfoRow = ProjectInfo & { lead_id: string };
const toInfo = (row: InfoRow | null | undefined): ProjectInfo =>
  row
    ? {
        due_on: row.due_on,
        stage: row.stage,
        revisions_included: row.revisions_included,
        share_token: row.share_token,
        manual_notes: row.manual_notes ?? null,
      }
    : { ...DEFAULT_PROJECT_INFO };

/** Prazo, fase, revisões incluídas e link de vários projetos (sem linha = valores por omissão). */
export async function projectInfoMap(ctx: ApiContext, leadIds: string[]): Promise<Map<string, ProjectInfo>> {
  const map = new Map<string, ProjectInfo>();
  if (!leadIds.length) return map;
  const rows = await selectInBatches<InfoRow>(leadIds, (batch) =>
    ctx.supabase.from('lead_projects').select(INFO_SELECT).eq('workspace_id', ctx.workspaceId).in('lead_id', batch),
  );
  for (const row of rows) map.set(row.lead_id, toInfo(row));
  return map;
}

export async function getProjectInfo(ctx: ApiContext, leadId: string): Promise<ProjectInfo> {
  await getLead(ctx, leadId);
  return (await projectInfoMap(ctx, [leadId])).get(leadId) ?? { ...DEFAULT_PROJECT_INFO };
}

async function saveInfo(ctx: ApiContext, leadId: string, patch: Partial<ProjectInfo>): Promise<ProjectInfo> {
  const { data, error } = await ctx.supabase
    .from('lead_projects')
    .upsert({ lead_id: leadId, workspace_id: ctx.workspaceId, ...patch }, { onConflict: 'lead_id' })
    .select(INFO_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  return toInfo(data as InfoRow);
}

export async function updateProjectInfo(ctx: ApiContext, leadId: string, patch: ProjectInfoUpdate): Promise<ProjectInfo> {
  const before = await getProjectInfo(ctx, leadId);
  const info = await saveInfo(ctx, leadId, patch);
  if (patch.stage && patch.stage !== before.stage) {
    await logActivity(ctx, leadId, 'project_stage_changed', null, { from: before.stage, to: patch.stage, label: PROJECT_STAGE_LABELS[patch.stage] });
  }
  return info;
}

/** Prepara o projeto (o mesmo que acontece sozinho ao passar a Cliente), completando o que faltar. */
export async function startProject(ctx: ApiContext, leadId: string): Promise<ProjectStartResult> {
  await getLead(ctx, leadId);
  const { data, error } = await ctx.supabase.rpc('start_project', { p_lead_id: leadId });
  if (error) throw fromPostgrest(error, 'Lead não encontrado');
  if (!data) throw new ApiError(422, 'Lead arquivado ou anonimizado', 'Não é possível preparar o projeto deste lead.');
  return data as ProjectStartResult;
}

/** Liga, desliga ou renova o link da página do cliente. */
export async function setProjectShare(ctx: ApiContext, leadId: string, input: { enabled: boolean; regenerate: boolean }): Promise<ProjectInfo> {
  const before = await getProjectInfo(ctx, leadId);
  const token = input.enabled ? (input.regenerate || !before.share_token ? randomBytes(18).toString('base64url') : before.share_token) : null;
  return saveInfo(ctx, leadId, { share_token: token });
}

// -----------------------------------------------------------------------------
// Rondas de revisão
// -----------------------------------------------------------------------------

const REVISION_SELECT = 'id, lead_id, description, billable, requested_on, created_at';

export async function listRevisions(ctx: ApiContext, leadId: string): Promise<ProjectRevision[]> {
  const { data, error } = await ctx.supabase
    .from('project_revisions')
    .select(REVISION_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', leadId)
    .order('requested_on', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw fromPostgrest(error);
  return (data ?? []) as ProjectRevision[];
}

export async function createRevision(ctx: ApiContext, leadId: string, input: ProjectRevisionCreate): Promise<ProjectRevision> {
  const [info, existing] = await Promise.all([getProjectInfo(ctx, leadId), listRevisions(ctx, leadId)]);
  // Sem indicação: a partir da primeira além das incluídas, é a cobrar.
  const billable = input.billable ?? existing.length >= info.revisions_included;
  const { data, error } = await ctx.supabase
    .from('project_revisions')
    .insert({
      workspace_id: ctx.workspaceId,
      lead_id: leadId,
      description: input.description,
      billable,
      requested_on: input.requested_on ?? todayIso(),
      created_by: ctx.user.id,
    })
    .select(REVISION_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  const n = existing.length + 1;
  await logActivity(ctx, leadId, 'revision_requested', input.description, {
    number: n,
    included: info.revisions_included,
    billable,
    label: `Revisão ${n} de ${info.revisions_included}${billable ? ' · a cobrar à parte' : ''}`,
  });
  return data as ProjectRevision;
}

export async function deleteRevision(ctx: ApiContext, id: string): Promise<void> {
  const { data, error } = await ctx.supabase.from('project_revisions').delete().eq('workspace_id', ctx.workspaceId).eq('id', id).select('id');
  if (error) throw fromPostgrest(error, 'Revisão não encontrada');
  if (!data?.length) throw new ApiError(404, 'Revisão não encontrada');
}

// -----------------------------------------------------------------------------
// Registo de horas
// -----------------------------------------------------------------------------

const TIME_SELECT = 'id, lead_id, user_id, started_at, ended_at, notes, task_id, created_at';
type TimeRow = Omit<TimeEntry, 'minutes' | 'seconds'>;
const toEntry = (row: TimeRow, now = Date.now()): TimeEntry => {
  const seconds = entrySeconds(row, now);
  return { ...row, seconds, minutes: Math.floor(seconds / 60) };
};

/** Valor de cada projeto: a proposta aceite; sem ela, o total dos pagamentos; por fim, o valor estimado. */
export async function projectValues(ctx: ApiContext, leads: { id: string; estimated_value: number | string | null }[]): Promise<Map<string, number | null>> {
  const ids = leads.map((l) => l.id);
  const map = new Map<string, number | null>();
  if (!ids.length) return map;
  const [proposals, payments] = await Promise.all([
    selectInBatches<{ lead_id: string; total: number | string }>(ids, (batch) =>
      ctx.supabase.from('proposals').select('lead_id, total').eq('workspace_id', ctx.workspaceId).eq('status', 'aceite').in('lead_id', batch),
    ),
    // Página a página dentro de cada lote (vários pagamentos por projeto passam
    // facilmente as 1000 linhas que o PostgREST devolve de cada vez).
    selectAllInBatches<{ lead_id: string; amount: number | string }>(ids, (batch, from, to) =>
      ctx.supabase.from('lead_payments').select('lead_id, amount').eq('workspace_id', ctx.workspaceId).in('lead_id', batch).order('id').range(from, to),
    ),
  ]);
  for (const lead of leads) {
    const accepted = proposals.filter((p) => p.lead_id === lead.id);
    const paid = payments.filter((p) => p.lead_id === lead.id);
    const value = accepted.length
      ? Math.max(...accepted.map((p) => Number(p.total)))
      : paid.length
        ? paid.reduce((sum, p) => sum + Number(p.amount), 0)
        : lead.estimated_value === null
          ? null
          : Number(lead.estimated_value);
    map.set(lead.id, value && value > 0 ? Math.round(value * 100) / 100 : null);
  }
  return map;
}

export async function getProjectTime(ctx: ApiContext, leadId: string): Promise<ProjectTime> {
  const lead = await getLead(ctx, leadId);
  const { data, error } = await ctx.supabase
    .from('project_time_entries')
    .select(TIME_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', leadId)
    .order('started_at', { ascending: false })
    .limit(500);
  if (error) throw fromPostgrest(error);
  const now = Date.now();
  const entries = ((data ?? []) as TimeRow[]).map((r) => toEntry(r, now));
  const total = Math.floor(entries.reduce((sum, e) => sum + e.seconds, 0) / 60);
  const [values, expenses, taskTitles] = await Promise.all([projectValues(ctx, [lead]), expenseTotals(ctx, [leadId]), leadTaskTitles(ctx, leadId)]);
  const value = values.get(leadId) ?? null;
  const spent = expenses.get(leadId) ?? 0;
  const { profit, net_rate } = projectProfit(value, spent, total);
  return {
    expenses: spent,
    profit,
    net_rate,
    entries,
    total_minutes: total,
    logged_seconds: entries.filter((e) => e.ended_at).reduce((sum, e) => sum + e.seconds, 0),
    running: entries.find((e) => !e.ended_at && e.user_id === ctx.user.id) ?? null,
    value,
    hourly_rate: hourlyRate(value, total),
    by_task: timeByTask(entries, taskTitles),
  };
}

/** Títulos das tarefas do lead (para o tempo por tarefa). */
async function leadTaskTitles(ctx: ApiContext, leadId: string): Promise<Map<string, string>> {
  const { data, error } = await ctx.supabase.from('lead_tasks').select('id, title').eq('workspace_id', ctx.workspaceId).eq('lead_id', leadId);
  if (error) throw fromPostgrest(error);
  return new Map(((data ?? []) as { id: string; title: string }[]).map((t) => [t.id, t.title]));
}

/** A tarefa tem de ser deste lead. */
async function checkTask(ctx: ApiContext, leadId: string, taskId: string | null | undefined) {
  if (!taskId) return;
  const titles = await leadTaskTitles(ctx, leadId);
  if (!titles.has(taskId)) throw new ApiError(422, 'Tarefa inválida', 'Essa tarefa não é deste projeto.', { errors: { task_id: ['Escolhe uma tarefa deste projeto.'] } });
}

/** Registos mais curtos do que isto (começar e pausar logo a seguir) não ficam guardados. */
export const MIN_ENTRY_SECONDS = 5;

/** Para o temporizador que estiver a contar (em qualquer projeto). */
async function stopRunning(ctx: ApiContext): Promise<TimeRow[]> {
  const { data, error } = await ctx.supabase
    .from('project_time_entries')
    .update({ ended_at: new Date().toISOString() })
    .eq('workspace_id', ctx.workspaceId)
    .eq('user_id', ctx.user.id)
    .is('ended_at', null)
    .select(TIME_SELECT);
  if (error) throw fromPostgrest(error);
  const rows = (data ?? []) as TimeRow[];
  const tiny = rows.filter((r) => entrySeconds(r) < MIN_ENTRY_SECONDS).map((r) => r.id);
  if (tiny.length) await ctx.supabase.from('project_time_entries').delete().eq('workspace_id', ctx.workspaceId).in('id', tiny);
  return rows;
}

export async function startTimer(ctx: ApiContext, leadId: string, notes: string | null): Promise<TimeEntry> {
  await getLead(ctx, leadId);
  await stopRunning(ctx);
  const { data, error } = await ctx.supabase
    .from('project_time_entries')
    .insert({ workspace_id: ctx.workspaceId, lead_id: leadId, user_id: ctx.user.id, started_at: new Date().toISOString(), notes })
    .select(TIME_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  return toEntry(data as TimeRow);
}

export async function stopTimer(ctx: ApiContext): Promise<TimeEntry | null> {
  const [stopped] = await stopRunning(ctx);
  return stopped ? toEntry(stopped) : null;
}

export async function getRunningTimer(ctx: ApiContext): Promise<RunningTimer> {
  const { data, error } = await ctx.supabase
    .from('project_time_entries')
    .select(`${TIME_SELECT}, lead:leads!inner(id, number, company_name)`)
    .eq('workspace_id', ctx.workspaceId)
    .eq('user_id', ctx.user.id)
    .is('ended_at', null)
    .limit(1)
    .maybeSingle();
  if (error) throw fromPostgrest(error);
  if (!data) return null;
  const { lead, ...row } = data as unknown as TimeRow & { lead: { id: string; number: number; company_name: string } };
  // O que já estava registado nesse projeto (para o relógio mostrar o total, não só esta sessão).
  const { data: closed, error: closedError } = await ctx.supabase
    .from('project_time_entries')
    .select('started_at, ended_at')
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', lead.id)
    .not('ended_at', 'is', null);
  if (closedError) throw fromPostgrest(closedError);
  const logged = ((closed ?? []) as { started_at: string; ended_at: string }[]).reduce((sum, e) => sum + entrySeconds(e), 0);
  return { entry: toEntry(row), lead, logged_seconds: logged };
}

export async function addTimeEntry(ctx: ApiContext, leadId: string, input: TimeEntryCreate): Promise<TimeEntry> {
  await getLead(ctx, leadId);
  await checkTask(ctx, leadId, input.task_id);
  // Registo à mão: no próprio dia, a começar às 09:00 (UTC).
  const started = new Date(`${input.date}T09:00:00Z`);
  const { data, error } = await ctx.supabase
    .from('project_time_entries')
    .insert({
      workspace_id: ctx.workspaceId,
      lead_id: leadId,
      user_id: ctx.user.id,
      started_at: started.toISOString(),
      ended_at: new Date(started.getTime() + input.minutes * 60_000).toISOString(),
      notes: input.notes,
      task_id: input.task_id ?? null,
    })
    .select(TIME_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  return toEntry(data as TimeRow);
}

/** Corrigir um registo já fechado: dia, duração ou o que foi feito. */
export async function updateTimeEntry(ctx: ApiContext, id: string, patch: TimeEntryUpdate): Promise<TimeEntry> {
  const { data: current, error: readError } = await ctx.supabase
    .from('project_time_entries')
    .select(TIME_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .maybeSingle();
  if (readError) throw fromPostgrest(readError, 'Registo não encontrado');
  if (!current) throw new ApiError(404, 'Registo não encontrado');
  const row = current as TimeRow;
  if (!row.ended_at) throw new ApiError(422, 'Ainda a contar', 'Pausa o temporizador antes de corrigir este registo.');
  const update: Record<string, unknown> = {};
  if (patch.notes !== undefined) update.notes = patch.notes;
  if (patch.task_id !== undefined) {
    await checkTask(ctx, row.lead_id, patch.task_id);
    update.task_id = patch.task_id;
  }
  if (patch.date !== undefined || patch.minutes !== undefined) {
    // Mantém a hora de início; muda o dia e/ou a duração.
    const started = new Date(row.started_at);
    if (patch.date) {
      const [y, m, d] = patch.date.split('-').map(Number) as [number, number, number];
      started.setUTCFullYear(y, m - 1, d);
    }
    const seconds = patch.minutes !== undefined ? patch.minutes * 60 : entrySeconds(row);
    update.started_at = started.toISOString();
    update.ended_at = new Date(started.getTime() + seconds * 1000).toISOString();
  }
  const { data, error } = await ctx.supabase
    .from('project_time_entries')
    .update(update)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(TIME_SELECT)
    .single();
  if (error) throw fromPostgrest(error, 'Registo não encontrado');
  return toEntry(data as TimeRow);
}

export async function deleteTimeEntry(ctx: ApiContext, id: string): Promise<void> {
  const { data, error } = await ctx.supabase.from('project_time_entries').delete().eq('workspace_id', ctx.workspaceId).eq('id', id).select('id');
  if (error) throw fromPostgrest(error, 'Registo não encontrado');
  if (!data?.length) throw new ApiError(404, 'Registo não encontrado');
}

/** Pôr as horas do projeto a zero: apaga todos os registos (e para o temporizador e o pomodoro deste projeto). */
export async function clearProjectTime(ctx: ApiContext, leadId: string): Promise<{ deleted: number }> {
  await getLead(ctx, leadId);
  const { error: pError } = await ctx.supabase.from('pomodoro_timers').delete().eq('workspace_id', ctx.workspaceId).eq('lead_id', leadId);
  if (pError) throw fromPostgrest(pError);
  const { data, error } = await ctx.supabase.from('project_time_entries').delete().eq('workspace_id', ctx.workspaceId).eq('lead_id', leadId).select('id');
  if (error) throw fromPostgrest(error);
  return { deleted: data?.length ?? 0 };
}

// -----------------------------------------------------------------------------
// Despesas
// -----------------------------------------------------------------------------

const EXPENSE_SELECT = 'id, lead_id, description, amount, spent_on, created_at';
type ExpenseRow = Omit<ProjectExpense, 'amount'> & { amount: number | string };

export async function listExpenses(ctx: ApiContext, leadId: string): Promise<ProjectExpense[]> {
  const { data, error } = await ctx.supabase
    .from('project_expenses')
    .select(EXPENSE_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', leadId)
    .order('spent_on', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw fromPostgrest(error);
  return ((data ?? []) as ExpenseRow[]).map((r) => ({ ...r, amount: Number(r.amount) }));
}

export async function createExpense(ctx: ApiContext, leadId: string, input: ProjectExpenseCreate): Promise<ProjectExpense> {
  await getLead(ctx, leadId);
  const { data, error } = await ctx.supabase
    .from('project_expenses')
    .insert({ ...input, spent_on: input.spent_on ?? todayIso(), workspace_id: ctx.workspaceId, lead_id: leadId, created_by: ctx.user.id })
    .select(EXPENSE_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  const row = data as ExpenseRow;
  return { ...row, amount: Number(row.amount) };
}

export async function deleteExpense(ctx: ApiContext, id: string): Promise<void> {
  const { data, error } = await ctx.supabase.from('project_expenses').delete().eq('workspace_id', ctx.workspaceId).eq('id', id).select('id');
  if (error) throw fromPostgrest(error, 'Despesa não encontrada');
  if (!data?.length) throw new ApiError(404, 'Despesa não encontrada');
}

/** Total das despesas de vários projetos. */
export async function expenseTotals(ctx: ApiContext, leadIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!leadIds.length) return map;
  const rows = await selectAllInBatches<{ lead_id: string; amount: number | string }>(leadIds, (batch, from, to) =>
    ctx.supabase.from('project_expenses').select('lead_id, amount').eq('workspace_id', ctx.workspaceId).in('lead_id', batch).order('id').range(from, to),
  );
  for (const r of rows) map.set(r.lead_id, Math.round(((map.get(r.lead_id) ?? 0) + Number(r.amount)) * 100) / 100);
  return map;
}

// -----------------------------------------------------------------------------
// Ficheiros e entregas
// -----------------------------------------------------------------------------

const DELIVERABLE_SELECT = 'id, lead_id, title, url, status, sent_at, approved_at, image_path, image_name, created_at';
const DELIVERABLE_NOT_FOUND = 'Entrega não encontrada';

/** Linha da base de dados → entrega da API (sem o caminho do ficheiro, que é interno). */
type DeliverableRow = Omit<ProjectDeliverable, 'pins' | 'open_pins'> & { image_path: string | null };
const toDeliverable = (row: DeliverableRow, pins: { total: number; open: number } = { total: 0, open: 0 }): ProjectDeliverable => {
  // O caminho do ficheiro é interno (a imagem vê-se por /deliverables/{id}/image).
  const { image_path, ...rest } = row;
  void image_path;
  return { ...rest, pins: pins.total, open_pins: pins.open };
};

/** Quantos comentários (e por resolver) tem cada entrega. */
async function pinCounts(ctx: ApiContext, ids: string[]): Promise<Map<string, { total: number; open: number }>> {
  const counts = new Map<string, { total: number; open: number }>();
  if (!ids.length) return counts;
  const { data, error } = await ctx.supabase
    .from('deliverable_pins')
    .select('deliverable_id, resolved_at')
    .eq('workspace_id', ctx.workspaceId)
    .in('deliverable_id', ids);
  if (error) throw fromPostgrest(error);
  for (const row of (data ?? []) as { deliverable_id: string; resolved_at: string | null }[]) {
    const hit = counts.get(row.deliverable_id) ?? { total: 0, open: 0 };
    hit.total++;
    if (!row.resolved_at) hit.open++;
    counts.set(row.deliverable_id, hit);
  }
  return counts;
}

export async function listDeliverables(ctx: ApiContext, leadId: string): Promise<ProjectDeliverable[]> {
  const { data, error } = await ctx.supabase
    .from('project_deliverables')
    .select(DELIVERABLE_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('lead_id', leadId)
    .order('created_at', { ascending: true });
  if (error) throw fromPostgrest(error);
  const rows = (data ?? []) as DeliverableRow[];
  const counts = await pinCounts(ctx, rows.map((d) => d.id));
  return rows.map((d) => toDeliverable(d, counts.get(d.id)));
}

/** Datas de envio/aprovação conforme o estado (e a atividade quando muda). */
function statusDates(status: ProjectDeliverable['status'], before?: ProjectDeliverable): Partial<ProjectDeliverable> {
  const now = new Date().toISOString();
  if (status === 'rascunho') return { sent_at: null, approved_at: null };
  if (status === 'enviada') return { sent_at: before?.sent_at ?? now, approved_at: null };
  return { sent_at: before?.sent_at ?? now, approved_at: before?.approved_at ?? now };
}

async function logDeliverable(ctx: ApiContext, d: ProjectDeliverable, before?: ProjectDeliverable) {
  if (d.status === before?.status || d.status === 'rascunho') return;
  await logActivity(ctx, d.lead_id, d.status === 'aprovada' ? 'deliverable_approved' : 'deliverable_sent', d.title, { url: d.url });
}

export async function createDeliverable(ctx: ApiContext, leadId: string, input: ProjectDeliverableCreate): Promise<ProjectDeliverable> {
  await getLead(ctx, leadId);
  const { data, error } = await ctx.supabase
    .from('project_deliverables')
    .insert({ ...input, ...statusDates(input.status), workspace_id: ctx.workspaceId, lead_id: leadId, created_by: ctx.user.id })
    .select(DELIVERABLE_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  const deliverable = toDeliverable(data as DeliverableRow);
  await logDeliverable(ctx, deliverable);
  return deliverable;
}

export async function updateDeliverable(ctx: ApiContext, id: string, patch: ProjectDeliverableUpdate): Promise<ProjectDeliverable> {
  const { data: current, error: readError } = await ctx.supabase
    .from('project_deliverables')
    .select(DELIVERABLE_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .maybeSingle();
  if (readError) throw fromPostgrest(readError, DELIVERABLE_NOT_FOUND);
  if (!current) throw new ApiError(404, DELIVERABLE_NOT_FOUND);
  const before = toDeliverable(current as DeliverableRow);
  const { data, error } = await ctx.supabase
    .from('project_deliverables')
    .update({ ...patch, ...(patch.status ? statusDates(patch.status, before) : {}) })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(DELIVERABLE_SELECT)
    .single();
  if (error) throw fromPostgrest(error, DELIVERABLE_NOT_FOUND);
  const counts = await pinCounts(ctx, [id]);
  const deliverable = toDeliverable(data as DeliverableRow, counts.get(id));
  await logDeliverable(ctx, deliverable, before);
  return deliverable;
}

export async function deleteDeliverable(ctx: ApiContext, id: string): Promise<void> {
  const { data, error } = await ctx.supabase
    .from('project_deliverables')
    .delete()
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select('id, image_path');
  if (error) throw fromPostgrest(error, DELIVERABLE_NOT_FOUND);
  if (!data?.length) throw new ApiError(404, DELIVERABLE_NOT_FOUND);
  const path = (data[0] as { image_path: string | null }).image_path;
  if (path) await createSupabaseAdminClient().storage.from(DELIVERABLE_BUCKET).remove([path]).catch(() => undefined);
}

// -----------------------------------------------------------------------------
// Imagem da entrega e comentários em cima dela
// -----------------------------------------------------------------------------

const DELIVERABLE_BUCKET = 'project-files';
const PIN_SELECT = 'id, deliverable_id, x, y, comment, author, author_name, resolved_at, task_id, created_at';
const PIN_NOT_FOUND = 'Comentário não encontrado';

const toPin = (row: Record<string, unknown>): DeliverablePin => ({
  ...(row as unknown as DeliverablePin),
  x: Number(row.x),
  y: Number(row.y),
});

async function getDeliverableRow(ctx: ApiContext, id: string): Promise<DeliverableRow> {
  const { data, error } = await ctx.supabase.from('project_deliverables').select(DELIVERABLE_SELECT).eq('workspace_id', ctx.workspaceId).eq('id', id).maybeSingle();
  if (error) throw fromPostgrest(error, DELIVERABLE_NOT_FOUND);
  if (!data) throw new ApiError(404, DELIVERABLE_NOT_FOUND);
  return data as DeliverableRow;
}

/** Guarda (ou troca) a imagem da entrega: é sobre ela que se escrevem os comentários. */
export async function setDeliverableImage(ctx: ApiContext, id: string, file: File): Promise<ProjectDeliverable> {
  const current = await getDeliverableRow(ctx, id);
  if (!PIN_IMAGE_TYPES.includes(file.type as (typeof PIN_IMAGE_TYPES)[number])) {
    throw new ApiError(422, 'Imagem inválida', 'Usa uma imagem PNG, JPG, WEBP ou GIF.');
  }
  if (file.size > PIN_IMAGE_MAX_BYTES) {
    throw new ApiError(422, 'Imagem demasiado grande', `A imagem não pode passar de ${Math.round(PIN_IMAGE_MAX_BYTES / 1024 / 1024)} MB.`);
  }
  const admin = createSupabaseAdminClient();
  const name = file.name.slice(0, 120) || 'imagem';
  const path = `deliverables/${ctx.workspaceId}/${id}/${randomUUID()}`;
  const { error: uploadError } = await admin.storage
    .from(DELIVERABLE_BUCKET)
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
  if (uploadError) throw new ApiError(502, 'Não foi possível guardar a imagem', 'Tenta outra vez.');
  const { data, error } = await ctx.supabase
    .from('project_deliverables')
    .update({ image_path: path, image_name: name })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(DELIVERABLE_SELECT)
    .single();
  if (error) throw fromPostgrest(error, DELIVERABLE_NOT_FOUND);
  // A imagem antiga deixa de ser precisa.
  if (current.image_path) await admin.storage.from(DELIVERABLE_BUCKET).remove([current.image_path]).catch(() => undefined);
  const counts = await pinCounts(ctx, [id]);
  return toDeliverable(data as DeliverableRow, counts.get(id));
}

/** Tira a imagem (os comentários que estavam em cima dela vão com ela). */
export async function deleteDeliverableImage(ctx: ApiContext, id: string): Promise<ProjectDeliverable> {
  const current = await getDeliverableRow(ctx, id);
  if (!current.image_path) throw new ApiError(404, 'Esta entrega não tem imagem');
  const admin = createSupabaseAdminClient();
  await admin.storage.from(DELIVERABLE_BUCKET).remove([current.image_path]).catch(() => undefined);
  const [{ error: pinsError }, { data, error }] = await Promise.all([
    ctx.supabase.from('deliverable_pins').delete().eq('workspace_id', ctx.workspaceId).eq('deliverable_id', id),
    ctx.supabase
      .from('project_deliverables')
      .update({ image_path: null, image_name: null })
      .eq('workspace_id', ctx.workspaceId)
      .eq('id', id)
      .select(DELIVERABLE_SELECT)
      .single(),
  ]);
  if (pinsError) throw fromPostgrest(pinsError);
  if (error) throw fromPostgrest(error, DELIVERABLE_NOT_FOUND);
  return toDeliverable(data as DeliverableRow);
}

/** Link temporário (10 minutos) para ver a imagem da entrega. */
export async function deliverableImageUrl(ctx: ApiContext, id: string): Promise<string> {
  const current = await getDeliverableRow(ctx, id);
  if (!current.image_path) throw new ApiError(404, 'Esta entrega não tem imagem');
  return signedImageUrl(current.image_path);
}

async function signedImageUrl(path: string): Promise<string> {
  const { data, error } = await createSupabaseAdminClient().storage.from(DELIVERABLE_BUCKET).createSignedUrl(path, 600);
  if (error || !data) throw new ApiError(502, 'Imagem indisponível', 'Não foi possível abrir a imagem. Tenta outra vez.');
  return data.signedUrl;
}

export async function listPins(ctx: ApiContext, deliverableId: string): Promise<DeliverablePin[]> {
  await getDeliverableRow(ctx, deliverableId);
  const { data, error } = await ctx.supabase
    .from('deliverable_pins')
    .select(PIN_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('deliverable_id', deliverableId)
    .order('created_at', { ascending: true });
  if (error) throw fromPostgrest(error);
  return ((data ?? []) as Record<string, unknown>[]).map(toPin);
}

export async function createPin(ctx: ApiContext, deliverableId: string, input: DeliverablePinCreate): Promise<DeliverablePin> {
  const deliverable = await getDeliverableRow(ctx, deliverableId);
  if (!deliverable.image_path) throw new ApiError(409, 'Esta entrega não tem imagem', 'Junta uma imagem para poderes comentar em cima dela.');
  const { data, error } = await ctx.supabase
    .from('deliverable_pins')
    .insert({
      workspace_id: ctx.workspaceId,
      lead_id: deliverable.lead_id,
      deliverable_id: deliverableId,
      x: input.x,
      y: input.y,
      comment: input.comment,
      author: 'equipa',
      created_by: ctx.user.id,
    })
    .select(PIN_SELECT)
    .single();
  if (error) throw fromPostgrest(error);
  return toPin(data as Record<string, unknown>);
}

export async function updatePin(ctx: ApiContext, id: string, patch: DeliverablePinUpdate): Promise<DeliverablePin> {
  const update: Record<string, unknown> = {};
  if (patch.comment !== undefined) update.comment = patch.comment;
  if (patch.resolved !== undefined) update.resolved_at = patch.resolved ? new Date().toISOString() : null;
  const { data, error } = await ctx.supabase
    .from('deliverable_pins')
    .update(update)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(PIN_SELECT)
    .maybeSingle();
  if (error) throw fromPostgrest(error, PIN_NOT_FOUND);
  if (!data) throw new ApiError(404, PIN_NOT_FOUND);
  const pin = toPin(data as Record<string, unknown>);
  // Resolver (ou reabrir) o comentário acompanha a tarefa que lhe deu origem.
  if (patch.resolved !== undefined && pin.task_id) await setTaskDone(ctx, pin.task_id, patch.resolved).catch(() => undefined);
  return pin;
}

/**
 * Faz uma tarefa do projeto a partir do comentário ("Homepage: o botão maior").
 * Fica ligada: concluir a tarefa resolve o comentário e resolver o comentário
 * fecha a tarefa.
 */
export async function createPinTask(ctx: ApiContext, id: string): Promise<DeliverablePin> {
  const { data: current, error: readError } = await ctx.supabase
    .from('deliverable_pins')
    .select(`${PIN_SELECT}, lead_id`)
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .maybeSingle();
  if (readError) throw fromPostgrest(readError, PIN_NOT_FOUND);
  if (!current) throw new ApiError(404, PIN_NOT_FOUND);
  const row = current as Record<string, unknown> & { lead_id: string; task_id: string | null; comment: string; deliverable_id: string };
  if (row.task_id) throw new ApiError(409, 'Já tem tarefa', 'Este comentário já deu origem a uma tarefa.');
  const deliverable = await getDeliverableRow(ctx, row.deliverable_id);
  const task = await createTask(ctx, row.lead_id, { title: pinTaskTitle(deliverable.title, row.comment), due_on: null, remind_at: null });
  const { data, error } = await ctx.supabase
    .from('deliverable_pins')
    .update({ task_id: task.id })
    .eq('workspace_id', ctx.workspaceId)
    .eq('id', id)
    .select(PIN_SELECT)
    .single();
  if (error) throw fromPostgrest(error, PIN_NOT_FOUND);
  return toPin(data as Record<string, unknown>);
}

export async function deletePin(ctx: ApiContext, id: string): Promise<void> {
  const { data, error } = await ctx.supabase.from('deliverable_pins').delete().eq('workspace_id', ctx.workspaceId).eq('id', id).select('id');
  if (error) throw fromPostgrest(error, PIN_NOT_FOUND);
  if (!data?.length) throw new ApiError(404, PIN_NOT_FOUND);
}

// -----------------------------------------------------------------------------
// Calendário
// -----------------------------------------------------------------------------

type LeadRef = { id: string; number: number; company_name: string; archived_at?: string | null; anonymized_at?: string | null };
const leadRef = (l: LeadRef) => ({ id: l.id, number: l.number, company_name: l.company_name });
const LEAD_EMBED = 'lead:leads!inner(id, number, company_name, status, archived_at, anonymized_at, project_completed_at)';

/**
 * Prazos de entrega (projetos em curso), pagamentos previstos e tarefas
 * com prazo; com `followups`, também as próximas ações dos leads.
 */
export async function projectCalendar(ctx: ApiContext, from: string, to: string, options: { followups?: boolean } = {}): Promise<CalendarEvent[]> {
  const ws = ctx.workspaceId;
  const [dues, payments, tasks, followups] = await Promise.all([
    // Os leads anonimizados (RGPD) ficam fora, como no calendário subscrito (.ics) e
    // na faturação: já não há nada a fazer com eles e nem a página deles abre.
    ctx.supabase
      .from('lead_projects')
      .select(`lead_id, due_on, ${LEAD_EMBED}`)
      .eq('workspace_id', ws)
      .gte('due_on', from)
      .lte('due_on', to)
      .eq('lead.status', 'cliente')
      .is('lead.project_completed_at', null)
      .is('lead.archived_at', null)
      .is('lead.anonymized_at', null),
    ctx.supabase
      .from('lead_payments')
      .select(`id, description, amount, due_on, paid_on, ${LEAD_EMBED}`)
      .eq('workspace_id', ws)
      .gte('due_on', from)
      .lte('due_on', to)
      .is('lead.archived_at', null)
      .is('lead.anonymized_at', null),
    ctx.supabase
      .from('lead_tasks')
      .select(`id, title, due_on, done_at, ${LEAD_EMBED}`)
      .eq('workspace_id', ws)
      .gte('due_on', from)
      .lte('due_on', to)
      .is('lead.archived_at', null)
      .is('lead.anonymized_at', null),
    // Os mesmos follow-ups do "Hoje" (sem clientes nem "sem interesse").
    options.followups
      ? ctx.supabase
          .from('leads')
          .select('id, number, company_name, next_action_text, next_action_on')
          .eq('workspace_id', ws)
          .is('anonymized_at', null)
          .is('archived_at', null)
          .not('status', 'in', '(cliente,sem_interesse)')
          .gte('next_action_on', from)
          .lte('next_action_on', to)
          .limit(1000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [dues, payments, tasks, followups]) if (r.error) throw fromPostgrest(r.error);
  const events: CalendarEvent[] = [];
  for (const d of (dues.data ?? []) as unknown as { lead_id: string; due_on: string; lead: LeadRef }[]) {
    events.push({ id: `due-${d.lead_id}`, date: d.due_on, type: 'due', title: 'Entrega do projeto', amount: null, done: false, lead: leadRef(d.lead) });
  }
  for (const p of (payments.data ?? []) as unknown as { id: string; description: string; amount: number | string; due_on: string; paid_on: string | null; lead: LeadRef }[]) {
    events.push({ id: `payment-${p.id}`, date: p.due_on, type: 'payment', title: p.description, amount: Number(p.amount), done: !!p.paid_on, lead: leadRef(p.lead) });
  }
  for (const t of (tasks.data ?? []) as unknown as { id: string; title: string; due_on: string; done_at: string | null; lead: LeadRef }[]) {
    events.push({ id: `task-${t.id}`, date: t.due_on, type: 'task', title: t.title, amount: null, done: !!t.done_at, lead: leadRef(t.lead) });
  }
  for (const l of (followups.data ?? []) as { id: string; number: number; company_name: string; next_action_text: string | null; next_action_on: string }[]) {
    events.push({ id: `followup-${l.id}`, date: l.next_action_on, type: 'followup', title: l.next_action_text ?? 'Próxima ação', amount: null, done: false, lead: leadRef(l) });
  }
  const order = { due: 0, followup: 1, payment: 2, task: 3 } as const;
  return events.sort((a, b) => a.date.localeCompare(b.date) || order[a.type] - order[b.type]);
}

// -----------------------------------------------------------------------------
// Página de acompanhamento para o cliente (sem sessão)
// -----------------------------------------------------------------------------

/**
 * O cliente aprova uma entrega ou pede alterações (na página /p/<código>).
 * Aprovar: "Aprovada pelo cliente". Pedir alterações: volta a "Por enviar" e
 * fica uma revisão com o pedido (a cobrar se já passou das incluídas). Avisa
 * quem criou o lead com uma notificação.
 */
export async function clientDeliverableAction(
  token: string,
  deliverableId: string,
  input: ClientDeliverableAction,
): Promise<{ status: ProjectDeliverable['status']; revision: number | null }> {
  const shared = await getSharedProject(token);
  if (!shared?.approvals) throw new ApiError(404, 'Página não encontrada');
  const target = shared.deliverables.find((d) => d.id === deliverableId);
  if (!target) throw new ApiError(404, DELIVERABLE_NOT_FOUND);
  if (target.status !== 'enviada') throw new ApiError(409, 'Já respondido', 'Esta entrega já foi aprovada ou está a ser alterada.');
  const admin = createSupabaseAdminClient();
  const { data: project } = await admin.from('lead_projects').select('lead_id, workspace_id, revisions_included').eq('share_token', token).maybeSingle();
  if (!project) throw new ApiError(404, 'Página não encontrada');
  const ws = project.workspace_id as string;
  const leadId = project.lead_id as string;
  const who = input.name ? `${input.name} (cliente)` : 'O cliente';
  const now = new Date().toISOString();
  let revision: number | null = null;

  if (input.action === 'approve') {
    const { error } = await admin.from('project_deliverables').update({ status: 'aprovada', approved_at: now }).eq('id', deliverableId).eq('lead_id', leadId);
    if (error) throw fromPostgrest(error, DELIVERABLE_NOT_FOUND);
    await admin.from('lead_activities').insert({
      workspace_id: ws,
      lead_id: leadId,
      type: 'deliverable_approved',
      body: target.title,
      payload: { via: 'cliente', name: input.name, comment: input.comment },
    });
  } else {
    const { count } = await admin.from('project_revisions').select('id', { count: 'exact', head: true }).eq('lead_id', leadId);
    revision = (count ?? 0) + 1;
    const included = project.revisions_included as number;
    const billable = revision > included;
    const description = `${target.title}: ${input.comment}`.slice(0, 500);
    const [upd, rev] = await Promise.all([
      admin.from('project_deliverables').update({ status: 'rascunho', sent_at: null, approved_at: null }).eq('id', deliverableId).eq('lead_id', leadId),
      admin.from('project_revisions').insert({ workspace_id: ws, lead_id: leadId, description, billable, requested_on: todayIso() }),
    ]);
    for (const r of [upd, rev]) if (r.error) throw fromPostgrest(r.error);
    await admin.from('lead_activities').insert({
      workspace_id: ws,
      lead_id: leadId,
      type: 'revision_requested',
      body: description,
      payload: { via: 'cliente', name: input.name, number: revision, included, billable, label: `Revisão ${revision} de ${included}${billable ? ' · a cobrar à parte' : ''}` },
    });
  }

  // Avisa quem é responsável pelo projeto (e só depois quem criou o lead), como nos
  // restantes avisos do cliente: numa equipa, o responsável é quem tem de saber.
  const { data: lead } = await admin.from('leads').select('assigned_to, created_by, number, company_name').eq('id', leadId).maybeSingle();
  const notify = (lead?.assigned_to ?? lead?.created_by) as string | null;
  if (lead && notify) {
    await alertUser(ws, notify, {
      kind: 'client',
      leadId,
      title: input.action === 'approve' ? `✅ Entrega aprovada · ${lead.company_name}` : `✏️ Pedido de alterações · ${lead.company_name}`,
      body: input.action === 'approve' ? `${who} aprovou "${target.title}".` : `${who}: ${input.comment}`,
      url: `/leads/${leadId}#projeto`,
      tag: `deliverable-${deliverableId}`,
    }).catch(() => undefined);
  }
  return { status: input.action === 'approve' ? 'aprovada' : 'rascunho', revision };
}

/** A imagem de uma entrega, na página do cliente (link temporário de 10 minutos). */
export async function sharedDeliverableImageUrl(token: string, deliverableId: string): Promise<string> {
  const shared = await getSharedProject(token);
  const target = shared?.deliverables.find((d) => d.id === deliverableId);
  if (!target?.image) throw new ApiError(404, 'Imagem não encontrada');
  const { data } = await createSupabaseAdminClient().from('project_deliverables').select('image_path').eq('id', deliverableId).maybeSingle();
  const path = (data as { image_path: string | null } | null)?.image_path;
  if (!path) throw new ApiError(404, 'Imagem não encontrada');
  return signedImageUrl(path);
}

/**
 * O cliente escreve um comentário num ponto da imagem (página do projeto).
 * Fica logo visível para os dois lados e avisa quem criou o lead.
 */
export async function createSharedPin(
  token: string,
  deliverableId: string,
  input: DeliverablePinCreate & { name?: string },
): Promise<DeliverablePin> {
  const shared = await getSharedProject(token);
  if (!shared?.approvals) throw new ApiError(404, 'Página não encontrada');
  const target = shared.deliverables.find((d) => d.id === deliverableId);
  if (!target?.image) throw new ApiError(404, 'Imagem não encontrada');
  const admin = createSupabaseAdminClient();
  const { data: project } = await admin.from('lead_projects').select('lead_id, workspace_id').eq('share_token', token).maybeSingle();
  if (!project) throw new ApiError(404, 'Página não encontrada');
  const ws = project.workspace_id as string;
  const leadId = project.lead_id as string;
  const name = input.name?.trim().slice(0, 120) || null;
  const { data, error } = await admin
    .from('deliverable_pins')
    .insert({
      workspace_id: ws,
      lead_id: leadId,
      deliverable_id: deliverableId,
      x: input.x,
      y: input.y,
      comment: input.comment,
      author: 'cliente',
      author_name: name,
    })
    .select(PIN_SELECT)
    .single();
  if (error) throw fromPostgrest(error);

  // Comentário do cliente → tarefa do projeto (Definições → Funcionalidades).
  const { data: workspace } = await admin.from('workspaces').select('settings').eq('id', ws).maybeSingle();
  const features = WorkspaceSettingsSchema.parse(workspace?.settings ?? {}).features;
  if (features.pin_tasks) {
    const { data: task } = await admin
      .from('lead_tasks')
      .insert({ workspace_id: ws, lead_id: leadId, title: pinTaskTitle(target.title, input.comment), position: 0 })
      .select('id')
      .single();
    if (task) await admin.from('deliverable_pins').update({ task_id: (task as { id: string }).id }).eq('id', (data as { id: string }).id);
  }

  const { data: lead } = await admin.from('leads').select('assigned_to, created_by, company_name').eq('id', leadId).maybeSingle();
  const notify = (lead?.assigned_to ?? lead?.created_by) as string | null;
  if (lead && notify) {
    await alertUser(ws, notify, {
      kind: 'client',
      leadId,
      title: `💬 Comentário na imagem · ${lead.company_name}`,
      body: `${name ? `${name} (cliente)` : 'O cliente'} comentou "${target.title}": ${input.comment}`,
      url: `/leads/${leadId}#projeto`,
      tag: `pin-${deliverableId}`,
    }).catch(() => undefined);
  }
  return toPin(data as Record<string, unknown>);
}

/** O projeto do link /p/<código>, ou null se o link não existir ou estiver desligado. */
export async function getSharedProject(token: string): Promise<SharedProject | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const admin = createSupabaseAdminClient();
  const { data: project } = await admin
    .from('lead_projects')
    .select('lead_id, workspace_id, due_on, stage, revisions_included, updated_at')
    .eq('share_token', token)
    .maybeSingle();
  if (!project) return null;
  const ws = project.workspace_id as string;
  const leadId = project.lead_id as string;
  const [{ data: workspace }, { data: lead }] = await Promise.all([
    admin.from('workspaces').select('settings').eq('id', ws).maybeSingle(),
    admin
      .from('leads')
      .select('company_name, contact_name, status, client_of, project_completed_at, archived_at, anonymized_at, created_by, updated_at')
      .eq('workspace_id', ws)
      .eq('id', leadId)
      .maybeSingle(),
  ]);
  if (!workspace || !lead || lead.anonymized_at || lead.archived_at) return null;
  const features = WorkspaceSettingsSchema.parse(workspace.settings ?? {}).features;
  if (!features.projects || !features.client_page) return null;

  // As tarefas que a plataforma cria para ti (renovar, portefólio, propor um novo
  // serviço…) são lembretes teus: na página do cliente só entram as que escreveste.
  const tasksQuery = admin.from('lead_tasks').select('title, done_at, position').eq('workspace_id', ws).eq('lead_id', leadId).order('position', { ascending: true });
  const [tasks, deliverables, payments, revisions, signatures, contracts] = await Promise.all([
    (await taskInternalReady()) ? tasksQuery.eq('internal', false) : tasksQuery,
    features.deliverables
      ? admin
          .from('project_deliverables')
          .select('id, title, url, status, sent_at, approved_at, image_path, created_at')
          .eq('workspace_id', ws)
          .eq('lead_id', leadId)
          .neq('status', 'rascunho')
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
    features.payments
      ? admin.from('lead_payments').select('description, amount, due_on, paid_on').eq('workspace_id', ws).eq('lead_id', leadId).order('due_on', { ascending: true, nullsFirst: false })
      : Promise.resolve({ data: null }),
    features.revisions
      ? admin.from('project_revisions').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('lead_id', leadId)
      : Promise.resolve({ count: null }),
    admin
      .from('signatures')
      .select('full_name, company, email, phone, website, user_id, is_default')
      .eq('workspace_id', ws)
      .order('is_default', { ascending: false }),
    features.contracts
      ? admin
          .from('lead_contracts')
          .select('token, status, title')
          .eq('workspace_id', ws)
          .eq('lead_id', leadId)
          .neq('status', 'rascunho')
          .order('created_at', { ascending: false })
          .limit(1)
      : Promise.resolve({ data: [] }),
  ]);

  // Comentários em cima das imagens (das entregas que o cliente vê).
  const shownIds = ((deliverables.data ?? []) as { id: string }[]).map((d) => d.id);
  const { data: pinRows } = shownIds.length
    ? await admin.from('deliverable_pins').select(PIN_SELECT).eq('workspace_id', ws).in('deliverable_id', shownIds).order('created_at', { ascending: true })
    : { data: [] };
  const sharedPins = ((pinRows ?? []) as Record<string, unknown>[]).map(toPin);

  const sigs = (signatures.data ?? []) as { full_name: string; company: string | null; email: string | null; phone: string | null; website: string | null; user_id: string }[];
  const sig = sigs.find((s) => s.user_id === lead.created_by) ?? sigs[0];
  const pays = ((payments.data ?? null) as { description: string; amount: number | string; due_on: string | null; paid_on: string | null }[] | null)?.map((p) => ({
    ...p,
    amount: Number(p.amount),
  }));
  const sum = pays?.length ? summarizePayments(pays, todayIso()) : null;
  const nextPay = pays?.find((p) => !p.paid_on) ?? null;
  // Kit da marca (do registo principal do cliente): "Descarregar o kit" na página.
  let brandKit = false;
  if (features.brand_kit) {
    const { data: kit } = await admin
      .from('lead_brand_kits')
      .select('files, colors')
      .eq('workspace_id', ws)
      .eq('lead_id', (lead.client_of as string | null) ?? leadId)
      .maybeSingle();
    brandKit = !!kit && ((kit.files as unknown[] | null)?.length ?? 0) + ((kit.colors as unknown[] | null)?.length ?? 0) > 0;
  }

  return {
    company_name: lead.company_name as string,
    contact_name: (lead.contact_name as string | null) ?? null,
    stage: project.stage as SharedProject['stage'],
    due_on: (project.due_on as string | null) ?? null,
    completed_at: (lead.project_completed_at as string | null) ?? null,
    tasks: ((tasks.data ?? []) as { title: string; done_at: string | null }[]).map((t) => ({ title: t.title, done: !!t.done_at })),
    deliverables: (
      (deliverables.data ?? []) as {
        id: string;
        title: string;
        url: string | null;
        status: SharedProject['deliverables'][number]['status'];
        sent_at: string | null;
        approved_at: string | null;
        image_path: string | null;
      }[]
    ).map((d) => ({
      id: d.id,
      title: d.title,
      url: d.url,
      status: d.status,
      date: d.approved_at ?? d.sent_at,
      image: !!d.image_path,
      pins: sharedPins.filter((p) => p.deliverable_id === d.id),
    })),
    approvals: features.deliverables && features.client_approvals && !lead.project_completed_at,
    brand_kit: brandKit,
    contract: ((contracts.data ?? []) as SharedProject['contract'][])[0] ?? null,
    payments: sum
      ? { total: sum.total, paid: sum.paid, outstanding: sum.outstanding, next: nextPay ? { description: nextPay.description, amount: nextPay.amount, due_on: nextPay.due_on } : null }
      : null,
    revisions: features.revisions ? { used: (revisions as { count: number | null }).count ?? 0, included: project.revisions_included as number } : null,
    from: {
      name: sig?.full_name ?? 'VNDesign',
      company: sig?.company ?? null,
      email: sig?.email ?? null,
      phone: sig?.phone ?? null,
      website: sig?.website ?? null,
    },
    updated_at: [project.updated_at as string, lead.updated_at as string].sort().at(-1)!,
  };
}
