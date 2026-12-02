import { describe, expect, it, vi } from 'vitest';
import { loadRanking } from '../../src/features/workspace/services/ranking';
import { listSession, loaded, type Document } from '../../src/features/workspace/services/read';

vi.mock('../../src/features/workspace/services/read', async (original) => ({
  ...(await original<typeof import('../../src/features/workspace/services/read')>()),
  listSession: vi.fn(),
}));

function campaignRows(entries: Document[], profiles: Document[], outside: Document[] = []) {
  vi.mocked(listSession).mockImplementation(async (_secret, _scope, table, map, options) => {
    const queries = options?.queries ?? [];
    const filteredByViewer = queries.some((query) => JSON.parse(query).attribute === 'userId');
    const rows =
      table === 'campaigns'
        ? [{ $id: 'campanha', name: 'Campanha NUY' }]
        : table === 'public_creator_profiles'
          ? profiles
          : filteredByViewer
            ? outside
            : entries;
    return loaded(rows.map(map));
  });
}

describe('classificação por campanha', () => {
  it('preserva os pontos e a posição de quem deixa o nome privado', async () => {
    campaignRows(
      [
        { $id: 'privada', userId: 'viewer', earnedPoints: 20 },
        { $id: 'visivel', userId: 'publica', earnedPoints: 10 },
      ],
      [{ userId: 'publica', displayName: 'Nome consentido' }],
    );

    const ranking = await loadRanking('sessao', 'viewer');
    expect(ranking.own).toEqual({ position: 1, earnedPoints: 20 });
    expect(ranking.entries).toEqual(
      loaded([
        { position: 1, earnedPoints: 20, displayName: 'Creator NUY', isViewer: true },
        { position: 2, earnedPoints: 10, displayName: 'Nome consentido', isViewer: false },
      ]),
    );
  });

  it('não atribui zero a quem pontuou fora do recorte do ranking', async () => {
    campaignRows(
      Array.from({ length: 100 }, (_, index) => ({
        $id: `linha-${index}`,
        userId: `creator-${index}`,
        earnedPoints: 200 - index,
      })),
      [{ userId: 'viewer', displayName: 'Nome consentido' }],
      [{ $id: 'fora-do-recorte', userId: 'viewer', earnedPoints: 30 }],
    );

    const ranking = await loadRanking('sessao', 'viewer');
    expect(ranking.own).toEqual({ position: null, earnedPoints: 30 });
    expect(ranking.entries.state === 'ok' && ranking.entries.items.length).toBe(100);
  });
});
