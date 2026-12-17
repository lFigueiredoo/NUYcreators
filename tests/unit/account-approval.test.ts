import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CURRENT_LEGAL_CONSENT_VERSION } from '../../src/features/legal/versions';
import {
  ensureCreatorApplication,
  loadCreatorApplications,
  reviewCreatorApplication,
} from '../../src/features/accounts/core/approval';
import { resubmitCreatorApplication } from '../../src/features/accounts/core/onboarding';
import { removeCreator } from '../../src/features/accounts/core/removal';
import {
  accountApprovalStatus,
  approvalKey,
  approvalRowId,
  isApplicationRevision,
  parseApprovalRecord,
} from '../../src/features/accounts/domain/approval';
import type { OnboardingInput } from '../../src/features/profiles/schemas/onboarding';
import type { CoreContext } from '../../src/features/workspace/core/context';

type Row = Record<string, unknown> & { $id: string };
type Store = Map<string, Map<string, Row>>;
type Params = { tableId: string; rowId: string; transactionId?: string };
function memory(seed: Record<string, Row[]> = {}) {
  let committed: Store = new Map(
    Object.entries(seed).map(([table, rows]) => [
      table,
      new Map(rows.map((row) => [row.$id, structuredClone(row)])),
    ]),
  );
  const transactions = new Map<string, Store>();
  let sequence = 0;
  let rejectNextCommit = false;
  let removeBeforeFirstAccountWrite: string | undefined;
  const store = (id?: string) => (id ? transactions.get(id)! : committed);
  const table = (name: string, id?: string) => {
    const current = store(id);
    if (!current.has(name)) current.set(name, new Map());
    return current.get(name)!;
  };
  const api = {
    createTransaction: async () => {
      const id = `tx-${++sequence}`;
      transactions.set(id, structuredClone(committed));
      return { $id: id };
    },
    updateTransaction: async ({
      transactionId,
      commit,
    }: {
      transactionId: string;
      commit?: boolean;
    }) => {
      if (commit) {
        if (rejectNextCommit) {
          rejectNextCommit = false;
          throw Object.assign(new Error('conflict'), { code: 409 });
        }
        committed = transactions.get(transactionId)!;
      }
      return {};
    },
    deleteTransaction: async ({ transactionId }: { transactionId: string }) => {
      transactions.delete(transactionId);
      return {};
    },
    getRow: async ({ tableId, rowId, transactionId }: Params) => {
      const row = table(tableId, transactionId).get(rowId);
      if (!row) throw Object.assign(new Error('not found'), { code: 404 });
      return row;
    },
    createRow: async (
      params: Params & { data: Record<string, unknown>; permissions?: string[] },
    ) => {
      const target = table(params.tableId, params.transactionId);
      if (target.has(params.rowId)) throw Object.assign(new Error('duplicate'), { code: 409 });
      const row = { ...params.data, $id: params.rowId, $permissions: params.permissions ?? [] };
      target.set(params.rowId, row);
      return row;
    },
    updateRow: async (
      params: Params & { data?: Record<string, unknown>; permissions?: string[] },
    ) => {
      const target = table(params.tableId, params.transactionId);
      if (
        params.transactionId &&
        params.tableId === 'users' &&
        params.rowId === removeBeforeFirstAccountWrite
      ) {
        removeBeforeFirstAccountWrite = undefined;
        const current = table('users').get(params.rowId);
        if (current) {
          const removed = { ...current, status: 'removed' };
          table('users').set(params.rowId, removed);
          // A primeira escrita observa a remoção já confirmada, após a leitura original.
          target.set(params.rowId, removed);
        }
      }
      if (!target.has(params.rowId)) throw Object.assign(new Error('not found'), { code: 404 });
      const row = {
        ...target.get(params.rowId)!,
        ...params.data,
        ...(params.permissions ? { $permissions: params.permissions } : {}),
      };
      target.set(params.rowId, row);
      return row;
    },
    deleteRow: async ({ tableId, rowId, transactionId }: Params) => {
      if (!table(tableId, transactionId).delete(rowId))
        throw Object.assign(new Error('not found'), { code: 404 });
      return {};
    },
    listRows: async ({
      tableId,
      queries = [],
      transactionId,
    }: {
      tableId: string;
      queries?: string[];
      transactionId?: string;
    }) => {
      const parsed = queries.map(
        (query) => JSON.parse(query) as { method: string; attribute?: string; values?: unknown[] },
      );
      let rows = [...table(tableId, transactionId).values()].sort((a, b) =>
        a.$id.localeCompare(b.$id),
      );
      for (const query of parsed) {
        if (query.method === 'equal')
          rows = rows.filter((row) => query.values!.includes(row[query.attribute!]));
        if (query.method === 'cursorAfter')
          rows = rows.filter((row) => row.$id.localeCompare(String(query.values![0])) > 0);
      }
      const limit = parsed.find((query) => query.method === 'limit')?.values?.[0];
      return { total: rows.length, rows: rows.slice(0, typeof limit === 'number' ? limit : 100) };
    },
  };
  return {
    api: api as unknown as CoreContext['tables'],
    row: (name: string, id: string) => table(name).get(id),
    rows: (name: string) => [...table(name).values()],
    failCommit: () => {
      rejectNextCommit = true;
    },
    removeOnFirstAccountWrite: (id: string) => {
      removeBeforeFirstAccountWrite = id;
    },
  };
}

