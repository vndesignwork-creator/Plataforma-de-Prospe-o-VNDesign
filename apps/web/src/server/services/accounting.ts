/**
 * Relatório mensal para a contabilidade: recebido (pagamentos pagos no mês),
 * despesas (dos projetos, no mês) e por receber (o que falta pagar com data até
 * ao fim do mês, ou sem data). Em JSON, PDF ou Excel.
 */
import { ACCOUNTING_MONTH, monthLabel, monthRange, todayIso, type AccountingReport } from '@vndesign/core';
import type { ApiContext } from '../context';
import { fixedCostsOfMonth } from './fixed-costs';
import { internalLeadIds } from './internal-projects';
import { ApiError } from '../http';
import { selectAllPages } from '../batch';
import { getSettings } from './workspace';

type Lead = { id: string; number: number; company_name: string };
type Row = { lead_id: string; description: string; amount: number | string; paid_on?: string | null; method?: string | null; spent_on?: string; due_on?: string | null };
const round = (n: number) => Math.round(n * 100) / 100;

export async function accountingReport(ctx: ApiContext, month: string): Promise<AccountingReport> {
  if (!ACCOUNTING_MONTH.test(month)) throw new ApiError(422, 'Mês inválido', 'Usa o formato AAAA-MM (ex.: 2026-11).');
  const settings = await getSettings(ctx);
  if (!settings.features.accounting_report) throw new ApiError(404, 'Relatório desligado', 'Liga-o em Definições → Funcionalidades.');
  const { from, to } = monthRange(month);
  const today = todayIso();
  // Página a página: o PostgREST devolve 1000 linhas de cada vez e o `.limit()` não as
  // aumenta — o relatório que vai para a contabilidade ficava calado com os totais curtos
  // (o "por receber" junta tudo o que está em dívida, não só o do mês).
  const [paid, spent, open] = await Promise.all([
    selectAllPages<Row>((a, b) =>
      ctx.supabase
        .from('lead_payments')
        .select('lead_id, description, amount, paid_on, method')
        .eq('workspace_id', ctx.workspaceId)
        .gte('paid_on', from)
        .lte('paid_on', to)
        .order('paid_on')
        .order('id')
        .range(a, b),
    ),
    settings.features.expenses
      ? selectAllPages<Row>((a, b) =>
          ctx.supabase
            .from('project_expenses')
            .select('lead_id, description, amount, spent_on')
            .eq('workspace_id', ctx.workspaceId)
            .gte('spent_on', from)
            .lte('spent_on', to)
            .order('spent_on')
            .order('id')
            .range(a, b),
        )
      : Promise.resolve([] as Row[]),
    selectAllPages<Row>((a, b) =>
      ctx.supabase
        .from('lead_payments')
        .select('lead_id, description, amount, due_on')
        .eq('workspace_id', ctx.workspaceId)
        .is('paid_on', null)
        .or(`due_on.is.null,due_on.lte.${to}`)
        .order('due_on', { nullsFirst: false })
        .order('id')
        .range(a, b),
    ),
  ]);
  // Os projetos próprios são meus, não de clientes: o que se gasta ou recebe neles
  // não entra no relatório que vai para a contabilidade.
  const internal = await internalLeadIds(ctx);
  const mine = (rows: Row[]) => rows.filter((r) => !internal.has(r.lead_id));
  const paidRows = mine(paid);
  const spentRows = mine(spent);
  const openRows = mine(open);
  const ids = [...new Set([...paidRows, ...spentRows, ...openRows].map((r) => r.lead_id))];
  const leads = new Map<string, Lead>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await ctx.supabase.from('leads').select('id, number, company_name').eq('workspace_id', ctx.workspaceId).in('id', ids.slice(i, i + 200));
    for (const l of (data ?? []) as Lead[]) leads.set(l.id, l);
  }
  const who = (id: string) => ({ client: leads.get(id)?.company_name ?? '—', lead_number: leads.get(id)?.number ?? null });
  // Passado da data: no mês de hoje conta até hoje; num mês passado, até ao fim desse mês.
  const cutoff = to < today ? to : today;
  const received = paidRows.map((r) => ({ date: r.paid_on ?? null, ...who(r.lead_id), description: r.description, amount: Number(r.amount), method: r.method ?? null }));
  const expenses = spentRows.map((r) => ({ date: r.spent_on ?? null, ...who(r.lead_id), description: r.description, amount: Number(r.amount) }));
  const outstanding = openRows.map((r) => ({
    date: r.due_on ?? null,
    ...who(r.lead_id),
    description: r.description,
    amount: Number(r.amount),
    overdue: !!r.due_on && r.due_on < cutoff,
  }));
  // Custos fixos do mês (não são de nenhum projeto).
  const fixed = (await fixedCostsOfMonth(ctx, month)).map((c) => ({
    date: null,
    client: '—',
    lead_number: null,
    description: c.description,
    amount: c.amount,
  }));
  const sum = (rows: { amount: number }[]) => round(rows.reduce((a, r) => a + r.amount, 0));
  const receivedTotal = sum(received);
  const expensesTotal = sum(expenses);
  const fixedTotal = sum(fixed);
  return {
    month,
    label: monthLabel(month),
    from,
    to,
    received: { total: receivedTotal, rows: received },
    expenses: { total: expensesTotal, rows: expenses },
    fixed: { total: fixedTotal, rows: fixed },
    outstanding: { total: sum(outstanding), overdue: sum(outstanding.filter((r) => r.overdue)), rows: outstanding },
    result: round(receivedTotal - expensesTotal - fixedTotal),
  };
}
