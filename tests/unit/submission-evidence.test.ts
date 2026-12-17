import { expect, it } from 'vitest';
import { DAILY_UPLOAD_SOURCE } from '../../src/features/regulation/daily-activities';
import { verifiedDailyPrintId } from '../../src/features/workspace/core/submission-evidence';

it('abre só a mídia confirmada em histórico do mesmo envio, autora e revisão', () => {
  const submission = {
    $id: 'submission1',
    userId: 'creator1',
    fileId: 'print1',
    dailyActivityId: 'daily1',
    revision: 2,
  };
  const snapshot = { source: DAILY_UPLOAD_SOURCE, fileId: 'print1', dailyActivityId: 'daily1' };
  const history = {
    submissionId: 'submission1',
    actorId: 'creator1',
    revision: 2,
    nextStatus: 'pending',
    payloadSnapshotJson: JSON.stringify(snapshot),
  };
  expect(verifiedDailyPrintId(submission, [history])).toBe('print1');
  expect(verifiedDailyPrintId(submission, [{ ...history, revision: 1 }])).toBeNull();
  expect(verifiedDailyPrintId(submission, [{ ...history, actorId: 'creator2' }])).toBeNull();
  expect(
    verifiedDailyPrintId(submission, [{ ...history, submissionId: 'submission2' }]),
  ).toBeNull();
  expect(verifiedDailyPrintId({ ...submission, fileId: 'other_file' }, [history])).toBeNull();
  expect(
    verifiedDailyPrintId(submission, [
      { ...history, payloadSnapshotJson: JSON.stringify({ ...snapshot, source: undefined }) },
    ]),
  ).toBeNull();
});
