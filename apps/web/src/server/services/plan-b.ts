/**
 * Plano B: tudo o que alguém de confiança precisa de saber se ficares impedido
 * de trabalhar — clientes em curso e o que lhes deves, o que há a receber, as
 * renovações a pagar, onde estão os acessos e quem avisar.
 *
 * Nunca inclui palavras-passe: só diz onde elas estão ("Bitwarden · Clientes/X")
 * e quantos acessos há guardados em cada cliente.
 */
import { PROJECT_STAGE_LABELS, addDays, todayIso, type PlanB } from '@vndesign/core';
import { selectAllInBatches, selectAllPages } from '../batch';
import type { ApiContext } from '../context';
import { getSettings } from './workspace';

/** As renovações até aqui entram no plano (o que é preciso pagar a seguir). */
const RENEWAL_DAYS = 120;

type LeadRow = { id: string; number: number; company_name: string; project_title: string | null; email: string | null; phone: string | null; contact_name: string | null };

export async function planB(ctx: ApiContext): Promise<PlanB> {
  const today = todayIso();
  const until = addDays(today, RENEWAL_DAYS);

  const leads = await selectAllPages<LeadRow>((from, to) =>
    ctx.supabase
      .from('leads')
      .select('id, number, company_name, project_title, email, phone, contact_name')
      .eq('workspace_id', ctx.workspaceId)
      .eq('status', 'cliente')
      .eq('internal', false)
      .is('archived_at', null)
      .is('anonymized_at', null)
      .order('company_name')
      .order('id')
      .range(from, to),
  );
  const ids = leads.map((l) => l.id);

  if (!ids.length) {
    const settings = await getSettings(ctx);
    return { today, clients: [], renewals: [], outstanding_total: 0, notes: settings.plan_b_notes ?? null };
  }

  // Em lotes de ids e página a página: com algumas centenas de clientes, a lista de
  // ids num só pedido dá um endereço que o PostgREST recusa (414) e esta página — a
  // que alguém vai abrir se te acontecer algo — deixava de abrir.
  const [projects, payments, renewals, accesses] = await Promise.all([
    // Ordenar por lead_id (a chave desta tabela): não há coluna "id" e o pedido
    // era recusado — a página do Plano B dizia "Base de dados por atualizar".
    selectAllInBatches<{ lead_id: string; stage: string; due_on: string | null }>(ids, (batch, from, to) =>
      ctx.supabase.from('lead_projects').select('lead_id, stage, due_on').eq('workspace_id', ctx.workspaceId).in('lead_id', batch).order('lead_id').range(from, to),
    ),
    selectAllInBatches<{ lead_id: string; amount: number }>(ids, (batch, from, to) =>
      ctx.supabase
        .from('lead_payments')
        .select('lead_id, amount, due_on')
        .eq('workspace_id', ctx.workspaceId)
        .in('lead_id', batch)
        .is('paid_on', null)
        .order('id')
        .range(from, to),
    ),
    // Só as renovações destes clientes: as dos projetos próprios são custos meus (ficam
    // fora do Plano B) e apareciam aqui sem nome, como um cliente "—".
    selectAllInBatches<{ lead_id: string; title: string; amount: number; next_due_on: string }>(ids, (batch, from, to) =>
      ctx.supabase
        .from('client_renewals')
        .select('lead_id, title, amount, next_due_on')
        .eq('workspace_id', ctx.workspaceId)
        .eq('active', true)
        .lte('next_due_on', until)
        .in('lead_id', batch)
        .order('id')
        .range(from, to),
    ),
    selectAllInBatches<{ lead_id: string; label: string; vault_ref: string | null }>(ids, (batch, from, to) =>
      ctx.supabase.from('lead_accesses').select('lead_id, label, vault_ref').eq('workspace_id', ctx.workspaceId).in('lead_id', batch).order('id').range(from, to),
    ),
  ]);

  const stageOf = new Map<string, { stage: string; due_on: string | null }>();
  for (const p of projects) stageOf.set(p.lead_id, p);

  const owed = new Map<string, number>();
  for (const p of payments) owed.set(p.lead_id, (owed.get(p.lead_id) ?? 0) + Number(p.amount));

  const vault = new Map<string, { count: number; where: string[] }>();
  for (const a of accesses) {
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
    // A data mais próxima primeiro (os lotes vêm cada um pela sua ordem).
    renewals: renewals
      .slice()
      .sort((a, b) => a.next_due_on.localeCompare(b.next_due_on))
      .map((r) => ({
        client: byLead.get(r.lead_id)?.company_name ?? '—',
        title: r.title,
        amount: Number(r.amount),
        next_due_on: r.next_due_on,
      })),
    outstanding_total: [...owed.values()].reduce((sum, v) => sum + v, 0),
    notes: (await getSettings(ctx)).plan_b_notes ?? null,
  };
}
