import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  useActionState: vi.fn(),
  useAccountStatusRefresh: vi.fn(),
}));

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useActionState: mocks.useActionState,
}));
vi.mock('../../src/features/auth/components/use-account-status-refresh', () => ({
  useAccountStatusRefresh: mocks.useAccountStatusRefresh,
}));
vi.mock('../../src/features/auth/services/actions', () => ({
  recoveryAction: vi.fn(),
  resendAction: vi.fn(),
  resetAction: vi.fn(),
  verifyAction: vi.fn(),
}));
vi.mock('../../src/features/accounts/services/actions', () => ({
  reviewCreatorApplicationAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { AdminApprovals } from '../../src/features/accounts/components/admin-approvals';
import { ApprovalReviewForm } from '../../src/features/accounts/components/approval-review-form';
import { ApprovalStatusRefresh } from '../../src/features/accounts/components/approval-status-refresh';
import { ResetScreen, VerifyScreen } from '../../src/features/auth/components/auth-recovery-forms';

const error = 'Link inválido ou expirado.';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useActionState.mockReturnValue([{ message: '' }, vi.fn(), false]);
});

describe('feedback de recuperação e verificação', () => {
  it('mostra o erro de recuperação depois de retirar o formulário sem token', () => {
    mocks.useActionState.mockReturnValue([{ message: error }, vi.fn(), false]);
    const html = renderToStaticMarkup(
      createElement(ResetScreen, { configured: true, hasToken: false }),
    );
    expect(html).toContain(error);
    expect(html).toContain('role="alert"');
    expect(html).toContain('href="/recuperar-senha"');
  });

  it('mantém a mensagem de erro de verificação após descartar o token', () => {
    mocks.useActionState.mockReturnValue([{ message: error }, vi.fn(), false]);
    const html = renderToStaticMarkup(
      createElement(VerifyScreen, {
        configured: true,
        hasToken: false,
        session: { userId: 'creator.1', verified: false },
        deliveryFailed: true,
      }),
    );
    expect(html).toContain(error);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Reenviar e-mail de confirmação');
  });

  it('acompanha a verificação em outra aba e exibe o perfil assim que for confirmada', () => {
    const session = { userId: 'creator.1', verified: false };
    const props = { configured: true, hasToken: false, session, deliveryFailed: true };
    renderToStaticMarkup(createElement(VerifyScreen, props));
    expect(mocks.useAccountStatusRefresh).toHaveBeenCalledWith(
      '/api/auth/email-verification',
      session.userId,
      expect.any(Function),
    );
    const isVerified = mocks.useAccountStatusRefresh.mock.calls[0][2];
    expect(isVerified({ verified: false })).toBe(false);
    expect(isVerified({ verified: true })).toBe(true);

    const html = renderToStaticMarkup(
      createElement(VerifyScreen, { ...props, session: { ...session, verified: true } }),
    );
    expect(html).toContain('Continuar para o perfil');
    expect(html).not.toContain('não pôde ser enviado');
    expect(html).not.toContain('Reenviar e-mail de confirmação');
  });
});

describe('estado de aprovação', () => {
  it('acompanha reenvio e aprovação depois de uma recusa sem atualizar no mesmo estado', () => {
    renderToStaticMarkup(
      createElement(ApprovalStatusRefresh, { userId: 'creator.1', currentStatus: 'rejected' }),
    );
    expect(mocks.useAccountStatusRefresh).toHaveBeenCalledWith(
      '/api/auth/creator-approval',
      'creator.1',
      expect.any(Function),
    );
    const changed = mocks.useAccountStatusRefresh.mock.calls[0][2];
    expect(changed({ status: 'rejected' })).toBe(false);
    expect(changed({ status: 'unavailable' })).toBe(false);
    expect(changed({ status: 'pending_review' })).toBe(true);
    expect(changed({ status: 'active' })).toBe(true);
  });

  it('exibe recusa só nos cadastros pendentes', () => {
    const props = { userId: 'creator.1', revision: null, onboarded: true };
    const pending = renderToStaticMarkup(
      createElement(ApprovalReviewForm, { ...props, status: 'pending_review' }),
    );
    const rejected = renderToStaticMarkup(
      createElement(ApprovalReviewForm, { ...props, status: 'rejected' }),
    );
    expect(pending).toContain('Recusar cadastro');
    expect(rejected).toContain('Aprovar conta');
    expect(rejected).not.toContain('Recusar cadastro');
  });

  it('exibe o aviso parcial sem trocar inconsistências por uma fila vazia', () => {
    const html = renderToStaticMarkup(
      createElement(AdminApprovals, {
        status: 'pending_review',
        result: {
          ok: true,
          value: { items: [], nextCursor: null, scanned: 2, unavailableCount: 2 },
        },
      }),
    );
    expect(html).toContain('2 cadastros estão indisponíveis para análise');
    expect(html).not.toContain('Nenhum cadastro aguardando análise');
  });

  it('oferece nova tentativa quando Appwrite impede o carregamento da lista', () => {
    const html = renderToStaticMarkup(
      createElement(AdminApprovals, {
        status: 'pending_review',
        result: { ok: false, message: 'Não foi possível carregar as solicitações.' },
      }),
    );
    expect(html).toContain('Não foi possível carregar as solicitações.');
    expect(html).toContain('Tentar novamente');
  });
});
