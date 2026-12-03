import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  origin: 'https://nuy.example',
  configured: true,
  requireStaff: vi.fn(),
  review: vi.fn(),
  remove: vi.fn(),
  memberships: vi.fn(),
  opsTables: vi.fn(),
  revalidate: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ origin: mocks.origin }),
  cookies: async () => ({ get: () => ({ value: 'admin-session' }) }),
}));
vi.mock('node-appwrite', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node-appwrite')>()),
  Teams: class {
    listMemberships = mocks.memberships;
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('../../src/lib/security/authorization', () => ({ requireStaff: mocks.requireStaff }));
vi.mock('../../src/lib/env/server', () => ({
  getEnvironment: () => ({ APP_URL: 'https://nuy.example', APPWRITE_ADMIN_TEAM_ID: 'nuy-admins' }),
}));
vi.mock('../../src/lib/appwrite/server', () => ({
  SESSION_COOKIE: 'nuy-session',
  sessionClient: () => ({}),
}));
vi.mock('../../src/lib/appwrite/data', () => ({
  databaseId: () => 'nuy-creators',
  operationsConfigured: () => mocks.configured,
  opsTables: mocks.opsTables,
}));
vi.mock('../../src/features/accounts/core/approval', () => ({
  reviewCreatorApplication: mocks.review,
  loadCreatorApplications: vi.fn(),
}));
vi.mock('../../src/features/accounts/core/removal', () => ({
  removeCreator: mocks.remove,
}));

import {
  removeCreatorAction,
  reviewCreatorApplicationAction,
} from '../../src/features/accounts/services/actions';

function form(values: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    userId: 'creator.1',
    decision: 'approve',
    expectedStatus: 'pending_review',
    ...values,
  }))
    data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.origin = 'https://nuy.example';
  mocks.configured = true;
  mocks.requireStaff.mockResolvedValue({ user: { $id: 'admin-confirmado' }, roles: ['admin'] });
  mocks.opsTables.mockReturnValue({});
  mocks.review.mockResolvedValue({ ok: true, value: { userId: 'creator.1', status: 'active' } });
  mocks.remove.mockResolvedValue({ ok: true, value: { userId: 'creator.1' } });
  mocks.memberships.mockResolvedValue({ total: 0, memberships: [] });
  mocks.redirect.mockImplementation((url: string) => {
    throw new Error(`redirect:${url}`);
  });
});

describe('action administrativa de exclusão de creator', () => {
  it('exige confirmação explícita mesmo quando a action recebe o POST diretamente', async () => {
    await expect(removeCreatorAction({ message: '' }, form())).resolves.toMatchObject({
      message: expect.stringContaining('Marque a confirmação'),
    });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('bloqueia uma conta da equipe e segura a escrita se a lista não está disponível', async () => {
    const data = form({ confirmRemoval: 'yes' });
    mocks.memberships.mockResolvedValueOnce({ total: 1, memberships: [{ userId: '' }] });
    await expect(removeCreatorAction({ message: '' }, data)).resolves.toMatchObject({
      message: expect.stringContaining('Contas da equipe'),
    });
    mocks.memberships.mockRejectedValueOnce({ code: 503 });
    await expect(removeCreatorAction({ message: '' }, data)).resolves.toMatchObject({
      message: expect.stringContaining('Não foi possível confirmar'),
    });
    expect(mocks.requireStaff).toHaveBeenCalledWith('review-creators');
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('usa a identidade da sessão e redireciona para o histórico após a escrita', async () => {
    await expect(
      removeCreatorAction({ message: '' }, form({ confirmRemoval: 'yes', actorId: 'outro' })),
    ).rejects.toThrow('redirect:/admin/creators/creator.1');
    expect(mocks.remove).toHaveBeenCalledWith(
      expect.objectContaining({ actor: { userId: 'admin-confirmado', roles: ['admin'] } }),
      'creator.1',
    );
    expect(mocks.revalidate).toHaveBeenCalledWith('/app/ranking');
  });
});

describe('action administrativa de aprovação de cadastros', () => {
  it('recusa origem externa antes de acessar credenciais ou gravar', async () => {
    mocks.origin = 'https://externo.example';
    await expect(reviewCreatorApplicationAction({ message: '' }, form())).resolves.toMatchObject({
      message: expect.stringContaining('Requisição não reconhecida'),
    });
    expect(mocks.requireStaff).not.toHaveBeenCalled();
    expect(mocks.opsTables).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it('cobra a capacidade de revisão antes da chave de escrita', async () => {
    mocks.requireStaff.mockRejectedValue(new Error('sem permissão'));
    await expect(reviewCreatorApplicationAction({ message: '' }, form())).rejects.toThrow(
      'sem permissão',
    );
    expect(mocks.requireStaff).toHaveBeenCalledWith('review-creators');
    expect(mocks.opsTables).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it('não mostra sucesso quando a operação está desativada', async () => {
    mocks.configured = false;
    await expect(reviewCreatorApplicationAction({ message: '' }, form())).resolves.toMatchObject({
      message: expect.stringContaining('Nada foi alterado'),
    });
    expect(mocks.review).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('exige motivo da recusa também em POST direto', async () => {
    await expect(
      reviewCreatorApplicationAction({ message: '' }, form({ decision: 'reject' })),
    ).resolves.toMatchObject({ message: expect.stringContaining('motivo da recusa') });
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it('deriva o decisor da sessão e só confirma depois do núcleo aprovar', async () => {
    await expect(
      reviewCreatorApplicationAction(
        { message: '' },
        form({
          actorId: 'identidade-forjada',
          roles: 'admin',
        }),
      ),
    ).rejects.toThrow('redirect:/admin/aprovacoes?status=pending_review&resultado=approved');
    expect(mocks.review).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { userId: 'admin-confirmado', roles: ['admin'] },
      }),
      {
        userId: 'creator.1',
        decision: 'approve',
        expectedStatus: 'pending_review',
        expectedRevision: null,
        reason: '',
        panelUrl: 'https://nuy.example/app',
      },
    );
    expect(mocks.revalidate).toHaveBeenCalledWith('/admin/aprovacoes');
  });

  it('explica conflito sem afirmar que a decisão foi salva', async () => {
    mocks.review.mockResolvedValue({ ok: false, failure: { code: 'conflict', status: 409 } });
    await expect(reviewCreatorApplicationAction({ message: '' }, form())).resolves.toMatchObject({
      message: expect.stringContaining('cadastro mudou'),
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('encaminha a versão reenviada ao núcleo para validar se o cartão ainda está atual', async () => {
    const revision = '12345678-1234-4234-8234-123456789abc';
    await expect(
      reviewCreatorApplicationAction({ message: '' }, form({ expectedRevision: revision })),
    ).rejects.toThrow('redirect:/admin/aprovacoes?status=pending_review&resultado=approved');
    expect(mocks.review).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ expectedRevision: revision }),
    );
  });

  it('recusa versão malformada sem registrar uma decisão', async () => {
    await expect(
      reviewCreatorApplicationAction(
        { message: '' },
        form({ expectedRevision: 'versão-inválida' }),
      ),
    ).resolves.toMatchObject({ message: expect.stringContaining('decisão válida') });
    expect(mocks.review).not.toHaveBeenCalled();
  });
});
