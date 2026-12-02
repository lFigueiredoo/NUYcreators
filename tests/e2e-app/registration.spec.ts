import { expect, test } from '@playwright/test';
import { startStack, type StackHandle } from '../support/stack.mjs';

let stack: StackHandle;

test.beforeAll(async () => {
  stack = await startStack({ registrationTest: true, verificationFailures: 1 });
});

test.afterAll(async () => {
  await stack?.close();
});

test('retoma conta criada quando o e-mail falha e exige perfil e aprovação antes de liberar acesso', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = 'cadastro-local@nuy.test';
  const name = 'Creator Cadastro Local';

  await page.goto(`${stack.origin}/cadastro`);
  await page.getByLabel('Nome', { exact: true }).fill(name);
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('senha-de-teste-registrar');
  const submit = page.getByRole('button', { name: 'Criar minha conta' });
  await submit.click();
  await expect(page).toHaveURL(/\/cadastro$/);
  expect(stack.stub.dataset.users.some((user) => user.email === email)).toBe(false);

  await page.getByRole('checkbox').check();
  await submit.click();
  await expect(page).toHaveURL(/\/verificar-email\?envio=pendente$/);
  await expect(
    page.getByText('Sua conta foi criada, mas o e-mail', { exact: false }),
  ).toBeVisible();
  expect(stack.stub.dataset.users.filter((user) => user.email === email)).toHaveLength(1);
  expect(await page.context().cookies()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'nuy-session', httpOnly: true, secure: true }),
    ]),
  );

  await page.getByRole('button', { name: 'Reenviar e-mail de confirmação' }).click();
  await expect(
    page.getByText('Confira sua caixa de entrada e a pasta de spam.', { exact: true }),
  ).toBeVisible();
  const verification = stack.stub.verificationLink(email);
  expect(verification).toBeTruthy();
  await page.goto(verification!);
  await expect(page).toHaveURL(/\/verificar-email$/);
  expect(stack.stub.verificationLink(email)).toBeTruthy();
  await page.getByRole('button', { name: 'Confirmar meu e-mail', exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding\?verification=verified$/);
  expect(stack.stub.verificationLink(email)).toBeNull();

  await page.getByLabel('Telefone', { exact: true }).fill('(83) 99999-0000');
  await page.getByLabel('Cidade', { exact: true }).fill('Pedras de Fogo');
  await page.getByLabel('UF', { exact: true }).selectOption('PB');
  await page.getByLabel('Data de nascimento').fill('2000-01-01');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Salvar meu perfil' }).click();
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
  await page.goto(`${stack.origin}/app`);
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/);

  const adminContext = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const admin = await adminContext.newPage();
    await admin.goto(`${stack.origin}/login`);
    await admin.getByLabel('E-mail', { exact: true }).fill('academy-admin@nuy.test');
    await admin.getByLabel('Senha', { exact: true }).fill('senha-de-teste-academy');
    await admin.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(admin).toHaveURL(/\/admin$/);
    await admin.goto(`${stack.origin}/admin/aprovacoes`);
    const application = admin.getByRole('article', { name: `Cadastro de ${name}` });
    await application.getByRole('radio', { name: 'Aprovar conta' }).check();
    await application.getByRole('button', { name: 'Confirmar aprovação' }).click();
    await expect(admin.getByText('Conta aprovada.', { exact: false })).toBeVisible();
  } finally {
    await adminContext.close();
  }

  await page.goto(`${stack.origin}/app`);
  await expect(page).toHaveURL(/\/app$/);
});
