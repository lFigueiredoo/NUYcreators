import { describe, expect, it } from 'vitest';
import { tables as manifest } from '../../infra/appwrite/schema';
import { DAILY_UPLOAD_SOURCE } from '../../src/features/regulation/daily-activities';
import { digest } from '../../src/features/workspace/core/ids';
import { type CoreContext, type PlatformRefusal } from '../../src/features/workspace/core/context';
import { submitDailyContent } from '../../src/features/workspace/core/submit';

type Row = { $id: string } & Record<string, unknown>;
type Query = { method: string; attribute?: string; values: unknown[] };
type Write = { tableId: string; row: Row; before?: Row };
type RowParams = {
  tableId: string;
  rowId: string;
  transactionId: string;
  data: Record<string, unknown>;
};

function fixture(initial: Row[] = []) {
  const results = new Map([
    [
      'daily_activities',
      new Map([
        ['atividade-1', { $id: 'atividade-1', active: true, dailyLimit: 1, points: 15 } as Row],
      ]),
    ],
    ['challenge_submissions', new Map(initial.map((row) => [row.$id, row]))],
  ]);
  const transactions = new Map<string, Write[]>();
  let id = 0;
  const table = (tableId: string) => {
    if (!results.has(tableId)) results.set(tableId, new Map());
    return results.get(tableId)!;
  };
  const create = ({ tableId, rowId, transactionId, data }: RowParams) => {
    const row = { ...data, $id: rowId };
    transactions.get(transactionId)!.push({ tableId, row });
    return row;
  };
  const tables = {
    getRow: async ({ tableId, rowId }: RowParams) => {
      const row = table(tableId).get(rowId);
      if (!row) throw { code: 404 };
      return row;
    },
    listRows: async ({ tableId, queries }: { tableId: string; queries: string[] }) => {
      const parsed = queries.map((query) => JSON.parse(query) as Query);
      const rows = [...table(tableId).values()].filter((row) =>
        parsed.every(({ method, attribute, values }) => {
          if (method === 'equal') return values.includes(row[attribute!]);
          if (method === 'notEqual') return !values.includes(row[attribute!]);
          return true;
        }),
      );
      return {
        total: rows.length,
        rows: rows.slice(0, Number(parsed.find((q) => q.method === 'limit')?.values[0] ?? 25)),
      };
    },
    createRow: async (params: RowParams) => create(params),
    updateRow: async ({ tableId, rowId, transactionId, data }: RowParams) => {
      const before = table(tableId).get(rowId);
      if (!before) throw { code: 404 };
      const row = { ...before, ...data };
      transactions.get(transactionId)!.push({ tableId, row, before });
      return row;
    },
    createTransaction: async () => {
      const $id = String(++id);
      transactions.set($id, []);
      return { $id };
    },
    updateTransaction: async ({
      transactionId,
      commit,
    }: {
      transactionId: string;
      commit?: boolean;
    }) => {
      if (!commit) return;
      const writes = transactions.get(transactionId)!;
      for (const { tableId, row, before } of writes) {
        if (table(tableId).get(row.$id) !== before) throw { code: 409 };
      }
      for (const { tableId, row } of writes) table(tableId).set(row.$id, row);
    },
    deleteTransaction: async ({ transactionId }: { transactionId: string }) =>
      transactions.delete(transactionId),
  };
  const ctx: CoreContext = {
    tables: tables as unknown as CoreContext['tables'],
    databaseId: 'nuy-creators',
    actor: { userId: 'creator-1', roles: [] },
    now: new Date('2026-11-10T02:30:00.000Z'),
    correlationId: 'daily-unit',
  };
  return { ctx, submissions: table('challenge_submissions'), history: table('submission_history') };
}

const input = {
  activityId: 'atividade-1',
  url: 'https://tiktok.com/post1',
  fileId: 'uploaded_print',
};

type Writer = { createRow: (params: RowParams) => Promise<Row> };

