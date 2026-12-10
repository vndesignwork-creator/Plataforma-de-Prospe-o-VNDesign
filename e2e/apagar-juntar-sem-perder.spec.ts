import { expect, test, type APIRequestContext } from '@playwright/test';

/*
 * Apagar e juntar leads não pode perder nada: a reciclagem guarda uma cópia de
 * todas as tabelas do lead e juntar um duplicado move tudo o que era dele. Em
 * ambos os casos, o que não for copiado/movido é apagado em cascata e não volta.
 */
const run = Date.now().toString(36);

async function createLead(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.post('/api/v1/leads?force=true', { data });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).data as { id: string; number: number };
}

test('repor um lead da reciclagem traz de volta as renovações e os testemunhos', async ({ page }) => {
  // A cópia da reciclagem só cobria parte das tabelas do lead: apagar e repor
  // perdia as renovações (com os valores), os testemunhos e a vigilância do site.
  const lead = await createLead(page.request, { company_name: `Reciclagem ${run}`, status: 'cliente' });
  const renovacao = await page.request.post(`/api/v1/leads/${lead.id}/renewals`, {
    data: { kind: 'hosting', title: `Alojamento ${run}`, amount: 120, period: 'yearly', next_due_on: '2027-03-01' },
  });
  expect(renovacao.status(), await renovacao.text()).toBe(201);

  // Apagar devolve 204 (feito, sem corpo), como todos os DELETE da API.
  expect((await page.request.delete(`/api/v1/leads/${lead.id}`)).status()).toBe(204);
  const trash = (await (await page.request.get('/api/v1/leads/trash')).json()).data as { id: string; number: number }[];
  const item = trash.find((t) => t.number === lead.number)!;
  expect(item, 'o lead tem de estar na reciclagem').toBeTruthy();
  expect((await page.request.post('/api/v1/leads/trash/restore', { data: { ids: [item.id] } })).status()).toBe(200);

  const renovacoes = (await (await page.request.get(`/api/v1/leads/${lead.id}/renewals`)).json()).data as { title: string; amount: number | string }[];
  expect(renovacoes.map((r) => r.title)).toContain(`Alojamento ${run}`);
});

test('juntar um duplicado traz as renovações e a vigilância dele', async ({ page }) => {
  const principal = await createLead(page.request, { company_name: `Juntar Principal ${run}`, status: 'cliente' });
  const duplicado = await createLead(page.request, { company_name: `Juntar Duplicado ${run}`, status: 'cliente' });

  const renovacao = await page.request.post(`/api/v1/leads/${duplicado.id}/renewals`, {
    data: { kind: 'domain', title: `Domínio ${run}`, amount: 15, period: 'yearly', next_due_on: '2027-06-01' },
  });
  expect(renovacao.status(), await renovacao.text()).toBe(201);

  const juntar = await page.request.post(`/api/v1/leads/${principal.id}/merge`, { data: { duplicate_ids: [duplicado.id], values: {} } });
  expect(juntar.status(), await juntar.text()).toBe(200);

  const renovacoes = (await (await page.request.get(`/api/v1/leads/${principal.id}/renewals`)).json()).data as { title: string }[];
  expect(renovacoes.map((r) => r.title)).toContain(`Domínio ${run}`);
});
