import 'server-only';
import { randomUUID } from 'node:crypto';
import { databaseId, getTableRow, opsTables } from '@/lib/appwrite/data';
import { done, failure, type CoreContext } from '@/features/workspace/core/context';
import { inTransaction } from '@/features/workspace/core/transaction';
import { INFLUENCERS_SETTING_KEY } from '@/features/public-landing/influencers';
import {
  applyInfluencerChange,
  influencerFromEntry,
  parseInfluencerRoster,
  type InfluencerChange,
} from '@/features/public-landing/influencer-roster';
import { readInfluencerEntries } from '@/features/public-landing/services/influencers';

export { readInfluencerEntries as readStoredInfluencers };

export async function loadInfluencersForAdmin() {
  return (await readInfluencerEntries()).map(influencerFromEntry);
}

export async function changeInfluencerRoster(
  actor: CoreContext['actor'],
  change: InfluencerChange,
) {
  const tables = opsTables();
  const database = databaseId();
  const ctx = { tables, databaseId: database, actor, now: new Date(), correlationId: randomUUID() };
  return inTransaction(ctx, async ({ transactionId }) => {
    const params = {
      databaseId: database,
      tableId: 'platform_settings',
      rowId: INFLUENCERS_SETTING_KEY,
      transactionId,
    };
    const current = await getTableRow(tables, params).catch((error: unknown) => {
      if ((error as { code?: number }).code === 404) return null;
      throw error;
    });
    const result = applyInfluencerChange(parseInfluencerRoster(current?.valueJson), change);
    if (!result.ok) return failure(result.code);

    const data = {
      key: INFLUENCERS_SETTING_KEY,
      valueJson: JSON.stringify({ entries: result.entries }),
      public: true,
    };
    if (current) await tables.updateRow({ ...params, data });
    else await tables.createRow({ ...params, data });
    return done(null);
  });
}
