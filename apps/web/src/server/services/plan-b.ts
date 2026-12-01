/**
 * Plano B: tudo o que alguém de confiança precisa de saber se ficares impedido
 * de trabalhar — clientes em curso e o que lhes deves, o que há a receber, as
 * renovações a pagar, onde estão os acessos e quem avisar.
 *
 * Nunca inclui palavras-passe: só diz onde elas estão ("Bitwarden · Clientes/X")
 * e quantos acessos há guardados em cada cliente.
 */
import { PROJECT_STAGE_LABELS, addDays, todayIso, type PlanB } from '@vndesign/core';
import type { ApiContext } from '../context';
import { fromPostgrest } from '../http';
import { getSettings } from './workspace';

/** As renovações até aqui entram no plano (o que é preciso pagar a seguir). */
const RENEWAL_DAYS = 120;

type LeadRow = { id: string; number: number; company_name: string; project_title: string | null; email: string | null; phone: string | null; contact_name: string | null };

export async function planB(ctx: ApiContext): Promise<PlanB> {
  const today = todayIso();
  const until = addDays(today, RENEWAL_DAYS);

  const { data: leadRows, error } = await ctx.supabase
    .from('leads')
    .select('id, number, company_name, project_title, email, phone, contact_name')
    .eq('workspace_id', ctx.workspaceId)
    .eq('status', 'cliente')
    .eq('internal', false)
    .is('archived_at', null)
    .is('anonymized_at', null)
    .order('company_name');
  if (error) throw fromPostgrest(error);
  const leads = (leadRows ?? []) as LeadRow[];
  const ids = leads.map((l) => l.id);

  if (!ids.length) {
    const settings = await getSettings(ctx);
    return { today, clients: [], renewals: [], outstanding_total: 0, notes: settings.plan_b_notes ?? null };
  }

  const [projects, payments, renewals, accesses] = await Promise.all([
    ctx.supabase.from('lead_projects').select('lead_id, stage, due_on').eq('workspace_id', ctx.workspaceId).in('lead_id', ids),
    ctx.supabase
      .from('lead_payments')
      .select('lead_id, amount, due_on')
      .eq('workspace_id', ctx.workspaceId)
      .in('lead_id', ids)
      .is('paid_on', null),
    ctx.supabase
      .from('client_renewals')
      .select('lead_id, title, amount, next_due_on')
      .eq('workspace_id', ctx.workspaceId)
      .eq('active', true)
      .lte('next_due_on', until)
      .order('next_due_on'),
    ctx.supabase.from('lead_accesses').select('lead_id, label, vault_ref').eq('workspace_id', ctx.workspaceId).in('lead_id', ids),
  ]);
  for (const r of [projects, payments, renewals, accesses]) if (r.error) throw fromPostgrest(r.error);

  const stageOf = new Map<string, { stage: string; due_on: string | null }>();
  for (const p of (projects.data ?? []) as { lead_id: string; stage: string; due_on: string | null }[]) stageOf.set(p.lead_id, p);

  const owed = new Map<string, number>();
  for (const p of (payments.data ?? []) as { lead_id: string; amount: number }[]) owed.set(p.lead_id, (owed.get(p.lead_id) ?? 0) + Number(p.amount));

  const vault = new Map<string, { count: number; where: string[] }>();
  for (const a of (accesses.data ?? []) as { lead_id: string; vault_ref: string | null }[]) {
    const entry = vault.get(a.lead_id) ?? { count: 0, where: [] };
    entry.count += 1;
    if (a.vault_ref && !entry.where.includes(a.vault_ref)) entry.where.push(a.vault_ref);
    vault.set(a.lead_id, entry);
  }

  const byLead = new Map(leads.map((l) => [l.id, l]));
  return {
    today,
    clients: leads.map((l) => {
      const project = stageOf.get(l.id);
      const access = vault.get(l.id);
      return {
        id: l.id,
        number: l.number,
        name: l.company_name,
        project_title: l.project_title,
        stage: project ? (PROJECT_STAGE_LABELS[project.stage as keyof typeof PROJECT_STAGE_LABELS] ?? null) : null,
        due_on: project?.due_on ?? null,
        outstanding: owed.get(l.id) ?? 0,
        contact: [l.contact_name, l.email, l.phone].filter(Boolean).join(' · ') || null,
        accesses: access?.count ?? 0,
        accesses_where: access?.where ?? [],
      };
    }),
    renewals: ((renewals.data ?? []) as { lead_id: string; title: string; amount: number; next_due_on: string }[]).map((r) => ({
      client: byLead.get(r.lead_id)?.company_name ?? '—',
      title: r.title,
      amount: Number(r.amount),
      next_due_on: r.next_due_on,
    })),
    outstanding_total: [...owed.values()].reduce((sum, v) => sum + v, 0),
    notes: (await getSettings(ctx)).plan_b_notes ?? null,
  };
}