describe('envio de atividade diária', () => {
  it('grava em cada tabela o que o manifesto exige — e não manda participantId, que é opcional', async () => {
    const db = fixture();
    const writer = db.ctx.tables as unknown as Writer;
    const create = writer.createRow;
    const written: RowParams[] = [];
    writer.createRow = async (params) => {
      written.push(params);
      return create(params);
    };
    expect(await submitDailyContent(db.ctx, input)).toMatchObject({ ok: true });

    expect(written.map(({ tableId }) => tableId).sort()).toEqual([
      'challenge_submissions',
      'outbox_events',
      'submission_history',
    ]);
    for (const { tableId, data } of written) {
      const columns = manifest.find((table) => table.id === tableId)!.columns;
      const required = columns.filter((column) => column.required).map((column) => column.key);
      expect(Object.keys(data), `${tableId}: coluna obrigatória ausente`).toEqual(
        expect.arrayContaining(required),
      );
      expect(
        Object.keys(data).filter((key) => !columns.some((column) => column.key === key)),
        `${tableId}: chave fora do manifesto`,
      ).toEqual([]);
    }
    // Envio diário não tem participação. Produção ficou com a coluna obrigatória
    // (anterior a 30ced48) e recusou todo envio diário até ser alinhada.
    const submission = written.find(({ tableId }) => tableId === 'challenge_submissions')!;
    expect(submission.data).not.toHaveProperty('participantId');
  });

  it('com participantId obrigatória no banco, recusa como indisponível e entrega o motivo ao host', async () => {
    const db = fixture();
    const refusals: PlatformRefusal[] = [];
    db.ctx.onPlatformRefusal = (refusal) => refusals.push(refusal);
    // Medido em produção (10/12): a gravação estagiada sem a coluna obrigatória
    // é aceita; a estrutura só é cobrada no commit.
    const writer = db.ctx.tables as unknown as Writer & {
      updateTransaction: (params: { transactionId: string; commit?: boolean }) => Promise<unknown>;
    };
    const create = writer.createRow;
    const settle = writer.updateTransaction;
    const invalid = new Set<string>();
    writer.createRow = async (params) => {
      if (params.tableId === 'challenge_submissions' && !('participantId' in params.data))
        invalid.add(params.transactionId);
      return create(params);
    };
    writer.updateTransaction = async (params) => {
      if (params.commit && invalid.has(params.transactionId))
        throw {
          code: 400,
          type: 'document_invalid_structure',
          message: 'Invalid document structure: Missing required attribute "participantId"',
        };
      return settle(params);
    };

    expect(await submitDailyContent(db.ctx, input)).toMatchObject({
      ok: false,
      failure: { code: 'unavailable', retryable: true },
    });
    expect(invalid.size).toBe(1);
    expect(refusals).toEqual([{ stage: 'commit', code: 400, type: 'document_invalid_structure' }]);
    expect(db.submissions.size).toBe(0);
    expect(db.history.size).toBe(0);
  });

  it('aceita só um entre dois envios distintos que disputam a última vaga do dia', async () => {
    const db = fixture();
    const outcomes = await Promise.all([
      submitDailyContent(db.ctx, input),
      submitDailyContent(db.ctx, { ...input, url: 'https://tiktok.com/post2' }),
    ]);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ok: true, value: expect.objectContaining({ fileUsed: true }) }),
        expect.objectContaining({
          ok: false,
          failure: expect.objectContaining({ code: 'conflict' }),
        }),
      ]),
    );
    expect(db.submissions.size).toBe(1);
    expect(db.history.size).toBe(1);
    expect([...db.submissions.values()][0].activityDate).toBe('2026-11-09');

    db.ctx.now = new Date('2026-11-10T03:30:00.000Z');
    expect(
      await submitDailyContent(db.ctx, { ...input, url: 'https://tiktok.com/novo-dia' }),
    ).toMatchObject({ ok: true, value: { created: true } });
    expect(db.submissions.size).toBe(2);
  });

  it('libera nova tentativa após duas rejeições e preserva os registros legados', async () => {
    const base = digest('daily:atividade-1', 'creator-1', input.url);
    const previous = ['legacy-1', 'legacy-2'].map(($id, index) => ({
      $id,
      userId: 'creator-1',
      dailyActivityId: 'atividade-1',
      activityDate: '2026-11-09',
      status: 'rejected',
      contentFingerprint: index === 0 ? base : digest(base, 'retry:1'),
    }));
    const db = fixture(previous);
    const result = await submitDailyContent(db.ctx, input);
    expect(result).toMatchObject({ ok: true, value: { created: true } });
    expect(await submitDailyContent(db.ctx, input)).toMatchObject({
      ok: true,
      value: { created: false, fileUsed: false },
    });
    expect(
      await submitDailyContent(db.ctx, { ...input, url: 'https://tiktok.com/outro' }),
    ).toMatchObject({ ok: false, failure: { code: 'limit_reached' } });
    expect(db.submissions.get('legacy-1')).toEqual(previous[0]);
    expect(db.submissions.get('legacy-2')).toEqual(previous[1]);
  });

  it('permite revisão com o novo print após a virada do dia e rejeita a versão antiga', async () => {
    const db = fixture([
      {
        $id: 'revisao-1',
        userId: 'creator-1',
        dailyActivityId: 'atividade-1',
        activityDate: '2026-11-08',
        status: 'revision_requested',
        revision: 1,
        pointsSnapshot: 15,
        fileId: 'old_print',
      },
    ]);
    const form = { ...input, revision: { submissionId: 'revisao-1', expectedRevision: 1 } };
    expect(
      await submitDailyContent({ ...db.ctx, actor: { userId: 'outra', roles: [] } }, form),
    ).toMatchObject({ ok: false, failure: { code: 'not_found' } });
    expect(await submitDailyContent(db.ctx, form)).toMatchObject({
      ok: true,
      value: { created: false, fileUsed: true, revision: 2, submissionId: 'revisao-1' },
    });
    expect(db.submissions.get('revisao-1')).toMatchObject({
      activityDate: '2026-11-08',
      status: 'pending',
      fileId: 'uploaded_print',
      pointsSnapshot: 15,
    });
    expect(JSON.parse(String([...db.history.values()][0].payloadSnapshotJson))).toMatchObject({
      source: DAILY_UPLOAD_SOURCE,
      fileId: 'uploaded_print',
      dailyActivityId: 'atividade-1',
    });
    expect(await submitDailyContent(db.ctx, form)).toMatchObject({
      ok: false,
      failure: { code: 'conflict' },
    });
    expect(db.submissions.size).toBe(1);
  });
});
