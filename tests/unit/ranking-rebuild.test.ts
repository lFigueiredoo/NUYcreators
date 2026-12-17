import { describe, expect, it } from 'vitest';
import {
  creditPoints,
  moderateSubmission,
  rebuildRanking,
  rowId,
  type CoreContext,
} from '../../src/features/workspace/core';
import { rankEntries } from '../../src/features/workspace/domain/ranking';

type Row = Record<string, unknown> & { $id: string };
type ParsedQuery = { method: string; attribute?: string; values?: unknown[] };

function memoryTables(
  seed: Record<string, Row[]>,
  beforeUpdate?: (tableId: string, row: Row) => void,
) {
  const store = new Map(
    Object.entries(seed).map(([table, rows]) => [
      table,
      new Map(rows.map((row) => [row.$id, { ...row }])),
    ]),
  );
  const table = (id: string) => {
    let found = store.get(id);
    if (!found) {
      found = new Map();
      store.set(id, found);
    }
    return found;
  };
  function write(tableId: string, id: string, row: Row) {
    if (
      tableId === 'ranking_entries' &&
      [...table(tableId)].some(
        ([key, current]) =>
          key !== id &&
          current.userId === row.userId &&
          (current.periodKey === row.periodKey ||
            (row.campaignId && row.campaignId === current.campaignId)),
      )
    )
      throw Object.assign(new Error('ranking compound index conflict'), { code: 409 });
    table(tableId).set(id, row);
    return row;
  }
  const api = {
    getRow: async ({ tableId, rowId: id }: { tableId: string; rowId: string }) => {
      const row = table(tableId).get(id);
      if (!row) throw Object.assign(new Error('not found'), { code: 404 });
      return row;
    },
    listRows: async ({ tableId, queries = [] }: { tableId: string; queries?: string[] }) => {
      const parsed = queries.map((query) => JSON.parse(query) as ParsedQuery);
      const limit = Number(parsed.find((query) => query.method === 'limit')?.values?.[0] ?? 25);
      let rows = [...table(tableId).values()].filter((row) =>
        parsed.every(
          (query) => query.method !== 'equal' || query.values?.includes(row[query.attribute!]),
        ),
      );
      const order = parsed.find((query) => query.method === 'orderAsc');
      if (order?.attribute)
        rows = rows.sort((left, right) =>
          String(left[order.attribute!] ?? '').localeCompare(String(right[order.attribute!] ?? '')),
        );
      const cursor = String(
        parsed.find((query) => query.method === 'cursorAfter')?.values?.[0] ?? '',
      );
      const start = cursor ? rows.findIndex((row) => row.$id === cursor) + 1 : 0;
      return { total: rows.length, rows: rows.slice(start, start + limit) };
    },
    createRow: async ({
      tableId,
      rowId: id,
      data,
    }: {
      tableId: string;
      rowId: string;
      data: Row;
    }) => {
      const row = { ...data, $id: id };
      return write(tableId, id, row);
    },
    updateRow: async ({
      tableId,
      rowId: id,
      data,
    }: {
      tableId: string;
      rowId: string;
      data: Row;
    }) => {
      const existing = table(tableId).get(id) ?? { $id: id };
      beforeUpdate?.(tableId, existing);
      const row = { ...existing, ...data } as Row;
      return write(tableId, id, row);
    },
    incrementRowColumn: async ({
      tableId,
      rowId: id,
      column,
      value,
    }: {
      tableId: string;
      rowId: string;
      column: string;
      value: number;
    }) => {
      const current = table(tableId).get(id);
      if (!current) throw Object.assign(new Error('not found'), { code: 404 });
      return write(tableId, id, { ...current, [column]: Number(current[column]) + value });
    },
    deleteRow: async ({ tableId, rowId: id }: { tableId: string; rowId: string }) => {
      table(tableId).delete(id);
    },
    createTransaction: async () => ({ $id: 'ranking-rebuild-transaction' }),
    updateTransaction: async () => ({ $id: 'ranking-rebuild-transaction' }),
    deleteTransaction: async () => ({}),
  };
  return {
    api: api as never,
    row: (tableId: string, id: string) => table(tableId).get(id),
  };
}

