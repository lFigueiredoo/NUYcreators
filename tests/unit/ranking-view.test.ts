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
        ended: false,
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

describe('ranking só do desafio em andamento (creator) e de todos (equipe)', () => {
  type View = Awaited<ReturnType<typeof loadRanking>>;
  // 16/12: um desafio vence no dia 22; os demais já terminaram ou estão fechados.
  const now = new Date('2026-12-16T18:00:00.000Z');
  const future = '2026-12-22T20:00:00.000Z';
  const past = '2026-12-11T20:00:00.000Z';
  const campaign = (id: string) => ({
    $id: id,
    name: `Campanha ${id}`,
    status: 'published',
    startsAt: '2026-12-01T00:00:00.000Z',
    endsAt: future,
  });
  const challenge = (
    id: string,
    name: string,
    campaignId: string,
    status: string,
    endsAt: string,
  ) => ({ $id: id, name, campaignId, status, endsAt });
  const campaigns = ['atual', 'prazo', 'fechada', 'mista', 'sem-prazo'].map(campaign);
  const challenges = [
    challenge('c1', 'Atual', 'atual', 'published', future),
    challenge('c2', 'Vencido', 'prazo', 'published', past),
    challenge('c3', 'Fechado', 'fechada', 'closed', future),
    challenge('c4', 'Antigo da mista', 'mista', 'published', past),
    challenge('c5', 'Novo da mista', 'mista', 'published', future),
    challenge('c6', 'Sem prazo', 'sem-prazo', 'published', ''),
  ];
  const entries = [
    {
      $id: 'mes-viewer',
      periodKey: '2026-12',
      campaignId: null,
      userId: 'viewer',
      earnedPoints: 50,
    },
    { $id: 'mes-outra', periodKey: '2026-12', campaignId: null, userId: 'outra', earnedPoints: 40 },
    {
      $id: 'prazo-outra',
      periodKey: 'campaign:prazo',
      campaignId: 'prazo',
      userId: 'outra',
      earnedPoints: 999,
    },
  ];
  const profiles = [{ userId: 'outra', displayName: 'Nome consentido' }];
  const ids = (view: View) => view.campaigns.map((item) => item.id);
  const points = (view: View) =>
    view.entries.state === 'ok' ? view.entries.items.map((row) => row.earnedPoints) : null;
  const filteredByUser = () =>
    vi
      .mocked(listSession)
      .mock.calls.some(([, , , , options]) =>
        (options?.queries ?? []).some((query) => JSON.parse(query).attribute === 'userId'),
      );

  it('a creator só recebe campanhas com desafio em andamento', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    const view = await loadRanking('sessao', 'viewer', null, now);
    expect(view.audience).toBe('creator');
    expect(ids(view)).toEqual(['atual', 'mista', 'sem-prazo']);
    expect(view.campaigns.map((item) => item.ended)).toEqual([false, false, false]);
    // A campanha mista segue na barra e o ranking dela soma os dois desafios.
    expect(view.campaigns.find((item) => item.id === 'mista')?.challenges).toEqual([
      'Antigo da mista',
      'Novo da mista',
    ]);
  });

  it('link antigo para desafio encerrado cai no ranking do mês, sem os pontos dele', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    for (const selected of ['prazo', 'fechada']) {
      const view = await loadRanking('sessao', 'viewer', selected, now);
      expect(view).toMatchObject({ scope: 'month', campaignId: null });
      expect(points(view)).toEqual([50, 40]);
    }
  });

  it('a equipe recebe todas as campanhas, com as encerradas marcadas', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    const view = await loadRanking('sessao', 'equipe', 'prazo', now, 'staff');
    expect(view.campaigns.map((item) => [item.id, item.ended])).toEqual([
      ['atual', false],
      ['prazo', true],
      ['fechada', true],
      ['mista', false],
      ['sem-prazo', false],
    ]);
    expect(view).toMatchObject({ audience: 'staff', scope: 'campaign', campaignId: 'prazo' });
    expect(view.entries).toEqual(
      loaded([{ position: 1, earnedPoints: 999, displayName: 'Nome consentido', isViewer: false }]),
    );
  });

  it('na equipe ninguém é "você": sem posição própria e sem linha destacada', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    const view = await loadRanking('sessao', 'viewer', null, now, 'staff');
    expect(view).toMatchObject({ audience: 'staff', scope: 'month', own: null });
    expect(view.entries).toEqual(
      loaded([
        { position: 1, earnedPoints: 50, displayName: 'Creator NUY', isViewer: false },
        { position: 2, earnedPoints: 40, displayName: 'Nome consentido', isViewer: false },
      ]),
    );
  });

  it('a equipe não consulta os pontos de quem abriu a tela', async () => {
    sessionTables({ campaigns, challenges, entries, profiles });

    vi.mocked(listSession).mockClear();
    await loadRanking('sessao', 'sem-pontos', null, now);
    expect(filteredByUser()).toBe(true);

    vi.mocked(listSession).mockClear();
    await loadRanking('sessao', 'sem-pontos', null, now, 'staff');
    expect(filteredByUser()).toBe(false);
  });

  it('no instante do prazo o desafio ainda está em andamento; um milissegundo depois, não', async () => {
    sessionTables({
      campaigns: [campaign('atual')],
      challenges: [challenge('c1', 'Atual', 'atual', 'published', future)],
      entries,
      profiles,
    });

    expect(ids(await loadRanking('sessao', 'viewer', null, new Date(future)))).toEqual(['atual']);
    const depois = new Date(Date.parse(future) + 1);
    expect(ids(await loadRanking('sessao', 'viewer', null, depois))).toEqual([]);
  });

  it('um desafio em rascunho, que a creator não vê, não mantém a campanha em andamento', async () => {
    sessionTables({
      campaigns: [campaign('velha')],
      challenges: [
        challenge('c7', 'Vencido', 'velha', 'published', past),
        challenge('c8', 'Rascunho no prazo', 'velha', 'draft', future),
      ],
      entries,
      profiles,
    });

    expect(ids(await loadRanking('sessao', 'viewer', null, now))).toEqual([]);
    const staff = await loadRanking('sessao', 'equipe', null, now, 'staff');
    expect(staff.campaigns.map((item) => [item.id, item.ended, item.challenges])).toEqual([
      ['velha', true, ['Vencido']],
    ]);
  });

  it('sem campanha em andamento a barra some e o mês segue inteiro', async () => {
    sessionTables({
      campaigns,
      challenges: challenges.filter((item) => ['c2', 'c3'].includes(item.$id)),
      entries,
      profiles,
    });

    const view = await loadRanking('sessao', 'viewer', null, now);
    expect(view.campaigns).toEqual([]);
    expect(view.scope).toBe('month');
    expect(points(view)).toEqual([50, 40]);
  });
});
