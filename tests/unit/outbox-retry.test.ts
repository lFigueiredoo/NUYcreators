import { describe, expect, it, vi } from 'vitest';
import { approvalKey, approvalRowId } from '../../src/features/accounts/domain/approval';
import type { CoreContext } from '../../src/features/workspace/core';
import { OUTBOX_MAX_ATTEMPTS, processOutbox } from '../../src/features/workspace/core/outbox';

type Row = Record<string, unknown> & { $id: string };
type ParsedQuery = { method: string; attribute?: string; values?: unknown[] };

function event(overrides: Partial<Row> = {}): Row {
  return {
    $id: 'outbox-event',
    eventKey: 'submission.approved:submission-1',
    type: 'submission.approved',
    aggregateId: 'submission-1',
    payloadJson: JSON.stringify({ userId: 'creator-1', points: 50 }),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: '2026-11-04T11:59:00.000Z',
    ...overrides,
  };
}

function memoryTables(rows: Row[], failDelivery = false, users: Row[] = [], settings: Row[] = []) {
  const store = new Map<string, Map<string, Row>>([
    ['outbox_events', new Map(rows.map((row) => [row.$id, { ...row }]))],
    ['notifications', new Map()],
    ['users', new Map(users.map((user) => [user.$id, user]))],
    ['platform_settings', new Map(settings.map((row) => [row.$id, row]))],
  ]);
  const table = (id: string) => store.get(id) ?? new Map<string, Row>();
  const api = {
    listRows: async ({ tableId, queries = [] }: { tableId: string; queries?: string[] }) => {
      const parsed = queries.map((query) => JSON.parse(query) as ParsedQuery);
      const limit = Number(parsed.find((query) => query.method === 'limit')?.values?.[0] ?? 25);
      let selected = [...table(tableId).values()].filter((row) =>
        parsed.every((query) => {
          if (!query.attribute) return true;
          const value = row[query.attribute];
          if (query.method === 'equal') return (query.values ?? []).includes(value);
          if (query.method === 'lessThanEqual') return String(value) <= String(query.values?.[0]);
          return true;
        }),
      );
      const order = parsed.find((query) => query.method === 'orderAsc');
      if (order?.attribute)
        selected = selected.sort((left, right) =>
          String(left[order.attribute!] ?? '').localeCompare(String(right[order.attribute!] ?? '')),
        );
      return { total: selected.length, rows: selected.slice(0, limit) };
    },
    getRow: async ({ tableId, rowId: id }: { tableId: string; rowId: string }) => {
      const found = table(tableId).get(id);
      if (!found) throw Object.assign(new Error('not found'), { code: 404 });
      return found;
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
      if (tableId === 'notifications' && failDelivery) throw new Error('delivery failed');
      const row = { ...data, $id: id };
      table(tableId).set(id, row);
      return row;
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
      const row = { ...(table(tableId).get(id) ?? { $id: id }), ...data } as Row;
      table(tableId).set(id, row);
      return row;
    },
  };
  return {
    api: api as never,
    row: (tableId: string, id: string) => table(tableId).get(id),
    count: (tableId: string) => table(tableId).size,
  };
}

const NOW = new Date('2026-11-04T12:00:00.000Z');
function context(tables: unknown): CoreContext {
  return {
    tables: tables as CoreContext['tables'],
    databaseId: 'nuy-creators',
    actor: { userId: 'machine', roles: ['admin'] },
    now: NOW,
    correlationId: 'unit-outbox-retry',
  };
}

