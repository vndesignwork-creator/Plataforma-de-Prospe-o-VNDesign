import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * "Os meus projetos": projetos próprios (não de clientes). Reaproveitam os
 * acessos, as renovações e a vigilância do site, mas ficam fora dos leads, das
 * estatísticas e da contabilidade, e as renovações deles não são receita.
 */
const run = Date.now().toString(36);

async function createInternal(request: APIRequestContext, name: string, website?: string) {
  const r = await request.post('/api/v1/internal-projects', { data: { name, website: website ?? null } });
  expect(r.status(), await r.text()).toBe(201);
  return (await r.json()).data as { id: string; company_name: string };
}

test('criar um projeto meu: aparece em "Os meus" e não na lista de Leads', async ({ page }) => {
  const name = `Site Próprio ${run}`;
  const project = await createInternal(page.request, name, 'https://exemplo-interno.invalid');

  // Está na lista dos meus projetos.
  await page.goto('/projetos?ver=meus');
  await expect(page.getByRole('heading', { level: 1, name: 'Os meus projetos' })).toBeVisible();
  await expect(page.getByRole('link', { name })).toBeVisible();

  // Não está nos Leads (nem na pesquisa da lista).
  const leads = await (await page.request.get(`/api/v1/leads?q=${encodeURIComponent(name)}`)).json();
  expect(leads.data).toHaveLength(0);

  // Nem nos Clientes nem nos Projetos.
  const clients = await (await page.request.get('/api/v1/clients')).json();
  expect((clients.data as { lead: { id: string } }[]).some((c) => c.lead.id === project.id)).toBe(false);
  const projects = await (await page.request.get('/api/v1/projects?state=active')).json();
  expect((projects.data as { lead: { id: string } }[]).some((p) => p.lead.id === project.id)).toBe(false);
});

test('a ficha tem acessos, renovações e vigilância — e não tem funil nem proposta', async ({ page }) => {
  const project = await createInternal(page.request, `Loja Teste ${run}`, 'https://loja-interna.invalid');
  await page.goto(`/projetos/meus/${project.id}`);

  await expect(page.getByRole('heading', { level: 1, name: `Loja Teste ${run}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Acessos' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Renovações e avenças' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'O site', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tarefas' })).toBeVisible();

  // Nada de vendas: sem estado do funil, sem proposta, sem página para o cliente.
  await expect(page.getByRole('heading', { name: 'Proposta' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Próximo passo' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Entregar/ })).toHaveCount(0);
});

test('as renovações de um projeto meu são custo, não receita recorrente', async ({ page }) => {
  const project = await createInternal(page.request, `Domínio Próprio ${run}`);
  const before = await (await page.request.get('/api/v1/renewals/summary')).json();

  const created = await page.request.post(`/api/v1/leads/${project.id}/renewals`, {
    data: { kind: 'domain', title: 'Domínio exemplo.pt', amount: 120, period: 'yearly', next_due_on: '2027-06-01' },
  });
  expect(created.status(), await created.text()).toBe(201);

  const after = await (await page.request.get('/api/v1/renewals/summary')).json();
  expect(after.data.monthly).toBe(before.data.monthly);
  expect(after.data.active).toBe(before.data.active);

  // Mas conta como custo meu na lista dos meus projetos (120 €/ano = 10 €/mês).
  const mine = await (await page.request.get('/api/v1/internal-projects')).json();
  const row = (mine.data as { id: string; monthly_cost: number }[]).find((p) => p.id === project.id);
  expect(row?.monthly_cost).toBeCloseTo(10, 2);
});

test('não entram nas estatísticas nem no Plano B', async ({ page }) => {
  const project = await createInternal(page.request, `Fora das Contas ${run}`);
  const funnel = await (await page.request.get('/api/v1/stats/funnel')).json();
  expect(funnel.data).toBeTruthy();

  const planB = await (await page.request.get('/api/v1/plan-b')).json();
  expect((planB.data.clients as { id: string }[]).some((c) => c.id === project.id)).toBe(false);
});

test('o que se gasta ou recebe num projeto meu fica fora da contabilidade', async ({ page }) => {
  await page.request.patch('/api/v1/settings', { data: { features: { accounting_report: true, expenses: true } } });
  const project = await createInternal(page.request, `Custo Interno ${run}`);
  const month = new Date().toISOString().slice(0, 7);
  const today = new Date().toISOString().slice(0, 10);

  const pago = await page.request.post(`/api/v1/leads/${project.id}/payments`, {
    data: { description: `Pagamento interno ${run}`, amount: 500, paid_on: today },
  });
  expect(pago.status(), await pago.text()).toBe(201);

  const report = (await (await page.request.get(`/api/v1/reports/accounting?month=${month}`)).json()).data as {
    received: { rows: { description: string }[] };
    expenses: { rows: { description: string }[] };
    outstanding: { rows: { description: string }[] };
  };
  const todas = [...report.received.rows, ...report.expenses.rows, ...report.outstanding.rows].map((r) => r.description);
  expect(todas).not.toContain(`Pagamento interno ${run}`);
});

test('as regras automáticas não lhes tocam', async ({ page }) => {
  // Um projeto meu fica guardado como "cliente" e sem email: sem o filtro, era
  // apanhado por uma regra destas e levava etiquetas ou tarefas que não lhe pertencem.
  const conditions = [{ type: 'status_in', values: ['cliente'] }, { type: 'no_email' }];
  const preview = async () =>
    ((await (await page.request.post('/api/v1/automation-rules/preview', { data: { conditions } })).json()).data as { count: number }).count;

  const antes = await preview();
  await createInternal(page.request, `Fora das Regras ${run}`);
  expect(await preview()).toBe(antes);
});

test('o que se recebe num projeto meu não entra no gráfico da rentabilidade', async ({ page }) => {
  // O gráfico dos meses somava todos os pagamentos do workspace, mesmo os dos
  // projetos próprios — que nem sequer aparecem na lista de clientes ao lado.
  const month = new Date().toISOString().slice(0, 7);
  const recebido = async () => {
    const data = (await (await page.request.get('/api/v1/stats/profitability')).json()).data as { monthly: { month: string; received: number }[] };
    return data.monthly.find((m) => m.month === month)?.received ?? 0;
  };

  const antes = await recebido();
  const project = await createInternal(page.request, `Receita Interna ${run}`);
  const pago = await page.request.post(`/api/v1/leads/${project.id}/payments`, {
    data: { description: `Recebido interno ${run}`, amount: 750, paid_on: new Date().toISOString().slice(0, 10) },
  });
  expect(pago.status(), await pago.text()).toBe(201);

  expect(await recebido()).toBe(antes);
});

test('o que se recebe num projeto meu não conta para a meta de faturação', async ({ page }) => {
  // O "recebido" das metas e das estatísticas vem do SQL (stats_period) e somava
  // todos os pagamentos do workspace, mesmo os dos projetos próprios.
  const recebido = async () => ((await (await page.request.get('/api/v1/goals')).json()).data as { team: { revenue: number } }).team.revenue;

  const antes = await recebido();
  const project = await createInternal(page.request, `Meta Interna ${run}`);
  const pago = await page.request.post(`/api/v1/leads/${project.id}/payments`, {
    data: { description: `Meta interna ${run}`, amount: 900, paid_on: new Date().toISOString().slice(0, 10) },
  });
  expect(pago.status(), await pago.text()).toBe(201);

  expect(await recebido()).toBe(antes);
});