const USER = 'creator-1';
const panelUrl = 'https://nuycreators.example.test/app';
const request = {
  name: 'Ana Creator',
  email: 'ana@example.test',
  authCreatedAt: '2026-11-06T12:00:00.000Z',
  consentVersion: CURRENT_LEGAL_CONSENT_VERSION,
  consentAt: '2026-11-06T12:01:00.000Z',
};
const user = (status = 'pending_review', id = USER): Row => ({
  $id: id,
  authUserId: id,
  status,
  acceptedTermsVersion: CURRENT_LEGAL_CONSENT_VERSION,
  consentAt: request.consentAt,
  $createdAt: request.authCreatedAt,
});
const profile = (id = USER): Row => ({
  $id: id,
  userId: id,
  name: 'Ana Creator',
  city: 'João Pessoa',
  onboardingCompletedAt: '2026-11-06T12:02:00.000Z',
});
const application = (id = USER, status = 'pending_review'): Row => ({
  $id: approvalRowId(id),
  key: approvalKey(id),
  public: false,
  valueJson: JSON.stringify({
    userId: id,
    ...request,
    requestedAt: request.authCreatedAt,
    status,
    reviewedAt: null,
    reviewedBy: null,
    reason: null,
  }),
});
const context = (
  db: ReturnType<typeof memory>,
  roles: CoreContext['actor']['roles'] = [],
  userId = USER,
): CoreContext => ({
  tables: db.api,
  databaseId: 'nuy-creators',
  actor: { userId, roles },
  now: new Date('2026-11-06T13:00:00.000Z'),
  correlationId: 'account-approval-test',
});

const corrections: OnboardingInput = {
  name: 'Ana Criadora',
  city: 'Pedras de Fogo',
  state: 'PB',
  phone: '83000000000',
  birthDate: '2000-01-01',
  niche: 'beleza',
  creatorType: 'ugc',
  instagram: 'https://www.instagram.com/ana-corrigido/',
  tiktok: '',
  youtube: '',
  terms: 'on',
};

