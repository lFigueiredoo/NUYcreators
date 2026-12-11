import { describe, expect, it } from 'vitest';
import {
  done,
  type CoreContext,
  type PlatformRefusal,
} from '../../src/features/workspace/core/context';
import { inTransaction } from '../../src/features/workspace/core/transaction';

type Tables = {
  createTransaction: () => Promise<{ $id: string }>;
  updateTransaction: (params: { commit?: boolean; rollback?: boolean }) => Promise<unknown>;
  deleteTransaction: () => Promise<unknown>;
};

function context(overrides: Partial<Tables> = {}) {
  const refusals: PlatformRefusal[] = [];
  const tables: Tables = {
    createTransaction: async () => ({ $id: 'tx-1' }),
    updateTransaction: async () => undefined,
    deleteTransaction: async () => undefined,
    ...overrides,
  };
  const ctx: CoreContext = {
    tables: tables as unknown as CoreContext['tables'],
    databaseId: 'nuy-creators',
    actor: { userId: 'creator-1', roles: [] },
    now: new Date('2026-12-10T18:00:00.000Z'),
    correlationId: 'transaction-unit',
    onPlatformRefusal: (refusal) => refusals.push(refusal),
  };
  return { ctx, refusals };
}

const refusal = (code: number, type: string) => ({ code, type, message: 'detalhe da conta' });

describe('recusa da plataforma dentro de transação', () => {
  it('avisa o host da etapa, do código e do tipo — nunca da mensagem', async () => {
    const opening = context({
      createTransaction: async () => {
        throw refusal(503, 'general_service_unavailable');
      },
    });
    expect(await inTransaction(opening.ctx, async () => done(1))).toMatchObject({
      ok: false,
      failure: { code: 'unavailable', retryable: true },
    });
    expect(opening.refusals).toEqual([
      { stage: 'open', code: 503, type: 'general_service_unavailable' },
    ]);

    const running = context();
    const result = await inTransaction(running.ctx, async () => {
      throw refusal(400, 'document_invalid_structure');
    });
    expect(result).toMatchObject({ ok: false, failure: { code: 'unavailable' } });
    expect(running.refusals).toEqual([
      { stage: 'run', code: 400, type: 'document_invalid_structure' },
    ]);

    const committing = context({
      updateTransaction: async ({ commit }) => {
        if (commit) throw refusal(500, 'general_unknown');
      },
    });
    expect(await inTransaction(committing.ctx, async () => done(1))).toMatchObject({
      ok: false,
      failure: { code: 'unavailable' },
    });
    expect(committing.refusals).toEqual([{ stage: 'commit', code: 500, type: 'general_unknown' }]);
    expect(JSON.stringify([opening, running, committing].map((c) => c.refusals))).not.toContain(
      'detalhe',
    );
  });

  it('conflito no commit continua recusa de negócio, sem aviso', async () => {
    const { ctx, refusals } = context({
      updateTransaction: async ({ commit }) => {
        if (commit) throw refusal(409, 'transaction_conflict');
      },
    });
    expect(await inTransaction(ctx, async () => done(1))).toMatchObject({
      ok: false,
      failure: { code: 'conflict' },
    });
    expect(refusals).toEqual([]);
  });

  it('um aviso que falha não troca o resultado', async () => {
    const { ctx } = context();
    ctx.onPlatformRefusal = () => {
      throw new Error('log fora do ar');
    };
    const result = await inTransaction(ctx, async () => {
      throw refusal(400, 'document_invalid_structure');
    });
    expect(result).toMatchObject({ ok: false, failure: { code: 'unavailable' } });
  });

  it('defeito nosso sobe sem virar indisponibilidade nem aviso', async () => {
    const { ctx, refusals } = context();
    await expect(
      inTransaction(ctx, async () => {
        throw new TypeError('id fora do limite');
      }),
    ).rejects.toThrow('id fora do limite');
    expect(refusals).toEqual([]);
  });
});
