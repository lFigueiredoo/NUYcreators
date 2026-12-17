import { Query } from 'node-appwrite';
import { listTableRows, updateTableRow } from '../../../lib/appwrite/data/contract';
import type { CoreContext } from './context';
import type { Staged } from './record';

export async function hideRemovedCreatorRanking(ctx: CoreContext, tx: Staged, userId: string) {
  const { tables, databaseId } = ctx;
  const { transactionId } = tx;
  if (!transactionId) throw new Error('ranking_visibility_transaction_missing');
  const tableId = 'ranking_entries';
  const pageSize = 100;
  let cursor: string | undefined;

  while (true) {
    const { rows } = await listTableRows(tables, {
      databaseId,
      tableId,
      transactionId,
      queries: [
        Query.equal('userId', userId),
        Query.orderAsc('$id'),
        Query.limit(pageSize),
        ...(cursor ? [Query.cursorAfter(cursor)] : []),
      ],
    });
    for (const row of rows) {
      if (row.userId !== userId || typeof row.$id !== 'string')
        throw new Error('ranking_visibility_owner_mismatch');
      if (Array.isArray(row.$permissions) && row.$permissions.length === 0) continue;
      await updateTableRow(tables, {
        databaseId,
        tableId,
        rowId: row.$id,
        permissions: [],
        transactionId,
      });
    }
    if (rows.length < pageSize) return;
    const next = rows.at(-1)?.$id;
    if (typeof next !== 'string' || next === cursor)
      throw new Error('ranking_visibility_invalid_cursor');
    cursor = next;
  }
}