describe('exclusão de creators do programa', () => {
  function enrolled() {
    return memory({
      users: [user('active')],
      profiles: [{ ...profile(), publicProfile: true }],
      public_creator_profiles: [
        { $id: USER, userId: USER, displayName: 'Ana Creator', $permissions: ['read("users")'] },
      ],
      ranking_entries: [
        { $id: 'rank1', userId: USER, earnedPoints: 100, $permissions: ['read("users")'] },
      ],
      point_transactions: [{ $id: 'point1', userId: USER, amount: 100 }],
      reward_redemptions: [{ $id: 'reward1', userId: USER, status: 'requested' }],
    });
  }

  it('encerra a participação, oculta projeções e preserva o histórico em uma só operação', async () => {
    const db = enrolled();
    const admin = context(db, ['admin'], 'staff');
    await expect(removeCreator(admin, USER)).resolves.toEqual({
      ok: true,
      value: { userId: USER },
    });
    expect(db.row('users', USER)?.status).toBe('removed');
    expect(db.row('profiles', USER)).toMatchObject({ publicProfile: false, name: 'Ana Creator' });
    expect(db.row('public_creator_profiles', USER)).toMatchObject({
      displayName: '',
      $permissions: [],
    });
    expect(db.row('ranking_entries', 'rank1')).toMatchObject({
      earnedPoints: 100,
      $permissions: [],
    });
    expect(db.row('point_transactions', 'point1')?.amount).toBe(100);
    expect(db.row('reward_redemptions', 'reward1')?.status).toBe('requested');
    expect(db.rows('audit_logs')).toHaveLength(1);
    expect(db.rows('audit_logs')[0]).toMatchObject({ action: 'creator.removed', actorId: 'staff' });
    await expect(removeCreator(admin, USER)).resolves.toMatchObject({ ok: true });
    expect(db.rows('audit_logs')).toHaveLength(1);
  });

  it('impede a remoção pela própria creator, moderadores ou confirmação de uma identidade divergente', async () => {
    const db = enrolled();
    await expect(removeCreator(context(db, ['admin']), USER)).resolves.toMatchObject({
      ok: false,
      failure: { code: 'forbidden' },
    });
    await expect(removeCreator(context(db, ['moderator'], 'staff'), USER)).resolves.toMatchObject({
      ok: false,
      failure: { code: 'forbidden' },
    });
    const forged = memory({ users: [{ ...user('active'), authUserId: 'other' }] });
    await expect(removeCreator(context(forged, ['admin'], 'staff'), USER)).resolves.toMatchObject({
      ok: false,
      failure: { code: 'forbidden' },
    });
    expect(db.row('users', USER)?.status).toBe('active');
    expect(db.rows('audit_logs')).toHaveLength(0);
  });

  it('reverte o acesso e todas as projeções quando o commit falha', async () => {
    const db = enrolled();
    db.failCommit();
    await expect(removeCreator(context(db, ['admin'], 'staff'), USER)).resolves.toMatchObject({
      ok: false,
      failure: { code: 'conflict' },
    });
    expect(db.row('users', USER)?.status).toBe('active');
    expect(db.row('profiles', USER)?.publicProfile).toBe(true);
    expect(db.row('public_creator_profiles', USER)?.displayName).toBe('Ana Creator');
    expect(db.row('ranking_entries', 'rank1')?.$permissions).toEqual(['read("users")']);
    expect(db.rows('audit_logs')).toHaveLength(0);
  });

  it('não reabre cadastro excluído por novo registro ou ação administrativa de aprovação', async () => {
    const db = memory({ users: [user('removed')], profiles: [profile()] });
    await expect(ensureCreatorApplication(context(db), request)).resolves.toEqual({
      ok: true,
      value: { userId: USER, status: 'removed' },
    });
    await expect(
      reviewCreatorApplication(context(db, ['admin'], 'staff'), {
        userId: USER,
        decision: 'approve',
        expectedStatus: 'pending_review',
        panelUrl,
      }),
    ).resolves.toMatchObject({ ok: false, failure: { code: 'conflict' } });
    await expect(
      resubmitCreatorApplication(context(db), {
        profile: corrections,
        expectedRevision: null,
        email: request.email,
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(db.row('users', USER)?.status).toBe('removed');
    expect(db.rows('outbox_events')).toHaveLength(0);
  });

  it('não reativa pela aprovação uma conta excluída entre leitura e primeira escrita', async () => {
    const db = memory({ users: [user()], profiles: [profile()] });
    db.removeOnFirstAccountWrite(USER);
    await expect(
      reviewCreatorApplication(context(db, ['admin'], 'staff'), {
        userId: USER,
        decision: 'approve',
        expectedStatus: 'pending_review',
        panelUrl,
      }),
    ).resolves.toMatchObject({ ok: false, failure: { code: 'conflict' } });
    expect(db.row('users', USER)?.status).toBe('removed');
    expect(db.rows('outbox_events')).toHaveLength(0);
  });

  it('não reabre pelo reenvio uma conta excluída entre leitura e primeira escrita', async () => {
    const db = memory({
      users: [user('rejected')],
      profiles: [profile()],
      platform_settings: [application(USER, 'rejected')],
    });
    db.removeOnFirstAccountWrite(USER);
    await expect(
      resubmitCreatorApplication(context(db), {
        profile: corrections,
        expectedRevision: null,
        email: request.email,
      }),
    ).resolves.toMatchObject({ ok: false, failure: { code: 'conflict' } });
    expect(db.row('users', USER)?.status).toBe('removed');
    expect(db.row('profiles', USER)?.name).toBe('Ana Creator');
  });
});

describe('solicitação de cadastro', () => {
  it('cria pending_review para a identidade da sessão e guarda metadados privados', async () => {
    const db = memory();
    const spoof = { ...request, userId: 'another-user', status: 'active' };
    expect(await ensureCreatorApplication(context(db), spoof)).toEqual({
      ok: true,
      value: { userId: USER, status: 'pending_review' },
    });
    expect(db.row('users', USER)).toMatchObject({
      authUserId: USER,
      status: 'pending_review',
      $permissions: [`read("user:${USER}")`],
    });
    expect(db.row('users', 'another-user')).toBeUndefined();
    const row = db.row('platform_settings', approvalRowId(USER));
    expect(row).toMatchObject({ public: false, $permissions: [`read("user:${USER}")`] });
    expect(parseApprovalRecord(row, USER)).toMatchObject({
      userId: USER,
      status: 'pending_review',
    });
    expect(db.rows('audit_logs')).toHaveLength(1);
  });

  it.each(['active', 'rejected', 'suspended'])(
    'preserva decisão/status existente %s sem reabertura',
    async (status) => {
      const db = memory({ users: [user(status)] });
      const before = db.row('users', USER);
      expect(await ensureCreatorApplication(context(db), request)).toMatchObject({
        ok: true,
        value: { status: accountApprovalStatus(status) },
      });
      expect(db.row('users', USER)).toEqual(before);
      expect(db.rows('platform_settings')).toHaveLength(0);
      expect(db.rows('audit_logs')).toHaveLength(0);
    },
  );

  it('é idempotente e recusa consentimento manipulado ou dono divergente', async () => {
    const db = memory();
    expect(
      await ensureCreatorApplication(context(db), { ...request, consentVersion: 'forged' }),
    ).toMatchObject({ ok: false, failure: { code: 'invalid' } });
    await ensureCreatorApplication(context(db), request);
    await ensureCreatorApplication(context(db), request);
    expect(db.rows('audit_logs')).toHaveLength(1);
    const wrongOwner = memory({ users: [{ ...user(), authUserId: 'another-user' }] });
    expect(await ensureCreatorApplication(context(wrongOwner), request)).toMatchObject({
      ok: false,
      failure: { code: 'forbidden' },
    });
  });
});

describe('decisão administrativa de cadastro', () => {
  it.each([{ roles: [] }, { roles: ['moderator'] }, { roles: ['fulfillment'] }] as {
    roles: CoreContext['actor']['roles'];
  }[])('nega aprovação ou listagem sem capability administrativa %j', async ({ roles }) => {
    const db = memory({ users: [user()], profiles: [profile()] });
    expect(
      await reviewCreatorApplication(context(db, roles), {
        userId: USER,
        panelUrl,
        decision: 'approve',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'forbidden' } });
    expect(
      await loadCreatorApplications(context(db, roles), { status: 'pending_review' }),
    ).toMatchObject({ ok: false, failure: { code: 'forbidden' } });
    expect(db.row('users', USER)?.status).toBe('pending_review');
  });

  it('aprova perfil concluído e registra decisão/ator de forma atômica', async () => {
    const db = memory({
      users: [user()],
      profiles: [profile()],
      platform_settings: [application()],
    });
    const admin = context(db, ['admin'], 'admin-1');
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'approve',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: true, value: { userId: USER, status: 'active' } });
    expect(db.row('users', USER)?.status).toBe('active');
    expect(
      parseApprovalRecord(db.row('platform_settings', approvalRowId(USER)), USER),
    ).toMatchObject({
      status: 'active',
      reviewedBy: 'admin-1',
      reviewedAt: admin.now.toISOString(),
    });
    expect(db.rows('audit_logs')).toMatchObject([
      { action: 'creator.application_approved', actorId: 'admin-1' },
    ]);
    const approvalEmail = {
      type: 'creator.application_approved',
      eventKey: `creator.application_approved:${USER}`,
      aggregateId: USER,
      payloadJson: JSON.stringify({ userId: USER, panelUrl }),
      status: 'pending',
    };
    expect(db.rows('outbox_events')).toMatchObject([approvalEmail]);
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'approve',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'conflict' } });
    expect(db.rows('outbox_events')).toMatchObject([approvalEmail]);
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'reject',
        reason: 'Dados incompletos',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'conflict' } });
  });

  it('recusa com motivo obrigatório e permite corrigir uma recusa pela equipe', async () => {
    const db = memory({ users: [user()], profiles: [profile()] });
    const admin = context(db, ['admin'], 'admin-1');
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'reject',
        reason: ' ',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'invalid' } });
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'reject',
        reason: 'O perfil informado não pôde ser confirmado.',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: true, value: { status: 'rejected' } });
    expect(db.rows('outbox_events')).toMatchObject([
      {
        type: 'creator.application_rejected',
        eventKey: `creator.application_rejected:${USER}`,
        aggregateId: USER,
        payloadJson: JSON.stringify({ userId: USER }),
        status: 'pending',
      },
    ]);
    expect(
      parseApprovalRecord(db.row('platform_settings', approvalRowId(USER)), USER)?.reason,
    ).toBe('O perfil informado não pôde ser confirmado.');
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'approve',
        expectedStatus: 'rejected',
      }),
    ).toMatchObject({ ok: true, value: { status: 'active' } });
    expect(db.rows('audit_logs')).toHaveLength(2);
  });

  it('não aprova perfil incompleto nem publica decisão quando o commit perde conflito', async () => {
    const db = memory({ users: [user()] });
    const admin = context(db, ['admin'], 'admin-1');
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'approve',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'invalid' } });
    db.failCommit();
    expect(
      await reviewCreatorApplication(admin, {
        userId: USER,
        panelUrl,
        decision: 'reject',
        reason: 'Dados incompletos.',
        expectedStatus: 'pending_review',
      }),
    ).toMatchObject({ ok: false, failure: { code: 'conflict' } });
    expect(db.row('users', USER)?.status).toBe('pending_review');
    expect(db.rows('platform_settings')).toHaveLength(0);
    expect(db.rows('audit_logs')).toHaveLength(0);
    expect(db.rows('outbox_events')).toHaveLength(0);
  });
});

