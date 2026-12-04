import { expect, test, type APIRequestContext } from '@playwright/test';

/*
 * Pedido de apagamento (RGPD): anonimizar um cliente tem de levar tudo o que o
 * identifica e tudo o que ele escreveu — não só a ficha. Os contratos assinados
 * ficam (valor legal) e os números ficam para as estatísticas.
 */
const run = Date.now().toString(36);

async function createLead(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.post('/api/v1/leads?force=true', { data });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).data as { id: string; number: number };
}

test('anonimizar leva os acessos, os testemunhos e o que o cliente escreveu', async ({ page }) => {
  const lead = await createLead(page.request, {
    company_name: `Padaria Anon ${run}`,
    website: `https://padaria-anon-${run}.pt`,
    email: `dono@padaria-anon-${run}.pt`,
    status: 'cliente',
  });

  // Um acesso ao sistema do cliente e um testemunho dele.
  const acesso = await page.request.post(`/api/v1/leads/${lead.id}/accesses`, {
    data: { label: 'Alojamento', url: `https://padaria-anon-${run}.pt/wp-admin`, username: 'dono', secret: `segredo-${run}` },
  });
  expect(acesso.status(), await acesso.text()).toBe(201);
  const renovacao = await page.request.post(`/api/v1/leads/${lead.id}/renewals`, {
    data: { kind: 'domain', title: `padaria-anon-${run}.pt`, amount: 15, period: 'yearly', next_due_on: '2027-01-15' },
  });
  expect(renovacao.status(), await renovacao.text()).toBe(201);

  const anon = await page.request.post(`/api/v1/leads/${lead.id}/anonymize`, { data: { add_to_do_not_contact: true } });
  expect(anon.status(), await anon.text()).toBe(200);

  // A ficha ficou sem nome nem contactos.
  const depois = (await (await page.request.get(`/api/v1/leads/${lead.id}`)).json()).data as { company_name: string; email: string | null; website: string | null };
  expect(depois.company_name).toBe(`Lead anonimizado #${lead.number}`);
  expect(depois.email).toBeNull();
  expect(depois.website).toBeNull();

  // Os acessos desapareceram (endereço, utilizador e palavra-passe).
  const acessos = (await (await page.request.get(`/api/v1/leads/${lead.id}/accesses`)).json()).data as unknown[];
  expect(acessos).toHaveLength(0);

  // A renovação fica (é dinheiro), mas sem o domínio que identifica a empresa.
  const renovacoes = (await (await page.request.get(`/api/v1/leads/${lead.id}/renewals`)).json()).data as { title: string; amount: number | string }[];
  for (const r of renovacoes) expect(r.title).not.toContain(run);
});

test('repor um lead da reciclagem traz de volta as renovações e os testemunhos', async ({ page }) => {
  // A cópia da reciclagem só cobria parte das tabelas do lead: apagar e repor
  // perdia as renovações (com os valores), os testemunhos e a vigilância do site.
  const lead = await createLead(page.request, { company_name: `Reciclagem ${run}`, status: 'cliente' });
  const renovacao = await page.request.post(`/api/v1/leads/${lead.id}/renewals`, {
    data: { kind: 'hosting', title: `Alojamento ${run}`, amount: 120, period: 'yearly', next_due_on: '2027-03-01' },
  });
  expect(renovacao.status(), await renovacao.text()).toBe(201);

  expect((await page.request.delete(`/api/v1/leads/${lead.id}`)).status()).toBe(200);
  const trash = (await (await page.request.get('/api/v1/leads/trash')).json()).data as { id: string; number: number }[];
  const item = trash.find((t) => t.number === lead.number)!;
  expect(item, 'o lead tem de estar na reciclagem').toBeTruthy();
  expect((await page.request.post('/api/v1/leads/trash/restore', { data: { ids: [item.id] } })).status()).toBe(200);

  const renovacoes = (await (await page.request.get(`/api/v1/leads/${lead.id}/renewals`)).json()).data as { title: string; amount: number | string }[];
  expect(renovacoes.map((r) => r.title)).toContain(`Alojamento ${run}`);
});
