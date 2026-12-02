import { expect, test } from '@playwright/test';

test('o teclado mostra todas as fotos do carrossel com movimento reduzido', async ({ page }) => {
  const mobile = test.info().project.name === 'mobile';
  await page.setViewportSize({ width: mobile ? 390 : 1440, height: mobile ? 844 : 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  const community = page.locator('#comunidade');
  const track = community.getByRole('group', { name: 'Fotos das criadoras NUY' });
  const announcement = community.locator('[aria-live="polite"]');

  await track.focus();
  await track.press('End');
  await expect(track).toBeFocused();
  await expect(announcement).toHaveText(/@bylaricavalcanti, foto 7 de 7/);
  const lastPhoto = track.getByRole('img', { name: /@bylaricavalcanti/ });
  await expect
    .poll(() =>
      lastPhoto.evaluate((image) => {
        const photo = image.getBoundingClientRect();
        const viewport = image.closest('#editorial-creator-track')!.getBoundingClientRect();
        return (
          (Math.min(photo.right, viewport.right) - Math.max(photo.left, viewport.left)) /
          photo.width
        );
      }),
    )
    .toBeGreaterThan(0.99);
  await track.press('ArrowLeft');
  await expect(announcement).toHaveText(/@julianavilargh, foto 6 de 7/);
  await track.press('ArrowLeft');
  await expect(announcement).toHaveText(/@mariannemarie94, foto 5 de 7/);
  await track.press('ArrowRight');
  await expect(announcement).toHaveText(/@julianavilargh, foto 6 de 7/);
  await track.press('Home');
  await expect(announcement).toHaveText(/@thay_emilyane, foto 1 de 7/);
  await track.press('ArrowRight');
  await expect(announcement).toHaveText(/@jusouza_blog, foto 2 de 7/);
  await expect.poll(() => track.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  await community.getByRole('button', { name: 'Ver fotos anteriores' }).click();
  await expect.poll(() => track.evaluate((node) => node.scrollLeft)).toBe(0);
});

test('o carrossel mantém rolagem contínua e permite pausar e retornar', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const community = page.locator('#comunidade');
  const track = community.getByRole('group', { name: 'Fotos das criadoras NUY' });
  const scrollLeft = () => track.evaluate((node) => node.scrollLeft);
  await track.scrollIntoViewIfNeeded();
  await expect.poll(scrollLeft).toBeGreaterThan(20);
  await community.getByRole('button', { name: 'Pausar carrossel' }).click();
  const paused = await scrollLeft();
  await page.waitForTimeout(250);
  expect(await scrollLeft()).toBe(paused);
  await community.getByRole('button', { name: 'Reproduzir carrossel' }).click();
  await expect(community.getByRole('button', { name: 'Pausar carrossel' })).toBeVisible();
  await track.scrollIntoViewIfNeeded();
  await expect.poll(scrollLeft).toBeGreaterThan(paused + 20);
});

test('movimento reduzido desativa o movimento contínuo', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const community = page.locator('#comunidade');
  const track = community.getByRole('group', { name: 'Fotos das criadoras NUY' });
  await track.scrollIntoViewIfNeeded();
  await expect.poll(() => track.evaluate((node) => node.scrollLeft)).toBeGreaterThan(20);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(community.getByRole('button', { name: 'Pausar carrossel' })).toHaveCount(0);
  const stopped = await track.evaluate((node) => node.scrollLeft);
  await page.waitForTimeout(250);
  expect(await track.evaluate((node) => node.scrollLeft)).toBe(stopped);
  await community.getByRole('button', { name: 'Ver próximas fotos' }).click();
  await expect.poll(() => track.evaluate((node) => node.scrollLeft)).toBeGreaterThan(stopped);
});

test('o FAQ expande e recolhe por teclado com foco visível', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const details = page.locator('#faq details');
  await expect(details).toHaveCount(6);
  await expect(page.locator('#faq details[open]')).toHaveCount(0);
  const rewards = details.filter({ hasText: 'Como funcionam as recompensas?' });
  const question = rewards.locator('summary');
  await question.focus();
  await question.press('Enter');
  await expect(question).toBeFocused();
  expect(await question.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe(
    'none',
  );
  await expect(rewards.locator('p')).toBeVisible();
  await expect(rewards.locator('p')).toContainText(/conforme disponibilidade e regras/);
  await expect(rewards.locator('p')).toContainText(/não garante uma recompensa específica/);
  await question.press('Space');
  await expect(rewards.locator('p')).toBeHidden();
});

test('sem JavaScript a página inteira nasce visível e as âncoras funcionam', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await page.goto(baseURL!);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    for (const id of ['comunidade', 'o-que-e', 'como-participar', 'faq', 'cta-final']) {
      await expect(page.locator('#' + id)).toBeVisible();
    }
    await page.getByRole('banner').getByRole('link', { name: 'Como participar' }).click();
    await expect(page).toHaveURL(/#como-participar$/);
  } finally {
    await context.close();
  }
});