describe('reenvio de cadastro recusado', () => {
  const resubmit = {
    profile: corrections,
    expectedRevision: null,
    email: request.email,
  };
  const reject = {
    userId: USER,
    panelUrl,
    decision: 'reject' as const,
    reason: 'Corrija os links sociais.',
    expectedStatus: 'pending_review' as const,
  };

  it('atualiza os dados na mesma conta e impede decisões de versões anteriores', async () => {
    const socialId = createHash('sha256').update(`${USER}:tiktok`).digest('hex').slice(0, 36);
    const db = memory({
      users: [user()],
      profiles: [profile()],
      platform_settings: [application()],
      social_accounts: [
        {
          $id: socialId,
          userId: USER,
          platform: 'tiktok',
          canonicalUrl: 'https://tiktok.com/@ana',
        },
      ],
    });
    const creator = context(db);
    const admin = context(db, ['admin'], 'admin-1');
    expect(await reviewCreatorApplication(admin, reject)).toMatchObject({ ok: true });
    expect(await resubmitCreatorApplication(creator, resubmit)).toMatchObject({
      ok: true,
      value: { status: 'pending_review', userId: USER },
    });
    expect(db.rows('users')).toMatchObject([{ authUserId: USER, status: 'pending_review' }]);
    expect(db.row('users', USER)?.consentAt).toBe(request.consentAt);
    expect(db.rows('profiles')).toMatchObject([
      { userId: USER, name: corrections.name, city: corrections.city, publicProfile: false },
    ]);
    expect(db.rows('social_accounts')).toMatchObject([
      { userId: USER, platform: 'instagram', canonicalUrl: corrections.instagram },
    ]);
    const applicationRow = db.row('platform_settings', approvalRowId(USER));
    const current = parseApprovalRecord(applicationRow, USER);
    const revision = current?.revision;
    expect(isApplicationRevision(revision)).toBe(true);
    if (!revision) throw new Error('Revisão ausente');
    expect(applicationRow?.$permissions).toEqual([`read("user:${USER}")`]);
    expect(current).toMatchObject({
      userId: USER,
      name: corrections.name,
      status: 'pending_review',
      requestedAt: creator.now.toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      reason: null,
    });
    const pending = await loadCreatorApplications(admin, { status: 'pending_review' });
    expect(pending).toMatchObject({
      ok: true,
      value: {
        items: [
          { userId: USER, revision, name: corrections.name, socials: [{ platform: 'instagram' }] },
        ],
      },
    });
    expect(await loadCreatorApplications(admin, { status: 'rejected' })).toMatchObject({
      ok: true,
      value: { items: [] },
    });
    expect(await reviewCreatorApplication(admin, { ...reject, decision: 'approve' })).toMatchObject(
      {
        ok: false,
        failure: { code: 'conflict' },
      },
    );
    expect(
      await reviewCreatorApplication(admin, { ...reject, expectedRevision: revision }),
    ).toMatchObject({
      ok: true,
      value: { status: 'rejected' },
    });
    expect(db.rows('outbox_events')).toMatchObject([
      {
        eventKey: `creator.application_rejected:${USER}`,
        payloadJson: JSON.stringify({ userId: USER }),
      },
      {
        eventKey: `creator.application_rejected:${USER}:${revision}`,
        payloadJson: JSON.stringify({ userId: USER, revision }),
      },
    ]);
    expect(await resubmitCreatorApplication(creator, resubmit)).toMatchObject({
      ok: false,
      failure: { code: 'conflict' },
    });
    expect(db.row('users', USER)?.status).toBe('rejected');
    expect(
      await resubmitCreatorApplication(creator, { ...resubmit, expectedRevision: revision }),
    ).toMatchObject({
      ok: true,
      value: { status: 'pending_review' },
    });
    const latest = parseApprovalRecord(
      db.row('platform_settings', approvalRowId(USER)),
      USER,
    )?.revision;
    expect(latest).not.toBe(revision);
    expect(
      await reviewCreatorApplication(admin, {
        ...reject,
        decision: 'approve',
        expectedRevision: revision,
      }),
    ).toMatchObject({
      ok: false,
      failure: { code: 'conflict' },
    });
    expect(db.row('users', USER)?.status).toBe('pending_review');
    expect(
      await reviewCreatorApplication(admin, {
        ...reject,
        decision: 'approve',
        expectedRevision: latest,
      }),
    ).toMatchObject({
      ok: true,
      value: { status: 'active' },
    });
    expect(db.rows('audit_logs').map((row) => row.action)).toEqual([
      'creator.application_rejected',
      'creator.application_resubmitted',
      'creator.application_rejected',
      'creator.application_resubmitted',
      'creator.application_approved',
    ]);
  });

  it('preserva a recusa e o perfil anterior quando o commit perde o conflito', async () => {
    const db = memory({
      users: [user('rejected')],
      profiles: [profile()],
      platform_settings: [application(USER, 'rejected')],
    });
    db.failCommit();
    expect(await resubmitCreatorApplication(context(db), resubmit)).toMatchObject({
      ok: false,
      failure: { code: 'conflict' },
    });
    expect(db.row('users', USER)?.status).toBe('rejected');
    expect(db.row('profiles', USER)).toEqual(profile());
    expect(db.row('platform_settings', approvalRowId(USER))).toEqual(application(USER, 'rejected'));
    expect(db.rows('social_accounts')).toHaveLength(0);
    expect(db.rows('audit_logs')).toHaveLength(0);
  });

  it('aceita a correção após recusa sem perfil e exige a identidade proprietária', async () => {
    const db = memory({
      users: [user('rejected')],
      platform_settings: [application(USER, 'rejected')],
    });
    expect(await resubmitCreatorApplication(context(db, ['admin']), resubmit)).toMatchObject({
      ok: false,
      failure: { code: 'forbidden' },
    });
    expect(
      await resubmitCreatorApplication(context(db, [], 'another-user'), resubmit),
    ).toMatchObject({
      ok: false,
      failure: { code: 'not_found' },
    });
    expect(db.rows('profiles')).toHaveLength(0);
    expect(await resubmitCreatorApplication(context(db), resubmit)).toMatchObject({ ok: true });
    expect(db.rows('profiles')).toMatchObject([{ userId: USER, name: corrections.name }]);
  });
});

