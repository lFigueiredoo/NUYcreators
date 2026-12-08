import { createHash, randomUUID } from 'node:crypto';
import { isAbsent, isConflict } from '../../../lib/appwrite/data/contract';
import { ownerReadPermissions } from '../../../lib/security/permissions';
import { CURRENT_LEGAL_CONSENT_VERSION } from '../../legal/versions';
import type { OnboardingInput } from '../../profiles/schemas/onboarding';
import { done, failure, type CoreContext, type CoreResult } from '../../workspace/core/context';
import { recordAudit } from '../../workspace/core/record';
import { inTransaction } from '../../workspace/core/transaction';
import {
  approvalMetadata,
  approvalRowId,
  isApplicationRevision,
  parseApprovalRecord,
} from '../domain/approval';
import { lockCreatorAccount } from './account-write';

export class CreatorOnboardingError extends Error {
  constructor(
    public readonly code:
      | 'account_disabled'
      | 'profile_already_completed'
      | 'application_changed'
      | 'profile_unavailable',
  ) {
    super(code);
  }
}

/**
 * Persistência compartilhada pelos hosts Next e Appwrite. A identidade e as
 * políticas são verificadas pelo host; este módulo nunca recebe status/role
 * do formulário. O marcador de conclusão continua sendo a última escrita.
 */
export async function savePendingCreatorProfile(
  ctx: CoreContext,
  input: OnboardingInput,
): Promise<void> {
  const result = await inTransaction(ctx, async (tx) => {
    if (!tx.transactionId) throw new CreatorOnboardingError('profile_unavailable');
    await persistCreatorProfile(ctx, input, tx.transactionId);
    return done({ saved: true });
  });
  if (!result.ok)
    throw new CreatorOnboardingError(
      result.failure.code === 'conflict' ? 'application_changed' : 'profile_unavailable',
    );
}

function creatorConsent(account: Record<string, unknown>, now: Date) {
  return {
    acceptedTermsVersion: CURRENT_LEGAL_CONSENT_VERSION,
    consentAt:
      account.acceptedTermsVersion === CURRENT_LEGAL_CONSENT_VERSION &&
      typeof account.consentAt === 'string'
        ? account.consentAt
        : now.toISOString(),
  };
}

/** Persiste as correções e devolve à fila a solicitação da própria conta recusada. */
export async function resubmitCreatorApplication(
  ctx: CoreContext,
  input: { profile: OnboardingInput; expectedRevision: string | null; email: string },
): Promise<CoreResult<{ userId: string; status: 'pending_review' }>> {
  const userId = ctx.actor.userId;
  if (!userId) return failure('unauthenticated');
  if (ctx.actor.roles.length) return failure('forbidden');
  const email = input.email.trim();
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(userId) ||
    !email ||
    email.length > 320 ||
    (input.expectedRevision !== null && !isApplicationRevision(input.expectedRevision))
  )
    return failure('invalid');

  const { tables: db, databaseId } = ctx;
  const permissions = ownerReadPermissions(userId);
  const applicationId = approvalRowId(userId);
  return inTransaction(ctx, async (tx) => {
    const { transactionId } = tx;
    if (!transactionId) return failure('unavailable', true);
    const row = (tableId: string, rowId: string) => ({ databaseId, tableId, rowId, transactionId });
    const read = async (tableId: string, rowId: string) => {
      try {
        return await db.getRow(row(tableId, rowId));
      } catch (error) {
        if (isAbsent(error)) return null;
        throw error;
      }
    };
    const account = await read('users', userId);
    if (!account) return failure('not_found');
    if (account.authUserId !== userId) return failure('forbidden');
    if (account.status !== 'rejected') return failure('conflict');
    try {
      const locked = await lockCreatorAccount(ctx, tx, userId);
      if (locked.status !== 'rejected') return failure('conflict');
      const [prior, profile] = await Promise.all([
        read('platform_settings', applicationId),
        read('profiles', userId),
      ]);
      const application = parseApprovalRecord(prior, userId);
      if (application?.status !== 'rejected' || application.revision !== input.expectedRevision)
        return failure('conflict');
      if (profile && profile.userId !== userId) return failure('forbidden');

      const revision = randomUUID();
      await db.updateRow({
        ...row('users', userId),
        data: { status: 'pending_review', ...creatorConsent(locked, ctx.now) },
        permissions,
      });
      await persistCreatorProfileFields(ctx, input.profile, transactionId);
      await db.updateRow({
        ...row('platform_settings', applicationId),
        data: approvalMetadata({
          userId,
          name: input.profile.name,
          email,
          requestedAt: ctx.now.toISOString(),
          revision,
          status: 'pending_review',
          reviewedAt: null,
          reviewedBy: null,
          reason: null,
        }),
        permissions,
      });
      await recordAudit(ctx, tx, {
        action: 'creator.application_resubmitted',
        entityType: 'users',
        entityId: userId,
        affectedUserId: userId,
        before: { status: 'rejected', revision: application.revision },
        after: { status: 'pending_review', revision },
      });
    } catch (error) {
      if (isConflict(error)) return failure('conflict');
      if (error instanceof CreatorOnboardingError && error.code === 'account_disabled')
        return failure('forbidden');
      throw error;
    }
    return done({ userId, status: 'pending_review' as const });
  });
}