function context(tables: unknown): CoreContext {
  return {
    tables: tables as CoreContext['tables'],
    databaseId: 'nuy-creators',
    actor: { userId: 'staff', roles: ['admin'] },
    now: new Date('2026-11-04T12:00:00.000Z'),
    correlationId: 'unit-ranking-rebuild',
  };
}

describe('posição após aprovação de conteúdo', () => {
  const campaignId = 'campaign-health';
  const creator = 'creator-a';
  const other = 'creator-b';
  const entryId = (userId: string) => rowId('rank', campaignId, userId);
  const creditId = rowId('ptx', 'submission.approved:pending-entry');

  function fixture(status: string, removeBeforeStage = false) {
    return memoryTables(
      {
        users: [{ $id: creator, authUserId: creator, status }],
        challenges: [{ $id: 'challenge', campaignId, points: 15 }],
        challenge_submissions: [
          {
            $id: 'pending-entry',
            challengeId: 'challenge',
            userId: creator,
            status: 'pending',
            revision: 1,
          },
        ],
        ranking_entries: [
          {
            $id: entryId(creator),
            userId: creator,
            periodKey: `campaign:${campaignId}`,
            campaignId,
            earnedPoints: 10,
          },
          {
            $id: entryId(other),
            userId: other,
            periodKey: `campaign:${campaignId}`,
            campaignId,
            earnedPoints: 20,
          },
        ],
      },
      (tableId, row) => {
        if (removeBeforeStage && tableId === 'users') row.status = 'removed';
      },
    );
  }

  function positions(tables: ReturnType<typeof fixture>) {
    return rankEntries(
      [creator, other].map((userId) => ({
        id: entryId(userId),
        userId,
        earnedPoints: Number(tables.row('ranking_entries', entryId(userId))?.earnedPoints),
        lastEarnedAt: null,
      })),
    ).map(({ userId, position }) => [userId, position]);
  }

  it('troca a liderança assim que a aprovação grava o crédito da campanha', async () => {
    const db = fixture('active');
    expect(positions(db)).toEqual([
      [other, 1],
      [creator, 2],
    ]);
    expect(
      await moderateSubmission(context(db.api), {
        submissionId: 'pending-entry',
        decision: 'approve',
      }),
    ).toMatchObject({ ok: true, value: { pointsAwarded: 15 } });
    expect(positions(db)).toEqual([
      [creator, 1],
      [other, 2],
    ]);
    expect(db.row('point_transactions', creditId)?.rankingDelta).toBe(15);
  });

  it('soma a aprovação de desafio de campanha também no ranking geral do mês', async () => {
    // Regulamento §4.1 e §5: o ciclo mensal apura TODOS os pontos do mês; o
    // desafio de campanha é ponto extra, não um placar à parte que some do mês.
    const db = fixture('active');
    expect(
      await moderateSubmission(context(db.api), {
        submissionId: 'pending-entry',
        decision: 'approve',
      }),
    ).toMatchObject({ ok: true, value: { pointsAwarded: 15 } });
    expect(db.row('ranking_entries', rowId('rank', '2026-11', creator))).toMatchObject({
      periodKey: '2026-11',
      campaignId: null,
      userId: creator,
      earnedPoints: 15,
    });
    expect(db.row('ranking_entries', entryId(creator))).toMatchObject({
      periodKey: `campaign:${campaignId}`,
      earnedPoints: 25,
    });
  });

  it('não aprova nem pontua conteúdo pendente de uma conta excluída', async () => {
    const db = fixture('removed');
    expect(
      await moderateSubmission(context(db.api), {
        submissionId: 'pending-entry',
        decision: 'approve',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'conflict' } });
    expect(db.row('challenge_submissions', 'pending-entry')?.status).toBe('pending');
    expect(db.row('point_transactions', creditId)).toBeUndefined();
    expect(db.row('ranking_entries', entryId(creator))?.earnedPoints).toBe(10);
  });

  it('respeita remoção confirmada entre a leitura e o início da moderação', async () => {
    const db = fixture('active', true);
    expect(
      await moderateSubmission(context(db.api), {
        submissionId: 'pending-entry',
        decision: 'approve',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'conflict' } });
    expect(db.row('users', creator)?.status).toBe('removed');
    expect(db.row('point_transactions', creditId)).toBeUndefined();
  });

  it('não restaura classificação anterior ao reconstruir o histórico', async () => {
    const db = memoryTables({
      users: [{ $id: creator, authUserId: creator, status: 'removed' }],
      ranking_entries: [
        {
          $id: entryId(creator),
          userId: creator,
          campaignId,
          periodKey: `campaign:${campaignId}`,
          earnedPoints: 45,
        },
      ],
      point_transactions: [
        {
          $id: 'history',
          userId: creator,
          campaignId,
          rankingDelta: 45,
          createdAt: '2026-11-03T12:00:00Z',
        },
      ],
    });
    expect((await rebuildRanking(context(db.api))).ok).toBe(true);
    expect(db.row('ranking_entries', entryId(creator))).toBeUndefined();
    expect(db.row('point_transactions', 'history')?.rankingDelta).toBe(45);
  });
});

