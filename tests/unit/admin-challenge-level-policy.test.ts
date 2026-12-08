import { beforeEach, describe, expect, it, vi } from 'vitest';
import { challengeSaveAction } from '../../src/features/admin/services/actions';
import { commandSaveChallenge } from '../../src/features/admin/services/console';

/**
 * Política vigente: todas as creators participam, sem exigência de nível.
 *
 * O formulário não oferece mais o campo, e a ação grava SEMPRE sem nível —
 * inclusive quando o envio traz um (POST montado à mão ou tela antiga aberta).
 * Origem: o desafio de Natal nasceu com "Criadora NUY" (501+ pts) quando a
 * maior pontuação era 50, e todas as entradas voltaram `level_required`.
 *
 * Tudo o que é servidor em volta da ação é dublê: o que se confere aqui é só o
 * rascunho que chega ao comando de gravação.
 */

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ origin: 'https://nuy.test' }),
}));
vi.mock('../../src/lib/env/server', () => ({
  getEnvironment: () => ({ APP_URL: 'https://nuy.test' }),
}));
vi.mock('../../src/lib/security/authorization', () => ({
  requireStaff: vi.fn(async () => ({ user: { $id: 'staff' }, roles: ['admin'] })),
}));
vi.mock('../../src/features/admin/services/console', () => ({
  commandSaveChallenge: vi.fn(),
  commandChallengeStatus: vi.fn(),
  commandArchiveChallenge: vi.fn(),
  commandArchiveCampaign: vi.fn(),
  commandRewardStatus: vi.fn(),
  commandRewardStock: vi.fn(),
  commandSaveCampaign: vi.fn(),
  commandSaveReward: vi.fn(),
}));
vi.mock('../../src/features/admin/services/media', () => ({
  imageForForm: vi.fn(async () => ({ ok: true, fileId: '', uploaded: null, replaced: null })),
  discardUploaded: vi.fn(),
  retireReplaced: vi.fn(),
}));
vi.mock('../../src/features/admin/services/influencers', () => ({
  changeInfluencerRoster: vi.fn(),
  readStoredInfluencers: vi.fn(),
}));
vi.mock('../../src/features/public-landing/influencers', () => ({ influencerByHandle: vi.fn() }));
vi.mock('../../src/features/public-landing/influencer-roster', () => ({
  checkInfluencerChange: vi.fn(),
  normalizeInfluencerHandle: vi.fn(),
}));
vi.mock('../../src/lib/appwrite/data', () => ({ operationsConfigured: () => false }));

function challengeForm(extra: Record<string, string>) {
  const data = new FormData();
  const fields: Record<string, string> = {
    slug: 'reels-casa-pronta',
    name: 'Reels casa pronta',
    description: 'Mostre a casa pronta para o Natal.',
    platform: 'instagram',
    startsAt: '2026-12-03T18:00',
    endsAt: '2026-12-10T17:00',
    points: '100',
    ...extra,
  };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe('salvar desafio no admin', () => {
  beforeEach(() => {
    vi.mocked(commandSaveChallenge).mockReset();
    vi.mocked(commandSaveChallenge).mockResolvedValue({
      ok: true,
      message: 'Desafio publicado. As alterações já valem para as creators.',
      value: { challengeId: 'desafio-nuy', status: 'published', version: 3, created: false },
    });
  });

  it('grava sem nível exigido mesmo quando o envio traz um', async () => {
    const result = await challengeSaveAction(
      { message: '' },
      challengeForm({ intent: 'publish', requiredLevelId: 'criadora' }),
    );

    expect(result).toMatchObject({ success: true });
    expect(commandSaveChallenge).toHaveBeenCalledTimes(1);
    const [input] = vi.mocked(commandSaveChallenge).mock.calls[0];
    expect(input.draft).toMatchObject({ slug: 'reels-casa-pronta', requiredLevelId: '' });
  });
});