async function persistCreatorProfile(
  ctx: CoreContext,
  input: OnboardingInput,
  transactionId: string,
) {
  const { tables: db, databaseId } = ctx;
  const userId = ctx.actor.userId;
  if (!userId) throw new CreatorOnboardingError('account_disabled');
  const permissions = ownerReadPermissions(userId);
  try {
    const existing = await db.getRow({
      databaseId,
      tableId: 'profiles',
      rowId: userId,
      transactionId,
    });
    if (existing.userId !== undefined && existing.userId !== userId)
      throw new CreatorOnboardingError('account_disabled');
    if (typeof existing.onboardingCompletedAt === 'string' && existing.onboardingCompletedAt)
      throw new CreatorOnboardingError('profile_already_completed');
  } catch (error) {
    if ((error as { code?: unknown }).code !== 404) throw error;
  }

  const checkAccount = (record: Record<string, unknown>) => {
    if (
      record.authUserId !== userId ||
      !['active', 'pending_review'].includes(String(record.status))
    )
      throw new CreatorOnboardingError('account_disabled');
  };
  try {
    const account = await db.getRow({ databaseId, tableId: 'users', rowId: userId, transactionId });
    checkAccount(account);
    // O mesmo usuário é tocado pela decisão administrativa. Esta escrita entra
    // no conjunto de conflito sem regravar o status nem reabrir uma recusa.
    await db.updateRow({
      databaseId,
      tableId: 'users',
      rowId: userId,
      data: creatorConsent(account, ctx.now),
      permissions,
      transactionId,
    });
  } catch (error) {
    if ((error as { code?: unknown }).code !== 404) throw error;
    try {
      await db.createRow({
        databaseId,
        tableId: 'users',
        rowId: userId,
        data: {
          authUserId: userId,
          status: 'pending_review',
          acceptedTermsVersion: CURRENT_LEGAL_CONSENT_VERSION,
          consentAt: ctx.now.toISOString(),
        },
        permissions,
        transactionId,
      });
    } catch (conflict) {
      if ((conflict as { code?: unknown }).code !== 409) throw conflict;
      // Uma decisão concorrente nunca é substituída por uma reabertura.
      checkAccount(await db.getRow({ databaseId, tableId: 'users', rowId: userId, transactionId }));
    }
  }

  await persistCreatorProfileFields(ctx, input, transactionId);
}

async function persistCreatorProfileFields(
  ctx: CoreContext,
  input: OnboardingInput,
  transactionId: string,
) {
  const { tables: db, databaseId } = ctx;
  const userId = ctx.actor.userId;
  const permissions = ownerReadPermissions(userId);

  async function upsert(tableId: string, rowId: string, data: Record<string, unknown>) {
    try {
      const existing = await db.getRow({ databaseId, tableId, rowId, transactionId });
      if (existing.userId !== undefined && existing.userId !== userId)
        throw new CreatorOnboardingError('account_disabled');
      await db.updateRow({ databaseId, tableId, rowId, data, permissions, transactionId });
    } catch (error) {
      if ((error as { code?: unknown }).code !== 404) throw error;
      try {
        await db.createRow({ databaseId, tableId, rowId, data, permissions, transactionId });
      } catch (conflict) {
        if ((conflict as { code?: unknown }).code !== 409) throw conflict;
        const existing = await db.getRow({ databaseId, tableId, rowId, transactionId });
        if (existing.userId !== undefined && existing.userId !== userId)
          throw new CreatorOnboardingError('account_disabled');
        await db.updateRow({ databaseId, tableId, rowId, data, permissions, transactionId });
      }
    }
  }

  const { instagram, tiktok, youtube } = input;
  for (const [platform, canonicalUrl] of Object.entries({ instagram, tiktok, youtube })) {
    const rowId = createHash('sha256').update(`${userId}:${platform}`).digest('hex').slice(0, 36);
    if (canonicalUrl) {
      await upsert('social_accounts', rowId, {
        userId,
        platform,
        canonicalUrl,
        verificationStatus: 'unverified',
      });
    } else {
      try {
        await db.deleteRow({ databaseId, tableId: 'social_accounts', rowId, transactionId });
      } catch (error) {
        if ((error as { code?: unknown }).code !== 404) throw error;
      }
    }
  }
  // Não ativa a conta e não cria saldo. Só a decisão administrativa ativa.
  await upsert('profiles', userId, {
    userId,
    name: input.name,
    phone: input.phone,
    city: input.city,
    state: input.state,
    birthDate: input.birthDate,
    niche: input.niche,
    creatorType: input.creatorType,
    publicProfile: false,
    onboardingCompletedAt: ctx.now.toISOString(),
  });
}
