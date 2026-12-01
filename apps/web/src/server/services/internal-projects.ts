/**
 * "Os meus projetos": os sites e as contas que são meus, não de clientes.
 *
 * São o mesmo registo de um cliente (estado "cliente" + `internal = true`), para
 * reaproveitarem os acessos, as renovações, a vigilância do site e as tarefas sem
 * duplicar nada. O que muda é onde aparecem: ficam fora do funil, da prospeção,
 * das estatísticas, da contabilidade e do Plano B, e as renovações deles são
 * custos meus, nunca receita recorrente.
 */
import { renewalMonthly, type InternalProject, type InternalProjectCreate, type Lead, type RenewalPeriod } from '@vndesign/core';
import type { ApiContext } from '../context';
import { ApiError, fromPostgrest, unwrap } from '../http';
import { selectInBatches } from '../batch';
import { LEAD_SELECT } from './leads';

/** Base de dados ainda sem a coluna `internal` (antes do "npx supabase db push"). */
const missingColumn = (e: { code?: string; message?: string } | null) =>
  (e?.code === 'PGRST204' || e?.code === '42703') && /internal/.test(e?.message ?? '');

const notReady = () =>
  new ApiError(503, 'Ainda não disponível', 'A base de dados ainda não foi atualizada (npx supabase db push).');

/** Os registos dos projetos próprios, como leads (a ficha reaproveita-os tal e qual). */
export async function listInternalLeads(ctx: ApiContext): Promise<Lead[]> {
  const { data, error } = await ctx.supabase
    .from('leads')
    .select(LEAD_SELECT)
    .eq('workspace_id', ctx.workspaceId)
    .eq('internal', true)
    .is('archived_at', null)
    .is('anonymized_at', null)
    .order('company_name')
    .limit(500);
  if (missingColumn(error)) return [];
  if (error) throw fromPostgrest(error);
  return (data ?? []) as unknown as Lead[];
}

/**
 * Os ids dos projetos próprios, para os deixar de fora onde só devem contar os
 * clientes (receita recorrente, por exemplo). Devolve um conjunto vazio enquanto
 * a base de dados ainda não tiver a coluna.
 */
export async function internalLeadIds(ctx: ApiContext): Promise<Set<string>> {
  const { data, error } = await ctx.supabase
    .from('leads')
    .select('id')
    .eq('workspace_id', ctx.workspaceId)
    .eq('internal', true)
    .limit(1000);
  if (missingColumn(error)) return new Set();
  if (error) throw fromPostgrest(error);
  return new Set(((data ?? []) as { id: string }[]).map((l) => l.id));
}

export async function listInternalProjects(ctx: ApiContext): Promise<InternalProject[]> {
  const leads = await listInternalLeads(ctx);
  if (!leads.length) return [];
  const ids = leads.map((l) => l.id);
  const ws = ctx.workspaceId;

  const [renewals, accesses, monitors, tasks] = await Promise.all([
    selectInBatches<{ lead_id: string; title: string; amount: number | string; period: RenewalPeriod; next_due_on: string }>(ids, (batch) =>
      ctx.supabase
        .from('client_renewals')
        .select('lead_id, title, amount, period, next_due_on')
        .eq('workspace_id', ws)
        .eq('active', true)
        .in('lead_id', batch),
    ),
    selectInBatches<{ lead_id: string }>(ids, (batch) =>
      ctx.supabase.from('lead_accesses').select('lead_id').eq('workspace_id', ws).in('lead_id', batch),
    ),
    selectInBatches<{ lead_id: string; active: boolean; is_up: boolean | null; down_since: string | null }>(ids, (batch) =>
      ctx.supabase.from('site_monitors').select('lead_id, active, is_up, down_since').eq('workspace_id', ws).in('lead_id', batch),
    ),
    selectInBatches<{ lead_id: string | null }>(ids, (batch) =>
      ctx.supabase.from('lead_tasks').select('lead_id').eq('workspace_id', ws).in('lead_id', batch).is('done_at', null),
    ),
  ]);

  const count = (rows: { lead_id: string | null }[]) => {
    const map = new Map<string, number>();
    for (const r of rows) if (r.lead_id) map.set(r.lead_id, (map.get(r.lead_id) ?? 0) + 1);
    return map;
  };
  const accessCount = count(accesses);
  const taskCount = count(tasks);
  const monitorOf = new Map(monitors.filter((m) => m.active).map((m) => [m.lead_id, m]));

  return leads.map((lead) => {
    const mine = renewals.filter((r) => r.lead_id === lead.id);
    const next = [...mine].sort((a, b) => a.next_due_on.localeCompare(b.next_due_on))[0] ?? null;
    const monitor = monitorOf.get(lead.id);
    return {
      id: lead.id,
      number: lead.number,
      name: lead.company_name,
      website: lead.website,
      notes: lead.problems ?? null,
      accesses: accessCount.get(lead.id) ?? 0,
      monthly_cost: mine.reduce((sum, r) => sum + renewalMonthly(Number(r.amount), r.period), 0),
      next_renewal: next ? { title: next.title, on: next.next_due_on, amount: Number(next.amount) } : null,
      monitor: monitor ? (monitor.is_up === false || monitor.down_since ? 'down' : 'ok') : null,
      open_tasks: taskCount.get(lead.id) ?? 0,
      created_at: lead.created_at,
    };
  });
}

export async function createInternalProject(ctx: ApiContext, input: InternalProjectCreate): Promise<Lead> {
  if (ctx.role !== 'owner' && ctx.role !== 'admin') {
    throw new ApiError(403, 'Sem permissão', 'Só o dono e os administradores criam projetos próprios.');
  }
  // Estado "cliente" para reaproveitar o projeto, os acessos e as renovações;
  // `internal` é o que o tira do funil, das estatísticas e da contabilidade.
  const result = await ctx.supabase
    .from('leads')
    .insert({
      workspace_id: ctx.workspaceId,
      company_name: input.name,
      website: input.website,
      // `problems` é a coluna de texto livre do lead; num projeto próprio são as notas.
      problems: input.notes,
      status: 'cliente',
      internal: true,
      created_by: ctx.user.id,
    })
    .select(LEAD_SELECT)
    .single();
  if (missingColumn(result.error)) throw notReady();
  return unwrap(result) as unknown as Lead;
}
