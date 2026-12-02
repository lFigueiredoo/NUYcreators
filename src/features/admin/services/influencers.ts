import 'server-only';
import { randomUUID } from 'node:crypto';
import { databaseId, getTableRow, opsTables } from '@/lib/appwrite/data';
import { done, failure, type CoreContext } from '@/features/workspace/core/context';
import { inTransaction } from '@/features/workspace/core/transaction';
import {
  defaultInfluencers,
  INFLUENCERS_SETTING_KEY,
  managedInfluencerPhoto,
  type Influencer,
} from '@/features/public-landing/influencers';

type StoredInfluencer = { handle: string; fileId: string };

export async function loadInfluencersForAdmin(): Promise<Influencer[]> {
  const stored = await readStoredInfluencers();
  return defaultInfluencers.map((influencer) => {
    const fileId = stored.find((item) => item.handle === influencer.handle)?.fileId;
    return {
      ...influencer,
      fileId,
      src: fileId ? managedInfluencerPhoto(influencer.handle, fileId) : influencer.src,
    };
  });
}

export async function changeInfluencerImage(
  actor: CoreContext['actor'],
  handle: string,
  expectedFileId: string,
  fileId: string,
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
    const entries = parseStored(current?.valueJson);
    const storedFileId = entries.find((item) => item.handle === handle)?.fileId ?? '';
    if (storedFileId !== expectedFileId) return failure('conflict');
    const next = entries.filter((item) => item.handle !== handle);
    if (fileId) next.push({ handle, fileId });
    const data = {
      key: INFLUENCERS_SETTING_KEY,
      valueJson: JSON.stringify(next),
      public: true,
    };
    if (current) await tables.updateRow({ ...params, data });
    else await tables.createRow({ ...params, data });
    return done({ fileId });
  });
}

export async function readStoredInfluencers(): Promise<StoredInfluencer[]> {
  if (!process.env.APPWRITE_OPS_API_KEY) return [];
  const tables = opsTables();
  try {
    const row = await getTableRow(tables, {
      databaseId: databaseId(),
      tableId: 'platform_settings',
      rowId: INFLUENCERS_SETTING_KEY,
    });
    return parseStored(row.valueJson);
  } catch (error) {
    if ((error as { code?: number }).code === 404) return [];
    throw error;
  }
}

function parseStored(value: unknown): StoredInfluencer[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredInfluencer =>
        typeof item === 'object' &&
        item !== null &&
        'handle' in item &&
        'fileId' in item &&
        typeof item.handle === 'string' &&
        typeof item.fileId === 'string' &&
        defaultInfluencers.some((influencer) => influencer.handle === item.handle),
    );
  } catch {
    return [];
  }
}
