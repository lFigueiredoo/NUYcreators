import { MEDIA_ID_PATTERN } from '../workspace/domain/media';
import {
  defaultInfluencers,
  influencerByHandle,
  managedInfluencerPhoto,
  type Influencer,
} from './influencers';

export type InfluencerEntry = { handle: string; fileId: string };
type InfluencerIdentityChange = { currentHandle: string; expectedFileId: string; handle: string };
export type InfluencerChange = InfluencerIdentityChange & { fileId: string };

export function normalizeInfluencerHandle(value: string): string | null {
  const handle = value.trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$/.test(handle) && !handle.includes('..')
    ? handle
    : null;
}

function isEntry(value: unknown): value is InfluencerEntry {
  if (!value || typeof value !== 'object' || !('handle' in value) || !('fileId' in value))
    return false;
  return (
    typeof value.handle === 'string' &&
    normalizeInfluencerHandle(value.handle) === value.handle &&
    typeof value.fileId === 'string' &&
    (MEDIA_ID_PATTERN.test(value.fileId) ||
      (value.fileId === '' && Boolean(influencerByHandle(value.handle))))
  );
}

export function parseInfluencerRoster(value: unknown): InfluencerEntry[] {
  // The old array stored photo overrides only. In the new format the order and
  // roster membership are explicit, including slots still using a default photo.
  const stored: unknown = value == null ? [] : JSON.parse(String(value));
  if (Array.isArray(stored)) {
    return defaultInfluencers.map(({ handle }) => ({
      handle,
      fileId: stored.find((entry) => isEntry(entry) && entry.handle === handle)?.fileId ?? '',
    }));
  }
  if (
    !stored ||
    typeof stored !== 'object' ||
    !('entries' in stored) ||
    !Array.isArray(stored.entries) ||
    !stored.entries.length ||
    !stored.entries.every(isEntry) ||
    new Set(stored.entries.map(({ handle }) => handle)).size !== stored.entries.length
  ) {
    throw new Error('Configuração de influenciadoras inválida.');
  }
  return stored.entries;
}

export function influencerFromEntry({ handle, fileId }: InfluencerEntry): Influencer {
  const fallback = influencerByHandle(handle);
  if (!fileId) {
    if (!fallback) throw new Error('Foto ausente para influenciadora.');
    return fallback;
  }
  return {
    handle,
    width: fallback?.width ?? 345,
    height: fallback?.height ?? 504,
    src: managedInfluencerPhoto(handle, fileId),
    fileId,
  };
}

export function checkInfluencerChange(
  entries: readonly InfluencerEntry[],
  { currentHandle, expectedFileId, handle }: InfluencerIdentityChange,
) {
  const current = entries.find((entry) => entry.handle === currentHandle);
  if (currentHandle && (!current || current.fileId !== expectedFileId)) return 'conflict';
  if (handle !== currentHandle && entries.some((entry) => entry.handle === handle))
    return 'duplicate_content';
  return null;
}

export function applyInfluencerChange(
  entries: readonly InfluencerEntry[],
  change: InfluencerChange,
) {
  const conflict = checkInfluencerChange(entries, change);
  if (conflict) return { ok: false, code: conflict } as const;

  const { currentHandle, handle, fileId } = change;
  const validFile = fileId
    ? MEDIA_ID_PATTERN.test(fileId)
    : currentHandle === handle && Boolean(influencerByHandle(handle));
  if (!validFile || normalizeInfluencerHandle(handle) !== handle)
    return { ok: false, code: 'invalid' } as const;

  const next = { handle, fileId };
  return {
    ok: true,
    entries: currentHandle
      ? entries.map((entry) => (entry.handle === currentHandle ? next : entry))
      : [...entries, next],
  } as const;
}
