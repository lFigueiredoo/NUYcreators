import { describe, expect, it, vi } from 'vitest';
import { loadRanking } from '../../src/features/workspace/services/ranking';
import { listSession, loaded, type Document } from '../../src/features/workspace/services/read';
import { listTableRows, operationsConfigured } from '../../src/lib/appwrite/data';

vi.mock('../../src/features/workspace/services/read', async (original) => ({
  ...(await original<typeof import('../../src/features/workspace/services/read')>()),
  listSession: vi.fn(),
}));

vi.mock('../../src/lib/appwrite/data', () => ({
  operationsConfigured: vi.fn(() => false),
  databaseId: () => 'nuy-creators',
  opsTables: vi.fn(),
  listTableRows: vi.fn(),
}));

function campaignRows(entries: Document[], profiles: Document[], outside: Document[] = []) {
  vi.mocked(listSession).mockImplementation(async (_secret, _scope, table, map, options) => {
    const queries = options?.queries ?? [];
    const filteredByViewer = queries.some((query) => JSON.parse(query).attribute === 'userId');
    const rows =
      table === 'campaigns'
        ? [{ $id: 'campanha', name: 'Campanha NUY' }]
        : table === 'challenges'
          ? []
          : table === 'public_creator_profiles'
            ? profiles
            : filteredByViewer
              ? outside
              : entries;
    return loaded(rows.map(map));
  });
}

type Parsed = { method: string; attribute?: string; values?: unknown[] };

/** Tabelas lidas pela sessão, com o filtro `equal` aplicado como o Appwrite faria. */
function sessionTables(data: {
  campaigns: Document[];
  challenges: Document[];
  entries: Document[];
  profiles: Document[];
}) {
  vi.mocked(listSession).mockImplementation(async (_secret, _scope, table, map, options) => {
    const queries = (options?.queries ?? []).map((query) => JSON.parse(query) as Parsed);
    const source =
      table === 'campaigns'
        ? data.campaigns
        : table === 'challenges'
          ? data.challenges
          : table === 'ranking_entries'
            ? data.entries
            : table === 'public_creator_profiles'
              ? data.profiles
              : [];
    const rows = source.filter((row) =>
      queries.every(
        (query) => query.method !== 'equal' || (query.values ?? []).includes(row[query.attribute!]),
      ),
    );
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

  it('oculta creator excluído até se uma projeção atrasada ainda estiver visível', async () => {
    campaignRows(
      [
        { $id: 'a', userId: 'removed', earnedPoints: 200 },
        { $id: 'b', userId: 'viewer', earnedPoints: 10 },
      ],
      [
        { userId: 'removed', displayName: 'Nome antigo' },
        { userId: 'viewer', displayName: 'Nome ativo' },
      ],
    );
    vi.mocked(operationsConfigured).mockReturnValueOnce(true);
    vi.mocked(listTableRows).mockResolvedValueOnce({
      rows: [{ $id: 'removed', status: 'removed' } as never],
      total: 1,
    });

    const ranking = await loadRanking('sessao', 'viewer');
    expect(ranking.entries).toEqual(
      loaded([{ position: 1, earnedPoints: 10, displayName: 'Nome ativo', isViewer: true }]),
    );
  });
});

describe('ranking geral do mês e ranking do desafio', () => {
  // Recorte do que estava em produção em 2026-12-11: a campanha publicada mais
  // recente é uma duplicata sem desafio, com o MESMO nome da que tem o desafio.
  const now = new Date('2026-12-11T15:30:00.000Z');
  const natal = {
    $id: 'natal',
    name: 'Casa Pronta pro Natal com NUY',
    status: 'published',
    startsAt: '2026-12-03T21:00:00.000Z',
    endsAt: '2026-12-10T20:00:00.000Z',
  };
  const campaigns = [{ ...natal, $id: 'vazia', startsAt: '2026-12-04T12:00:00.000Z' }, natal];
  const challenges = [
    {
      $id: 'desafio',
      name: 'Casa Pronta pro Natal com NUY ✨',
      campaignId: 'natal',
      status: 'published',
    },
    { $id: 'rascunho', name: 'Rascunho', campaignId: 'vazia', status: 'draft' },
  ];
  const entries = [
    {
      $id: 'mes-viewer',
      periodKey: '2026-12',
      campaignId: null,
      userId: 'viewer',
      earnedPoints: 81,
    },
    { $id: 'mes-outra', periodKey: '2026-12', campaignId: null, userId: 'outra', earnedPoints: 70 },
    {
      $id: 'mes-anterior',
      periodKey: '2026-11',
      campaignId: null,
      userId: 'outra',
      earnedPoints: 500,
    },
    {
      $id: 'natal-viewer',
      periodKey: 'campaign:natal',
      campaignId: 'natal',
      userId: 'viewer',
      earnedPoints: 70,
    },
    {
      $id: 'natal-outra',
      periodKey: 'campaign:natal',
      campaignId: 'natal',
      userId: 'outra',
      earnedPoints: 70,
    },
  ];
  const profiles = [{ userId: 'outra', displayName: 'Nome consentido' }];

  it('abre no ranking geral do mês, com tudo o que foi aprovado no mês', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    const ranking = await loadRanking('sessao', 'viewer', null, now);
    expect(ranking).toMatchObject({ scope: 'month', periodKey: '2026-12', campaignId: null });
    expect(ranking.entries).toEqual(
      loaded([
        { position: 1, earnedPoints: 81, displayName: 'Creator NUY', isViewer: true },
        { position: 2, earnedPoints: 70, displayName: 'Nome consentido', isViewer: false },
      ]),
    );
    expect(ranking.own).toEqual({ position: 1, earnedPoints: 81 });
  });

  it('oferece o ranking só das campanhas que têm desafio visível', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    const ranking = await loadRanking('sessao', 'viewer', null, now);
    expect(ranking.campaigns).toEqual([
      {
        id: 'natal',
        name: natal.name,
        startsAt: natal.startsAt,
        endsAt: natal.endsAt,
        challenges: ['Casa Pronta pro Natal com NUY ✨'],
      },
    ]);
  });

  it('mostra o ranking do desafio pela campanha escolhida', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    const ranking = await loadRanking('sessao', 'viewer', 'natal', now);
    expect(ranking).toMatchObject({
      scope: 'campaign',
      campaignId: 'natal',
      campaignName: natal.name,
      challenges: ['Casa Pronta pro Natal com NUY ✨'],
    });
    expect(ranking.entries).toEqual(
      loaded([
        { position: 1, earnedPoints: 70, displayName: 'Nome consentido', isViewer: false },
        { position: 1, earnedPoints: 70, displayName: 'Creator NUY', isViewer: true },
      ]),
    );
  });

  it('campanha sem desafio ou desconhecida volta ao ranking do mês', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    for (const selected of ['vazia', 'inexistente'])
      expect(await loadRanking('sessao', 'viewer', selected, now)).toMatchObject({
        scope: 'month',
        campaignId: null,
      });
  });

  it('não soma no mês uma linha de campanha gravada com a chave do mês', async () => {
    sessionTables({
      campaigns,
      challenges,
      profiles,
      entries: [
        ...entries,
        {
          $id: 'legado',
          periodKey: '2026-12',
          campaignId: 'natal',
          userId: 'terceira',
          earnedPoints: 999,
        },
      ],
    });

    const ranking = await loadRanking('sessao', 'viewer', null, now);
    expect(
      ranking.entries.state === 'ok' && ranking.entries.items.map((e) => e.earnedPoints),
    ).toEqual([81, 70]);
  });
});
