import { expect, test, type Page } from '@playwright/test';
import { startStack, type StackHandle } from '../support/stack.mjs';

/**
 * Ranking pela equipe — `/admin/ranking`.
 *
 * A creator só enxerga o ranking do mês e o do desafio em andamento
 * (`authenticated-app.spec.ts`). O histórico dos desafios que já terminaram fica
 * aqui, para quem tem a capacidade `view-audit`.
 */
let stack: StackHandle;

test.beforeAll(async () => {
  stack = await startStack({ academyTest: true });
});
test.afterAll(async () => {
  await stack?.close();
});

async function signIn(page: Page, email: string, password: string) {
  await page.goto(`${stack.origin}/login`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login')),
    page.getByRole('button', { name: /entrar/i }).click(),
  ]);
}

test('ranking: creator não abre a tela da equipe', async ({ page }) => {
  await signIn(page, 'ana@nuy.test', 'senha-de-teste-123');
  await page.goto(`${stack.origin}/admin/ranking`);
  await expect(page).toHaveURL(/\/app\?access=denied/);
});

test('ranking: a equipe vê o mês e todos os desafios, com os encerrados marcados', async ({
  page,
}) => {
  await signIn(page, 'academy-admin@nuy.test', 'senha-de-teste-academy');
  await page.goto(`${stack.origin}/admin/ranking`);
  const main = page.locator('main');
  await expect(page.locator('h1')).toContainText('Ranking geral do mês');
  await expect(page.getByRole('link', { name: 'Ranking', exact: true })).toBeVisible();
  // Nada do que é da participante: posição própria e premiação.
  await expect(main).not.toContainText('Sua posição');
  await expect(main).not.toContainText('Premiação mensal do Top 5');
  await expect(main.getByRole('link', { name: 'Desafio: Reels de verão NUY' })).toBeVisible();
  // O desafio que já terminou só aparece para a equipe, marcado como encerrado.
  await main.getByRole('link', { name: 'Desafio: Look de inverno (encerrado)' }).click();
  await expect(page.locator('h1')).toContainText('Ranking do desafio');
  await expect(main).toContainText('3.900 pontos ganhos');
  await expect(main).toContainText('Este desafio já terminou');
  // Privacidade: a equipe também só vê o nome público.
  expect((await main.textContent()) ?? '').not.toContain('@');
});
