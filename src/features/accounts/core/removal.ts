import { Query } from 'node-appwrite';
import {
  getTableRow,
  isAbsent,
  listTableRows,
  updateTableRow,
} from '../../../lib/appwrite/data/contract';
import { done, failure, requiresStaff, type CoreContext } from '../../workspace/core/context';
import { hideRemovedCreatorRanking } from '../../workspace/core/ranking-visibility';
import { recordAudit } from '../../workspace/core/record';
import { inTransaction } from '../../workspace/core/transaction';
import { accountApprovalStatus } from '../domain/approval';
import { lockCreatorAccount } from './account-write';

/** O host verifica a equipe do alvo com uma sessão administrativa antes da remoção. */
export async function removeCreator(ctx: CoreContext, userId: string) {
  const rejected = requiresStaff<{ userId: string }>(ctx, 'review-creators');
  if (rejected) return rejected;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(userId)) return failure('invalid');
  if (userId === ctx.actor.userId) return failure('forbidden');

  return inTransaction(ctx, async (tx) => {
    const { transactionId } = tx;
    if (!transactionId) return failure('unavailable', true);
    const target = { databaseId: ctx.databaseId, rowId: userId, transactionId };
    const lookup = async (tableId: string) =>
      getTableRow(ctx.tables, { ...target, tableId }).catch((error: unknown) => {
        if (isAbsent(error)) return null;
        throw error;
      });
    const account = await lookup('users');
    if (!account) return failure('not_found');
    if (account.authUserId !== userId) return failure('forbidden');
    if (account.status === 'removed') return done({ userId });
    const locked = await lockCreatorAccount(ctx, tx, userId);
    const status = accountApprovalStatus(locked.status);
    if (status === 'removed') return done({ userId });
    if (status === 'unavailable') return failure('conflict');

    const [profile, projections] = await Promise.all([
      lookup('profiles'),
      listTableRows(ctx.tables, {
        databaseId: ctx.databaseId,
        tableId: 'public_creator_profiles',
        queries: [Query.equal('userId', userId), Query.limit(2)],
        transactionId,
      }),
    ]);
    if (profile && profile.userId !== userId) return failure('conflict');
    if (projections.rows.length > 1 || projections.rows.some((row) => row.userId !== userId))
      return failure('conflict');

    await updateTableRow(ctx.tables, {
      ...target,
      tableId: 'users',
      data: { status: 'removed' },
    });
    if (profile)
      await updateTableRow(ctx.tables, {
        ...target,
        tableId: 'profiles',
        data: { publicProfile: false },
      });
    const publicProfile = projections.rows[0];
    if (publicProfile)
      await updateTableRow(ctx.tables, {
        ...target,
        rowId: String(publicProfile.$id),
        tableId: 'public_creator_profiles',
        permissions: [],
        data: { displayName: '' },
      });
    await hideRemovedCreatorRanking(ctx, tx, userId);
    await recordAudit(ctx, tx, {
      action: 'creator.removed',
      entityType: 'users',
      entityId: userId,
      affectedUserId: userId,
      before: { status },
      after: { status: 'removed' },
    });
    return done({ userId });
  });
}
