import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookie: vi.fn(),
  roles: vi.fn(),
  loadSubmission: vi.fn(),
  readMediaFile: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: mocks.cookie }) }));
vi.mock('@/lib/appwrite/server', () => ({
  SESSION_COOKIE: 'nuy-session',
  currentUser: async () => ({ $id: 'viewer' }),
}));
vi.mock('@/lib/security/authorization', () => ({ sessionRoles: mocks.roles }));
vi.mock('@/features/admin/services/console', () => ({ loadSubmission: mocks.loadSubmission }));
vi.mock('@/lib/appwrite/media', () => ({
  mediaConfigured: () => true,
  readMediaFile: mocks.readMediaFile,
}));

import { GET } from '../../src/app/(protected)/admin/submissoes/[id]/print/route';

const requestPrint = () =>
  GET(new Request('https://nuy.test/admin/submissoes/envio1/print'), {
    params: Promise.resolve({ id: 'envio1' }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.cookie.mockReturnValue({ value: 'test-session' });
  mocks.roles.mockResolvedValue(['moderator']);
});

it('não consulta nem serve prova privada para visitante ou usuário sem moderação', async () => {
  mocks.cookie.mockReturnValueOnce(undefined);
  expect((await requestPrint()).status).toBe(401);
  mocks.roles.mockResolvedValueOnce(['fulfillment']);
  expect((await requestPrint()).status).toBe(403);
  expect(mocks.loadSubmission).not.toHaveBeenCalled();
  expect(mocks.readMediaFile).not.toHaveBeenCalled();
});

it('recusa referência de print sem confirmação da Function', async () => {
  mocks.loadSubmission.mockResolvedValue({
    ok: true,
    value: { item: { submissionId: 'envio1', fileId: 'print1', printAvailable: false } },
  });
  expect((await requestPrint()).status).toBe(404);
  expect(mocks.readMediaFile).not.toHaveBeenCalled();
});

it('serve o print confirmado da submissão com cache proibido', async () => {
  mocks.loadSubmission.mockResolvedValue({
    ok: true,
    value: { item: { submissionId: 'envio1', fileId: 'print1', printAvailable: true } },
  });
  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a).buffer;
  mocks.readMediaFile.mockResolvedValue({ bytes, contentType: 'image/png' });
  const response = await requestPrint();
  expect(mocks.loadSubmission).toHaveBeenCalledWith('envio1');
  expect(mocks.readMediaFile).toHaveBeenCalledWith('print1');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(await response.arrayBuffer()).toEqual(bytes);
});
