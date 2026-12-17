import 'server-only';
import { databaseId, getTableRow, operationsConfigured, opsTables } from '@/lib/appwrite/data';
import { mediaConfigured } from '@/lib/appwrite/media';
import { defaultInfluencers, INFLUENCERS_SETTING_KEY, type Influencer } from '../influencers';
import { influencerFromEntry, parseInfluencerRoster } from '../influencer-roster';

export async function readInfluencerEntries() {
  if (!operationsConfigured()) return parseInfluencerRoster(null);

  const row = await getTableRow(opsTables(), {
    databaseId: databaseId(),
    tableId: 'platform_settings',
    rowId: INFLUENCERS_SETTING_KEY,
  }).catch((error: unknown) => {
    if ((error as { code?: number }).code === 404) return null;
    throw error;
  });
  return parseInfluencerRoster(row?.valueJson);
}

export async function loadPublicInfluencers(): Promise<readonly Influencer[]> {
  try {
    if (!mediaConfigured()) return defaultInfluencers;
    return (await readInfluencerEntries()).map(influencerFromEntry);
  } catch {
    console.warn('[influencers] configuração indisponível; usando imagens padrão.');
    return defaultInfluencers;
  }
}
