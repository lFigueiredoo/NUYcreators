import type { Row } from '../../../lib/appwrite/data/contract';
import { DAILY_UPLOAD_SOURCE } from '../../regulation/daily-activities';
import { MEDIA_ID_PATTERN } from '../domain/media';

/**
 * A referência de arquivo da submissão não é prova isolada de upload. O
 * histórico da mesma revisão precisa confirmar que o servidor enviou o print.
 */
export function verifiedDailyPrintId(submission: Row, history: readonly Row[]): string | null {
  const { $id, userId, fileId, dailyActivityId, revision } = submission;
  if (
    typeof $id !== 'string' ||
    !$id ||
    typeof userId !== 'string' ||
    !userId ||
    typeof dailyActivityId !== 'string' ||
    !dailyActivityId ||
    typeof fileId !== 'string' ||
    !MEDIA_ID_PATTERN.test(fileId) ||
    typeof revision !== 'number' ||
    !Number.isInteger(revision) ||
    revision < 1
  )
    return null;
  const verified = history.some((entry) => {
    if (
      entry.submissionId !== $id ||
      entry.actorId !== userId ||
      entry.revision !== revision ||
      entry.nextStatus !== 'pending' ||
      typeof entry.payloadSnapshotJson !== 'string'
    )
      return false;
    try {
      const snapshot = JSON.parse(entry.payloadSnapshotJson) as {
        source?: unknown;
        fileId?: unknown;
        dailyActivityId?: unknown;
      } | null;
      return (
        snapshot?.source === DAILY_UPLOAD_SOURCE &&
        snapshot.fileId === fileId &&
        snapshot.dailyActivityId === dailyActivityId
      );
    } catch {
      return false;
    }
  });
  return verified ? fileId : null;
}
