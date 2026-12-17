import { getTableRow, updateTableRow } from '../../../lib/appwrite/data/contract';
import type { CoreContext } from '../../workspace/core/context';
import type { Staged } from '../../workspace/core/record';

/** O chamador já conferiu o authUserId da conta existente. */
export async function lockCreatorAccount(ctx: CoreContext, tx: Staged, userId: string) {
  const { transactionId } = tx;
  if (!transactionId) throw new Error('creator_account_transaction_missing');
  const target = {
    databaseId: ctx.databaseId,
    tableId: 'users',
    rowId: userId,
    transactionId,
  };
  // Escreve a identidade estável. Um status lido antes do estágio pode já ter mudado.
  await updateTableRow(ctx.tables, { ...target, data: { authUserId: userId } });
  return getTableRow(ctx.tables, target);
}
