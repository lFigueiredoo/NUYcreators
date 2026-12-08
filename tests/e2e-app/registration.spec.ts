import { expect, test } from '@playwright/test';
import { startStack, type StackHandle } from '../support/stack.mjs';

let stack: StackHandle;

test.beforeAll(async () => {
  stack = await startStack({ registrationTest: true, verificationFailures: 1 });
});

test.afterAll(async () => {
  await stack?.close();
});

test('preserva o cadastro, permite a correção após uma recusa e só libera o painel com aprovação', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = 'cadastro-local@nuy.test';
  const name = 'Creator Cadastro Local';
  const rejectionReason = 'Atualize a cidade e o link do seu perfil.';
  const correctedInstagram = 'https://www.instagram.com/cadastro-nuy-corrigido/';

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

  await page.getByRole('link', { name: 'Continuar para o perfil' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  const timestamp = await page.evaluate(() => performance.timeOrigin);
  await expect(page.getByText('Verifique seu e-mail antes de salvar o perfil.')).toBeVisible();
  await page.getByLabel('Telefone', { exact: true }).fill('(83) 99999-0000');
  await page.getByLabel('Cidade', { exact: true }).fill('Pedras de Fogo');
  await page.getByLabel('UF', { exact: true }).selectOption('PB');
  await page.getByLabel('Data de nascimento').fill('2000-01-01');
  await page.getByLabel('Seu universo').selectOption('beleza');
  await page.getByLabel('Instagram').fill('https://www.instagram.com/cadastro-nuy/');
  await page.getByRole('checkbox').check();
  const save = page.getByRole('button', { name: 'Salvar meu perfil' });
  await expect(save).toBeDisabled();

  const confirmation = await page.context().newPage();
  try {
    await confirmation.goto(verification!);
    await expect(confirmation).toHaveURL(/\/verificar-email$/);
    expect(stack.stub.verificationLink(email)).toBeTruthy();
    await confirmation.getByRole('button', { name: 'Confirmar meu e-mail', exact: true }).click();
    await expect(confirmation).toHaveURL(/\/onboarding\?verification=verified$/);
    expect(stack.stub.verificationLink(email)).toBeNull();
  } finally {
    await confirmation.close();
  }

  await page.bringToFront();
  await expect(page.getByText('E-mail confirmado.', { exact: false })).toBeVisible({
    timeout: 20_000,
  });
  await expect(save).toBeEnabled();
  await expect(page).toHaveURL(/\/onboarding$/);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timestamp);
  await expect(page.getByLabel('Telefone', { exact: true })).toHaveValue('(83) 99999-0000');
  await expect(page.getByLabel('Cidade', { exact: true })).toHaveValue('Pedras de Fogo');
  await expect(page.getByLabel('UF', { exact: true })).toHaveValue('PB');
  await expect(page.getByLabel('Data de nascimento')).toHaveValue('2000-01-01');
  await expect(page.getByLabel('Seu universo')).toHaveValue('beleza');
  await expect(page.getByLabel('Instagram')).toHaveValue('https://www.instagram.com/cadastro-nuy/');
  await expect(page.getByRole('checkbox')).toBeChecked();
  await save.click();
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
  await page.goto(`${stack.origin}/app`);
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
  const pending = page.getByRole('heading', { name: 'Seu cadastro está em análise.', exact: true });
  await expect(pending).toBeVisible();

  const adminContext = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const admin = await adminContext.newPage();
    await admin.goto(`${stack.origin}/login`);
    await admin.getByLabel('E-mail', { exact: true }).fill('academy-admin@nuy.test');
    await admin.getByLabel('Senha', { exact: true }).fill('senha-de-teste-academy');
    await admin.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(admin).toHaveURL(/\/admin$/);
    await admin.goto(`${stack.origin}/admin/aprovacoes`);
    const application = admin.getByRole('article', { name: `Cadastro de ${name}`, exact: true });
    await application.getByRole('radio', { name: 'Recusar cadastro', exact: true }).check();
    await application.getByLabel('Motivo da recusa', { exact: true }).fill(rejectionReason);
    await application.getByRole('button', { name: 'Confirmar recusa', exact: true }).click();
    await expect(admin.getByText('Cadastro recusado.', { exact: false })).toBeVisible();
    await expect(application).toHaveCount(0);

    await page.bringToFront();
    await expect(
      page.getByRole('heading', { name: 'Cadastro não aprovado.', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(rejectionReason, { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Corrigir cadastro', exact: true }).click();
    await expect(page).toHaveURL(/\/onboarding\?corrigir=1$/);
    await expect(page.getByText(rejectionReason, { exact: true })).toBeVisible();
    await expect(page.getByLabel('Nome', { exact: true })).toHaveValue(name);
    await expect(page.getByLabel('Telefone', { exact: true })).toHaveValue('(83) 99999-0000');
    await expect(page.getByLabel('Cidade', { exact: true })).toHaveValue('Pedras de Fogo');
    await expect(page.getByLabel('UF', { exact: true })).toHaveValue('PB');
    await expect(page.getByLabel('Data de nascimento')).toHaveValue('2000-01-01');
    await expect(page.getByLabel('Seu universo')).toHaveValue('beleza');
    await expect(page.getByLabel('Instagram')).toHaveValue(
      'https://www.instagram.com/cadastro-nuy/',
    );

    await page.getByLabel('Cidade', { exact: true }).fill('João Pessoa');
    await page.getByLabel('Instagram').fill(correctedInstagram);
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Reenviar para análise', exact: true }).click();
    await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
    await expect(pending).toBeVisible();
    await expect(page.getByText(rejectionReason, { exact: true })).toHaveCount(0);
    expect(stack.stub.dataset.users.filter((user) => user.email === email)).toHaveLength(1);

    await page.goto(`${stack.origin}/app/perfil`);
    await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
    await expect(pending).toBeVisible();

    await admin.goto(`${stack.origin}/admin/aprovacoes?status=pending_review`);
    await expect(application.getByText(/^Reenviado em /)).toBeVisible();
    await expect(application.getByText('Aguardando análise', { exact: true })).toBeVisible();
    await expect(application.getByText('João Pessoa / PB', { exact: true })).toBeVisible();
    await expect(application.getByRole('link', { name: 'Abrir perfil' })).toHaveAttribute(
      'href',
      correctedInstagram,
    );
    await application.getByRole('radio', { name: 'Aprovar conta' }).check();
    await application.getByRole('button', { name: 'Confirmar aprovação' }).click();
    await expect(admin.getByText('Conta aprovada.', { exact: false })).toBeVisible();
    const userId = stack.stub.dataset.users.find((user) => user.email === email)?.id;
    expect(userId).toBeTruthy();
    expect(stack.stub.dataset.tables.outbox_events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'creator.application_approved',
          eventKey: `creator.application_approved:${userId}`,
          payloadJson: JSON.stringify({ userId, panelUrl: `${stack.origin}/app` }),
          status: 'pending',
        }),
      ]),
    );
  } finally {
    await adminContext.close();
  }

  await page.bringToFront();
  await expect(page).toHaveURL(/\/app$/, { timeout: 25_000 });
  await expect(page.getByRole('heading', { name: 'Olá, Creator.', exact: true })).toBeVisible();
});