describe('fila administrativa e origem do estado', () => {
  it('usa users.status, inclui dados declarados e ignora contas ativas legadas', async () => {
    const db = memory({
      users: [user(), user('active', 'legacy')],
      profiles: [profile(), profile('legacy')],
      platform_settings: [application(USER, 'active')],
      social_accounts: [
        {
          $id: 'social-1',
          userId: USER,
          platform: 'instagram',
          canonicalUrl: 'https://instagram.com/ana',
          verificationStatus: 'unverified',
        },
        { $id: 'social-2', userId: 'someone-else', platform: 'instagram', canonicalUrl: 'private' },
      ],
    });
    const admin = context(db, ['admin'], 'admin-1');
    const result = await loadCreatorApplications(admin, { status: 'pending_review' });
    expect(result).toMatchObject({
      ok: true,
      value: {
        items: [
          {
            userId: USER,
            status: 'pending_review',
            profile: { name: 'Ana Creator' },
            socials: [{ canonicalUrl: 'https://instagram.com/ana' }],
          },
        ],
        nextCursor: null,
      },
    });
    expect(await loadCreatorApplications(admin, { status: 'active' })).toMatchObject({
      ok: true,
      value: { items: [] },
    });
  });

  it('pagina por cursor sem perder solicitações após a primeira página', async () => {
    const users = Array.from({ length: 73 }, (_, i) =>
      user('pending_review', `creator-${String(i).padStart(3, '0')}`),
    );
    const db = memory({ users });
    const admin = context(db, ['admin'], 'admin-1');
    const first = await loadCreatorApplications(admin, { status: 'pending_review' });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.items).toHaveLength(50);
    expect(first.value.nextCursor).toBe('creator-049');
    const second = await loadCreatorApplications(admin, {
      status: 'pending_review',
      cursor: first.value.nextCursor,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.items).toHaveLength(23);
    expect(second.value.items[0].userId).toBe('creator-050');
    expect(second.value.nextCursor).toBeNull();
  });

  it('mantém os cadastros válidos na fila e bloqueia decisão sobre dados malformados', async () => {
    const brokenUser = 'creator-0';
    const wrongOwner = 'creator-2';
    const brokenRecord = { ...application(brokenUser), valueJson: '{dados inválidos' };
    const mismatchedRecord = { ...application(wrongOwner), valueJson: application().valueJson };
    const db = memory({
      users: [user(), user('pending_review', brokenUser), user('pending_review', wrongOwner)],
      profiles: [profile(), profile(brokenUser), profile(wrongOwner)],
      platform_settings: [application(), brokenRecord, mismatchedRecord],
    });
    const admin = context(db, ['admin'], 'admin-1');

    const result = await loadCreatorApplications(admin, { status: 'pending_review' });
    expect(result).toMatchObject({
      ok: true,
      value: { items: [{ userId: USER }], unavailableCount: 2, scanned: 3, nextCursor: null },
    });
    expect(JSON.stringify(result)).not.toContain('dados inválidos');
    for (const userId of [brokenUser, wrongOwner]) {
      expect(
        await reviewCreatorApplication(admin, {
          userId,
          decision: 'approve',
          expectedStatus: 'pending_review',
          panelUrl,
        }),
      ).toMatchObject({ ok: false, failure: { code: 'conflict' } });
      expect(db.row('users', userId)).toMatchObject({ status: 'pending_review' });
    }
    expect(db.rows('audit_logs')).toHaveLength(0);
    expect(db.rows('outbox_events')).toHaveLength(0);
  });

  it('sinaliza falha de Appwrite como retentável e volta a carregar a fila na tentativa seguinte', async () => {
    const db = memory({ users: [user()], platform_settings: [application()] });
    const admin = context(db, ['admin'], 'admin-1');
    vi.spyOn(db.api, 'listRows').mockRejectedValueOnce(new Error('erro temporário do Appwrite'));

    expect(await loadCreatorApplications(admin, { status: 'pending_review' })).toMatchObject({
      ok: false,
      failure: { code: 'unavailable', retryable: true },
    });
    expect(await loadCreatorApplications(admin, { status: 'pending_review' })).toMatchObject({
      ok: true,
      value: { items: [{ userId: USER }], unavailableCount: 0 },
    });
  });

  it('não lê metadata pública ou de outra identidade como aprovação', () => {
    expect(parseApprovalRecord({ ...application(), public: true }, USER)).toBeNull();
    expect(parseApprovalRecord(application('another-user'), USER)).toBeNull();
    expect(accountApprovalStatus('approved-from-prefs')).toBe('unavailable');
    expect(approvalRowId(USER)).toHaveLength(36);
  });

  it('expõe continuação mesmo quando o teto da varredura ainda não alcançou um pedido', async () => {
    const users = Array.from({ length: 1000 }, (_, i) =>
      user('active', `legacy-${String(i).padStart(4, '0')}`),
    );
    users.push(user('pending_review', 'new-application'));
    const db = memory({ users });
    const admin = context(db, ['admin'], 'admin-1');
    const first = await loadCreatorApplications(admin, { status: 'pending_review' });
    expect(first).toMatchObject({
      ok: true,
      value: { items: [], scanned: 1000, nextCursor: 'legacy-0999' },
    });
    if (!first.ok) return;
    const second = await loadCreatorApplications(admin, {
      status: 'pending_review',
      cursor: first.value.nextCursor,
    });
    expect(second).toMatchObject({
      ok: true,
      value: { items: [{ userId: 'new-application' }], nextCursor: null },
    });
  });
});
