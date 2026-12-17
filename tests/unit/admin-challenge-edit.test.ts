import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogChoices } from '../../src/features/admin/components/admin-forms';
import {
  ChallengeDetailScreen,
  NewChallengeScreen,
} from '../../src/features/admin/components/challenges-screen';
import { commandSaveChallenge, type AdminOutcome } from '../../src/features/admin/services/console';
import type { CatalogChallengeDetail } from '../../src/features/workspace/core';
import { runFunction } from '../../src/features/workspace/services/commands';

vi.mock('../../src/features/workspace/services/commands', () => ({
  functionsOnline: () => true,
  runFunction: vi.fn(),
}));
vi.mock('../../src/features/workspace/services/actions', () => ({
  adjustPointsAction: vi.fn(),
}));
vi.mock('../../src/features/admin/services/actions', () => ({
  challengeSaveAction: vi.fn(),
  challengeStatusAction: vi.fn(),
  challengeArchiveAction: vi.fn(),
}));

const choices: AdminOutcome<CatalogChoices> = {
  ok: true,
  value: { levels: [], campaigns: [], products: [] },
};
const challenge: CatalogChallengeDetail = {
  challengeId: 'desafio-nuy',
  slug: 'desafio-nuy',
  name: 'Desafio NUY',
  description: 'Crie um vídeo para a campanha.',
  platform: 'instagram',
  status: 'published',
  startsAt: '2026-12-01T12:00:00.000Z',
  endsAt: '2026-12-20T12:00:00.000Z',
  points: 50,
  participantCount: 0,
  participantLimit: null,
  version: 2,
  campaignId: '',
  campaignName: '',
  updatedAt: '2026-12-01T12:00:00.000Z',
  hashtags: '',
  mentions: '',
  imageFileId: '',
  requiredLevelId: '',
  productId: '',
  requirements: [],
  history: [],
};

function renderEdit(status: string) {
  return renderToStaticMarkup(
    createElement(ChallengeDetailScreen, {
      challenge: { ok: true, value: { item: { ...challenge, status } } },
      choices,
      timeZone: 'America/Fortaleza',
      mediaEnabled: false,
    }),
  );
}

function editForm(html: string) {
  return html.match(/<form[^>]*>[\s\S]*?<\/form>/)?.[0] ?? '';
}

const updateButton =
  /<button(?=[^>]*\bname="intent")(?=[^>]*\bvalue="update")[^>]*>Atualizar desafio<\/button>/;

describe('edição de desafios no admin', () => {
  it.each(['published', 'active'])('atualiza sem publicar de novo no estado %s', (status) => {
    const html = renderEdit(status);
    expect(editForm(html)).toMatch(updateButton);
    expect(html).not.toContain('Salvar sem publicar');
    expect(html).not.toContain('Salvar e publicar');
    expect(html).not.toContain('Publicar desafio');
    expect(html).toContain('Encerrar ');
  });

  it('edita um encerrado e mantém a publicação como ação separada', () => {
    const html = renderEdit('closed');
    expect(editForm(html)).toMatch(updateButton);
    expect(editForm(html)).not.toMatch(/value="publish"/);
    expect(html).toContain('Publicar desafio');
  });

  it('oferece guardar como rascunho ou publicar ao criar e ao editar um rascunho', () => {
    const create = renderToStaticMarkup(
      createElement(NewChallengeScreen, { choices, mediaEnabled: false }),
    );
    for (const html of [create, renderEdit('draft')]) {
      const form = editForm(html);
      expect(form).toMatch(/<button[^>]+value="draft"[^>]*>Salvar sem publicar<\/button>/);
      expect(form).toMatch(/<button[^>]+value="publish"[^>]*>Publicar desafio<\/button>/);
      expect(form).not.toContain('Atualizar desafio');
    }
  });

  it('não oferece nível exigido — nem ao editar desafio que ainda tem um gravado', () => {
    // Política vigente: todas participam. O select com "Criadora NUY" (501+ pts)
    // já travou o desafio de Natal inteiro quando ninguém tinha a pontuação.
    const withLevels: AdminOutcome<CatalogChoices> = {
      ok: true,
      value: {
        levels: [{ levelId: 'criadora', name: 'Criadora NUY' }],
        campaigns: [],
        products: [],
      },
    };
    const create = renderToStaticMarkup(
      createElement(NewChallengeScreen, { choices: withLevels, mediaEnabled: false }),
    );
    const edit = renderToStaticMarkup(
      createElement(ChallengeDetailScreen, {
        challenge: { ok: true, value: { item: { ...challenge, requiredLevelId: 'criadora' } } },
        choices: withLevels,
        timeZone: 'America/Fortaleza',
        mediaEnabled: false,
      }),
    );
    for (const html of [create, edit]) {
      expect(editForm(html)).toMatch(/name="slug"/);
      expect(html).not.toContain('requiredLevelId');
      expect(html).not.toContain('Nível exigido');
      expect(html).not.toContain('Criadora NUY');
    }
  });

  it.each([
    ['published', 'Desafio atualizado. A publicação foi mantida.'],
    ['active', 'Desafio atualizado. A publicação foi mantida.'],
    ['closed', 'Desafio atualizado.'],
    ['draft', 'Alterações salvas como rascunho.'],
  ])('confirma o estado real %s depois de salvar', async (status, message) => {
    vi.mocked(runFunction).mockResolvedValueOnce({
      ok: true,
      value: { challengeId: 'desafio-nuy', status, version: 3, created: false },
    });

    expect(await commandSaveChallenge({}, false)).toMatchObject({ ok: true, message });
  });
});