describe('retry e dead-letter do outbox', () => {
  it('não processa evento antes de nextAttemptAt', async () => {
    const future = event({ nextAttemptAt: '2026-11-04T12:01:00.000Z' });
    const db = memoryTables([future]);

    const result = await processOutbox(context(db.api));

    expect(result.ok && result.value).toEqual({
      processed: 0,
      failed: 0,
      skipped: 0,
      deadLettered: 0,
    });
    expect(db.row('outbox_events', future.$id)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('agenda nova tentativa enquanto ainda há orçamento', async () => {
    const pending = event({ attempts: 1 });
    const db = memoryTables([pending], true);

    const result = await processOutbox(context(db.api));

    expect(result.ok && result.value).toMatchObject({ failed: 1, deadLettered: 0 });
    expect(db.row('outbox_events', pending.$id)).toMatchObject({
      status: 'pending',
      attempts: 2,
      nextAttemptAt: '2026-11-04T12:02:00.000Z',
    });
  });

  it('move a falha terminal para dead-letter e não a seleciona novamente', async () => {
    const pending = event({ attempts: OUTBOX_MAX_ATTEMPTS - 1 });
    const db = memoryTables([pending], true);

    const first = await processOutbox(context(db.api));

    expect(first.ok && first.value).toMatchObject({ failed: 1, deadLettered: 1 });
    expect(db.row('outbox_events', pending.$id)).toMatchObject({
      status: 'dead_letter',
      attempts: OUTBOX_MAX_ATTEMPTS,
    });
    const second = await processOutbox(context(db.api));
    expect(second.ok && second.value).toEqual({
      processed: 0,
      failed: 0,
      skipped: 0,
      deadLettered: 0,
    });
    expect(db.count('notifications')).toBe(0);
  });

  it('conta como falha um evento antigo que já chegou ao teto', async () => {
    const exhausted = event({ attempts: OUTBOX_MAX_ATTEMPTS });
    const db = memoryTables([exhausted]);

    const result = await processOutbox(context(db.api));

    expect(result.ok && result.value).toMatchObject({ failed: 1, deadLettered: 1 });
    expect(db.row('outbox_events', exhausted.$id)).toMatchObject({
      status: 'dead_letter',
      attempts: OUTBOX_MAX_ATTEMPTS,
    });
  });

  it('entrega a aprovação pela fila de e-mail e tenta novamente sem transportador', async () => {
    const approval = {
      eventKey: 'creator.application_approved:creator-1',
      userId: 'creator-1',
      panelUrl: 'https://nuy.example/app',
    };
    const pending = event({
      eventKey: approval.eventKey,
      type: 'creator.application_approved',
      aggregateId: approval.userId,
      payloadJson: JSON.stringify({ userId: approval.userId, panelUrl: approval.panelUrl }),
    });
    const db = memoryTables([pending], false, [
      { $id: approval.userId, authUserId: approval.userId, status: 'active' },
    ]);

    const initial = await processOutbox(context(db.api));
    expect(initial.ok && initial.value).toMatchObject({ failed: 1, skipped: 0 });
    expect(db.row('outbox_events', pending.$id)).toMatchObject({ attempts: 1, status: 'pending' });

    const sendApprovalEmail = vi.fn(async () => {});
    const ctx = { ...context(db.api), now: new Date('2026-11-04T12:02:00.000Z') };
    const result = await processOutbox(ctx, { sendApprovalEmail });
    expect(sendApprovalEmail).toHaveBeenCalledExactlyOnceWith(approval);
    expect(result.ok && result.value).toMatchObject({ processed: 1, failed: 0 });
    expect(db.row('outbox_events', pending.$id)).toMatchObject({ status: 'processed' });
    expect(db.count('notifications')).toBe(0);
  });
});

describe('e-mail de recusa no outbox', () => {
  const userId = 'creator-1';
  const staleReason = 'Motivo informado em um evento desatualizado.';
  const reason = 'Precisamos verificar o perfil público.';
  const account = { $id: userId, authUserId: userId, status: 'rejected' };
  const pending = event({
    eventKey: `creator.application_rejected:${userId}`,
    type: 'creator.application_rejected',
    aggregateId: userId,
    payloadJson: JSON.stringify({ userId, reason: staleReason }),
  });
  const metadata = {
    userId,
    name: 'Criadora',
    email: 'sem-entrega@example.test',
    requestedAt: NOW.toISOString(),
    status: 'rejected',
    reason,
  };
  const record = {
    $id: approvalRowId(userId),
    key: approvalKey(userId),
    public: false,
    valueJson: JSON.stringify(metadata),
  };
  const firstRevision = '05a9696b-3996-4543-9623-41a7345d851a';
  const currentRevision = 'd3530148-2855-4463-ad8a-2d942513daec';
  const revisedRecord = {
    ...record,
    valueJson: JSON.stringify({ ...metadata, revision: currentRevision }),
  };

  function revisedEvent(revision: string) {
    return event({
      ...pending,
      $id: revision,
      eventKey: `creator.application_rejected:${userId}:${revision}`,
      payloadJson: JSON.stringify({ userId, revision }),
    });
  }

  it('usa o motivo privado atual e reagenda falhas de envio sem copiar o motivo', async () => {
    const db = memoryTables([pending], false, [account], [record]);
    const sendRejectionEmail = vi
      .fn(async () => {})
      .mockRejectedValueOnce(new Error('indisponível'));

    const first = await processOutbox(context(db.api), { sendRejectionEmail });
    expect(first.ok && first.value).toMatchObject({ failed: 1, skipped: 0 });
    expect(db.row('outbox_events', pending.$id)).toMatchObject({
      status: 'pending',
      payloadJson: pending.payloadJson,
      attempts: 1,
    });

    const later = { ...context(db.api), now: new Date('2026-11-04T12:02:00.000Z') };
    const second = await processOutbox(later, { sendRejectionEmail });
    expect(second.ok && second.value).toMatchObject({ processed: 1, failed: 0 });
    expect(sendRejectionEmail.mock.calls).toEqual([
      [{ eventKey: pending.eventKey, userId, reason }],
      [{ eventKey: pending.eventKey, userId, reason }],
    ]);
    expect(db.row('outbox_events', pending.$id)).toMatchObject({ status: 'processed' });
    expect(db.count('notifications')).toBe(0);
  });

  it.each([
    {
      title: 'a conta foi aprovada depois da recusa',
      users: [{ ...account, status: 'active' }],
      settings: [record],
    },
    {
      title: 'a conta reenviou a solicitação e aguarda uma decisão',
      users: [{ ...account, status: 'pending_review' }],
      settings: [revisedRecord],
    },
    { title: 'a conta já foi removida', users: [], settings: [record] },
    { title: 'os metadados já foram removidos', users: [account], settings: [] },
  ])('ignora o evento se $title', async ({ users, settings }) => {
    const db = memoryTables([pending], false, users, settings);
    const sendRejectionEmail = vi.fn(async () => {});

    const result = await processOutbox(context(db.api), { sendRejectionEmail });
    expect(result.ok && result.value).toMatchObject({ processed: 0, skipped: 1, failed: 0 });
    expect(sendRejectionEmail).not.toHaveBeenCalled();
  });

  it('envia somente a recusa da revisão atual quando há avisos antigos na fila', async () => {
    const earlier = revisedEvent(firstRevision);
    const latest = revisedEvent(currentRevision);
    const db = memoryTables([pending, earlier, latest], false, [account], [revisedRecord]);
    const sendRejectionEmail = vi.fn(async () => {});

    const result = await processOutbox(context(db.api), { sendRejectionEmail });
    expect(result.ok && result.value).toMatchObject({ processed: 1, skipped: 2, failed: 0 });
    expect(sendRejectionEmail).toHaveBeenCalledExactlyOnceWith({
      eventKey: latest.eventKey,
      userId,
      reason,
    });
    for (const notice of [pending, earlier, latest]) {
      expect(db.row('outbox_events', notice.$id)).toMatchObject({
        status: 'processed',
        attempts: 0,
      });
    }
  });

  it('rejeita uma revisão inválida ou que difere da chave do evento', async () => {
    const invalid = revisedEvent('revisao-invalida');
    const mismatched = {
      ...pending,
      payloadJson: JSON.stringify({ userId, revision: currentRevision }),
    };
    const db = memoryTables([invalid, mismatched], false, [account], [revisedRecord]);
    const sendRejectionEmail = vi.fn(async () => {});

    const result = await processOutbox(context(db.api), { sendRejectionEmail });
    expect(result.ok && result.value).toMatchObject({ processed: 0, skipped: 0, failed: 2 });
    expect(sendRejectionEmail).not.toHaveBeenCalled();
  });

  it.each([
    { ...record, public: true },
    { ...record, valueJson: JSON.stringify({ ...metadata, userId: 'outra-criadora' }) },
    { ...record, valueJson: JSON.stringify({ ...metadata, reason: '  ' }) },
  ])(
    'nunca envia o motivo de um registro público, de outro perfil ou sem motivo válido',
    async (invalidRecord) => {
      const db = memoryTables([pending], false, [account], [invalidRecord]);
      const sendRejectionEmail = vi.fn(async () => {});

      const result = await processOutbox(context(db.api), { sendRejectionEmail });
      expect(result.ok && result.value).toMatchObject({ processed: 0, skipped: 0, failed: 1 });
      expect(sendRejectionEmail).not.toHaveBeenCalled();
    },
  );
});