describe('rebuild completo do ranking', () => {
  it('pagina além de 2.000 lançamentos, usa o último crédito e remove órfãos', async () => {
    const period = '2026-10';
    const userId = 'creator-a';
    const transactions = Array.from({ length: 2001 }, (_, index) => ({
      $id: `ptx-${String(index).padStart(4, '0')}`,
      userId,
      rankingDelta: 1,
      createdAt: new Date(Date.UTC(2026, 9, 1, 12, 0, index)).toISOString(),
    }));
    const targetId = rowId('rank', period, userId);
    const orphanId = rowId('rank', period, 'creator-sem-ledger');
    const duplicateId = 'legacy-duplicate';
    const db = memoryTables({
      point_transactions: transactions,
      ranking_entries: [
        {
          $id: targetId,
          periodKey: period,
          userId,
          earnedPoints: 999,
          lastEarnedAt: '2026-10-01T00:00:00.000Z',
        },
        {
          $id: orphanId,
          periodKey: period,
          userId: 'creator-sem-ledger',
          earnedPoints: 500,
          lastEarnedAt: '2026-10-01T00:00:00.000Z',
        },
        {
          $id: duplicateId,
          periodKey: period,
          userId,
          earnedPoints: 123,
          lastEarnedAt: '2026-10-01T00:00:00.000Z',
        },
      ],
    });

    const rebuilt = await rebuildRanking(context(db.api), { period });

    expect(rebuilt.ok).toBe(true);
    if (!rebuilt.ok) return;
    expect(rebuilt.value).toMatchObject({ scanned: 2001, truncated: false });
    expect(rebuilt.value.periods).toEqual([{ periodKey: period, entries: 1, earnedPoints: 2001 }]);
    expect(db.row('ranking_entries', targetId)).toMatchObject({
      earnedPoints: 2001,
      lastEarnedAt: transactions.at(-1)?.createdAt,
    });
    expect(db.row('ranking_entries', orphanId)).toBeUndefined();
    expect(db.row('ranking_entries', duplicateId)).toBeUndefined();
  });

  it('o mês soma créditos de campanha e avulsos; a campanha soma só os dela', async () => {
    const userId = 'creator-mes';
    const campaignId = 'campaign-natal';
    const monthId = rowId('rank', '2026-12', userId);
    const campaignEntry = rowId('rank', campaignId, userId);
    const db = memoryTables({
      point_transactions: [
        { $id: 'diaria', userId, rankingDelta: 11, createdAt: '2026-12-11T14:54:44.589Z' },
        {
          $id: 'natal',
          userId,
          campaignId,
          rankingDelta: 70,
          createdAt: '2026-12-11T15:08:49.994Z',
        },
      ],
      // Estado gravado pela regra antiga: o mês sem os pontos da campanha.
      ranking_entries: [
        {
          $id: monthId,
          periodKey: '2026-12',
          userId,
          campaignId: null,
          earnedPoints: 11,
          lastEarnedAt: '2026-12-11T14:54:44.589Z',
        },
        {
          $id: campaignEntry,
          periodKey: `campaign:${campaignId}`,
          userId,
          campaignId,
          earnedPoints: 70,
          lastEarnedAt: '2026-12-11T15:08:49.994Z',
        },
      ],
    });

    expect((await rebuildRanking(context(db.api))).ok).toBe(true);
    expect(db.row('ranking_entries', monthId)).toMatchObject({
      periodKey: '2026-12',
      earnedPoints: 81,
      lastEarnedAt: '2026-12-11T15:08:49.994Z',
    });
    expect(db.row('ranking_entries', campaignEntry)).toMatchObject({
      periodKey: `campaign:${campaignId}`,
      earnedPoints: 70,
    });

    expect(await rebuildRanking(context(db.api), { period: '2026-12' })).toMatchObject({
      ok: true,
      value: { periods: [{ periodKey: '2026-12', entries: 1, earnedPoints: 81 }] },
    });
    expect(db.row('ranking_entries', campaignEntry)?.earnedPoints).toBe(70);
  });

  it('reconcilia um período explícito vazio removendo toda pontuação fantasma', async () => {
    const period = '2026-09';
    const orphanId = rowId('rank', period, 'creator-orfa');
    const db = memoryTables({
      point_transactions: [],
      ranking_entries: [
        {
          $id: orphanId,
          periodKey: period,
          userId: 'creator-orfa',
          earnedPoints: 80,
          lastEarnedAt: '2026-09-10T12:00:00.000Z',
        },
      ],
    });

    const rebuilt = await rebuildRanking(context(db.api), { period });

    expect(rebuilt.ok && rebuilt.value.periods).toEqual([
      { periodKey: period, entries: 0, earnedPoints: 0 },
    ]);
    expect(db.row('ranking_entries', orphanId)).toBeUndefined();
  });

  it('associa créditos antigos à campanha pelo envio aprovado e pelo desafio', async () => {
    const campaignId = 'campaign-legacy';
    const userId = 'creator-legacy';
    const transaction = {
      $id: 'ptx-legacy',
      userId,
      rankingDelta: 25,
      referenceType: 'challenge_submission',
      referenceId: 'submission-legacy',
      createdAt: '2026-10-12T12:00:00.000Z',
    };
    const db = memoryTables({
      point_transactions: [transaction],
      challenge_submissions: [{ $id: 'submission-legacy', challengeId: 'challenge-legacy' }],
      challenges: [{ $id: 'challenge-legacy', campaignId }],
      ranking_entries: [],
    });

    const rebuilt = await rebuildRanking(context(db.api));

    expect(rebuilt.ok).toBe(true);
    expect(db.row('ranking_entries', rowId('rank', campaignId, userId))).toMatchObject({
      campaignId,
      periodKey: `campaign:${campaignId}`,
      userId,
      earnedPoints: 25,
    });
    expect(db.row('point_transactions', transaction.$id)).toMatchObject({ campaignId });
  });

  it('conserva apenas nomes que já foram publicados com conta aprovada e consentimento', async () => {
    const people = [
      ['approved', 'active', true],
      ['no-consent', 'active', false],
      ['pending', 'pending_review', true],
      ['rejected', 'rejected', true],
      ['never-published', 'active', true],
    ] as const;
    const db = memoryTables({
      users: people.map(([id, status]) => ({ $id: id, authUserId: id, status })),
      profiles: people.map(([id, , consent]) => ({
        $id: id,
        userId: id,
        name: `Nome privado ${id}`,
        publicProfile: consent,
        onboardingCompletedAt: '2026-10-01T12:00:00.000Z',
      })),
      public_creator_profiles: people.slice(0, 4).map(([id]) => ({
        $id: id,
        userId: id,
        displayName: `Nome público ${id}`,
      })),
    });

    expect((await rebuildRanking(context(db.api))).ok).toBe(true);
    expect(db.row('public_creator_profiles', 'approved')?.displayName).toBe(
      'Nome público approved',
    );
    for (const userId of ['no-consent', 'pending', 'rejected'])
      expect(db.row('public_creator_profiles', userId)?.displayName).toBe('');
    expect(db.row('public_creator_profiles', 'never-published')).toBeUndefined();
  });

  it('permite várias campanhas e crédito mensal no mesmo mês, inclusive com chave legada', async () => {
    const userId = 'creator-shared-month';
    const period = '2026-11';
    const first = rowId('rank', 'campaign-a', userId);
    const db = memoryTables({
      point_accounts: [{ $id: userId, userId, availableBalance: 30, qualifyingPoints: 30 }],
      ranking_entries: [
        {
          $id: first,
          periodKey: period,
          userId,
          campaignId: 'campaign-a',
          earnedPoints: 30,
        },
      ],
    });
    const ctx = context(db.api);
    for (const [transaction, campaignId] of [
      ['monthly', null],
      ['second-campaign', 'campaign-b'],
      ['first-campaign', 'campaign-a'],
    ] as const) {
      expect(
        await creditPoints(
          ctx,
          { transactionId: 'unit-test' },
          {
            userId,
            amount: 10,
            type: 'earn',
            referenceId: transaction,
            referenceType: 'challenge_submission',
            description: 'Envio aceito',
            idempotencyKey: transaction,
            campaignId,
            qualifies: true,
          },
          { periodKey: period, campaignId, delta: 10 },
        ),
      ).toBe(true);
    }

    expect(db.row('ranking_entries', first)).toMatchObject({
      periodKey: 'campaign:campaign-a',
      earnedPoints: 40,
    });
    expect(db.row('ranking_entries', rowId('rank', 'campaign-b', userId))).toMatchObject({
      periodKey: 'campaign:campaign-b',
      earnedPoints: 10,
    });
    // O mês soma os três créditos: o avulso e os das duas campanhas.
    expect(db.row('ranking_entries', rowId('rank', period, userId))).toMatchObject({
      periodKey: period,
      earnedPoints: 30,
    });
    expect(db.row('point_accounts', userId)?.availableBalance).toBe(60);
  });

  it('reconstrói só o mês solicitado sem zerar campanha que atravessou meses', async () => {
    const userId = 'creator-shared-month';
    const period = '2026-10';
    const campaignId = 'campaign-cross-month';
    const campaignEntry = rowId('rank', campaignId, userId);
    const db = memoryTables({
      ranking_entries: [
        {
          $id: campaignEntry,
          userId,
          campaignId,
          periodKey: period,
          earnedPoints: 30,
        },
      ],
      point_transactions: [
        { $id: 'monthly', userId, createdAt: '2026-10-12T12:00:00.000Z', rankingDelta: 5 },
        {
          $id: 'campaign-oct',
          userId,
          campaignId,
          createdAt: '2026-10-12T12:00:00.000Z',
          rankingDelta: 10,
        },
        {
          $id: 'campaign-nov',
          userId,
          campaignId,
          createdAt: '2026-11-04T12:00:00.000Z',
          rankingDelta: 20,
        },
      ],
    });

    const ctx = context(db.api);
    // Outubro = 5 avulsos + 10 da campanha naquele mês; o crédito de novembro fica fora.
    expect(await rebuildRanking(ctx, { period })).toMatchObject({
      ok: true,
      value: { periods: [{ periodKey: period, entries: 1, earnedPoints: 15 }] },
    });
    expect(db.row('ranking_entries', campaignEntry)).toMatchObject({
      periodKey: `campaign:${campaignId}`,
      earnedPoints: 30,
    });
    expect(db.row('ranking_entries', rowId('rank', period, userId))?.earnedPoints).toBe(15);
    expect((await rebuildRanking(ctx)).ok).toBe(true);
    expect((await rebuildRanking(ctx)).ok).toBe(true);
    expect(db.row('ranking_entries', campaignEntry)?.earnedPoints).toBe(30);
  });
});
