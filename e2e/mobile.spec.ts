import { expect, test } from '@playwright/test';

test('no telemóvel a lista mostra cartões e o menu abre', async ({ page }) => {
  await page.goto('/leads');
  await expect(page.getByRole('heading', { level: 1, name: 'Leads', exact: true })).toBeVisible();
  await expect(page.locator('table')).toBeHidden();
  // No telemóvel as páginas estão na barra de baixo; o resto abre no "Mais".
  await expect(page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Leads' })).toBeVisible();
  // exact: sem isto, "Mais" apanha também o botão de ordenar ("Ordenar leads: Mais recentes").
  await page.getByRole('button', { name: 'Mais', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Definições' })).toBeVisible();
  // Sem scroll horizontal na página.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('no telemóvel o dashboard, o Kanban e a importação não têm scroll horizontal', async ({ page }) => {
  for (const path of ['/dashboard', '/kanban', '/importar']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(1);
  }
});

test('no telemóvel deslizar no Kanban faz scroll e não arrasta cartões; manter premido arrasta', async ({ page, context }) => {
  const run = Date.now().toString(36);
  for (let i = 0; i < 6; i++) await page.request.post('/api/v1/leads', { data: { company_name: `Deslizar ${run} ${i}` } });
  await page.goto('/kanban');
  const column = page.getByLabel('Leads em Identificado');
  await expect(column.getByText(`Deslizar ${run} 0`)).toBeVisible();

  const cdp = await context.newCDPSession(page);
  const touch = (type: string, x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  async function swipe(x1: number, y1: number, x2: number, y2: number, hold = 0) {
    await touch('touchStart', x1, y1);
    if (hold) await page.waitForTimeout(hold);
    for (let i = 1; i <= 15; i++) {
      await touch('touchMove', x1 + ((x2 - x1) * i) / 15, y1 + ((y2 - y1) * i) / 15);
      await page.waitForTimeout(16);
    }
    await touch('touchEnd');
    await page.waitForTimeout(500);
  }
  const scroller = page.locator('[data-column]').first().locator('..');
  const box = (await column.locator('li').first().boundingBox())!;

  // Para cima: a página faz scroll e nenhum lead muda de estado.
  await swipe(box.x + 120, box.y + 20, box.x + 120, box.y - 200);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(50);
  // Para o lado: o quadro passa para a coluna seguinte.
  // Em cima de um cartão do quadro (o topo da página, com a dica e os filtros, já ocupa meio ecrã).
  const card = (await column.locator('li').nth(1).boundingBox())!;
  const middle = Math.min(card.y + card.height / 2, page.viewportSize()!.height - 40);
  await swipe(box.x + 220, middle, box.x + 20, middle + 5);
  expect(await scroller.evaluate((e) => e.scrollLeft)).toBeGreaterThan(100);
  await expect(page.getByText(/→ /)).toHaveCount(0);

  // Manter premido e arrastar para a coluna seguinte muda o estado.
  await page.getByRole('navigation', { name: 'Colunas do Kanban' }).getByRole('button', { name: /^Identificado/ }).click();
  await page.waitForTimeout(600);
  const first = (await column.locator('li').first().boundingBox())!;
  const viewport = page.viewportSize()!;
  await swipe(first.x + 120, first.y + 20, viewport.width - 10, first.y + 40, 450);
  await expect(page.getByText(/→ /)).toBeVisible();
});

test('no telemóvel: contacto rápido na ficha, ordenar a lista e formulário curto', async ({ page }) => {
  const run = Date.now().toString(36);
  const lead = (
    await (await page.request.post('/api/v1/leads', { data: { company_name: `Contacto Rápido ${run}`, phone: '912 345 678' } })).json()
  ).data;
  await page.goto(`/leads/${lead.id}`);
  const contact = page.getByRole('navigation', { name: 'Contactar' });
  await expect(contact.getByRole('link', { name: 'Ligar' })).toHaveAttribute('href', 'tel:912345678');
  // WhatsApp: menu com mensagens prontas (e a opção de abrir só a conversa).
  await contact.getByRole('button', { name: /WhatsApp/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Abrir a conversa sem mensagem' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/leads');
  await expect(page.getByLabel('Ordenar leads')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Escolher colunas visíveis' })).toBeHidden();
  await page.getByLabel('Ordenar leads').click();
  await page.getByRole('menuitemradio', { name: 'Empresa (A–Z)' }).click();
  await expect(page).toHaveURL(/sort=company_name&order=asc/);
  await expect(page.getByLabel('Ordenar leads')).toHaveAccessibleName('Ordenar leads: Empresa (A–Z)');

  await page.goto('/leads/novo');
  await expect(page.getByLabel('Telefone')).toBeVisible();
  await expect(page.getByLabel('Assunto do email')).toBeHidden();
  await page.locator('summary').filter({ hasText: 'Mais detalhes' }).click();
  await expect(page.getByLabel('Assunto do email')).toBeVisible();
});

test('no telemóvel as tarefas compridas usam a largura toda; as ações ficam no botão ⋯', async ({ page }) => {
  const lead = (await (await page.request.post('/api/v1/leads', { data: { company_name: `Tarefas Telemóvel ${Date.now().toString(36)}` } })).json()).data;
  const long = 'lorem ipsum dolor sit amet consectetuer adipiscing elit. maecenas porttitor congue massa ipsum dolor sit amet consectetuer adipiscing elit.';
  expect((await page.request.post(`/api/v1/leads/${lead.id}/tasks`, { data: { title: long } })).status()).toBe(201);
  await page.goto(`/leads/${lead.id}`);
  const row = page.locator('#tarefas').getByRole('listitem').filter({ hasText: long });
  await expect(row).toBeVisible();
  // Sem a coluna de ícones: o texto ocupa quase toda a linha.
  await expect(row.getByRole('button', { name: /^Duplicar:/ })).toBeHidden();
  const [rowBox, textBox] = [(await row.boundingBox())!, (await row.getByText(long).boundingBox())!];
  expect(textBox.width).toBeGreaterThan(rowBox.width * 0.65);
  await row.getByRole('button', { name: /^Mais ações:/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Copiar o texto' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Duplicar' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Apagar' })).toBeVisible();
  await page.keyboard.press('Escape');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
