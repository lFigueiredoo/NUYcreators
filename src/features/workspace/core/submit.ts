import { Query } from 'node-appwrite';
import {
  countTableRows,
  createTableRow,
  getTableRow,
  isAbsent,
  isConflict,
  updateTableRow,
  type Row,
} from '../../../lib/appwrite/data/contract';
import { ownerReadPermissions } from '../../../lib/security/permissions';
import { MEDIA_ID_PATTERN } from '../domain/media';
import { done, failure, type CoreContext, type CoreResult } from './context';
import { canonicalUrl, digest, platformFromUrl, rowId } from './ids';
import { recordAudit, recordOutbox, recordSubmissionHistory } from './record';
import { inTransaction } from './transaction';
import {
  brasiliaDate,
  DAILY_ROW_ID_PATTERN,
  DAILY_UPLOAD_SOURCE,
} from '../../regulation/daily-activities';

/**
 * Enviar conteúdo para um desafio.
 *
 * O que a submissão garante:
 *  - só participa quem entrou (`challenge_participants` derivado do par);
 *  - o ciclo é o de docs/flows.md: `pending -> approved|rejected|revision_requested`
 *    e `revision_requested -> pending` após reenvio. Rejeição é terminal por aqui:
 *    reabrir exige comando administrativo explícito e auditado;
 *  - link é canonizado (host minúsculo, sem rastreio, ordem estável) e o
 *    fingerprint único bloqueia o MESMO conteúdo duas vezes — a unicidade é
 *    cobrada no commit, não por consulta otimista;
 *  - reenvio do mesmo conteúdo após revisão reaproveita a linha (mesmo id
 *    lógico) e incrementa `revision`, preservando o conteúdo anterior no
 *    histórico append-only.
 *
 * Requisito cadastrado que não dá para conferir com o que a submissão traz
 * (duração, número de slides) NÃO é dado como cumprido: fica para a moderação,
 * que é quem olha a mídia. Só o requisito de link é conferido aqui, porque é o
 * único que o dado enviado prova.
 */
const OPEN = ['active', 'published'];

export type SubmitInput = {
  challengeId: string;
  /** Link da publicação, como a usuária digitou. */
  url?: string | null;
  /** Mídia já enviada ao bucket privado. */
  fileId?: string | null;
  platform?: string | null;
};

export type SubmitResult = {
  submissionId: string;
  challengeId: string;
  revision: number;
  /** `false` quando o mesmo conteúdo já estava registrado — repetição não é erro. */
  created: boolean;
  status: string;
  /** Daily uploads only: true when this request's file is referenced by the submission. */
  fileUsed?: boolean;
};

export type DailySubmitInput = {
  activityId: string;
  url: string;
  /** Created by the server action after validating the upload. */
  fileId: string;
  revision?: { submissionId: string; expectedRevision: number };
};

/** Reuses the original fingerprint and retry sequence for submissions already stored. */
async function dailyFingerprint(
  ctx: CoreContext,
  transactionId: string | undefined,
  base: string,
  targetId?: string,
): Promise<{ key: string; existing?: Row }> {
  const page = 20;
  for (let offset = 0; ; offset += page) {
    const candidates = Array.from({ length: page }, (_, index) => {
      const retry = offset + index;
      return retry ? digest(base, `retry:${retry}`) : base;
    });
    const result = await ctx.tables.listRows({
      databaseId: ctx.databaseId,
      tableId: 'challenge_submissions',
      queries: [Query.equal('contentFingerprint', candidates), Query.limit(page)],
      transactionId,
    });
    const previous = new Map(result.rows.map((row) => [row.contentFingerprint, row]));
    for (const key of candidates) {
      const row = previous.get(key);
      if (!row || row.$id === targetId) return { key };
      if (row.status !== 'rejected') return { key, existing: row };
    }
  }
}

export async function submitDailyContent(
  ctx: CoreContext,
  input: DailySubmitInput,
): Promise<CoreResult<SubmitResult>> {
  const activityId = input.activityId.trim();
  const userId = ctx.actor.userId;
  const fileId = input.fileId.trim();
  const canonical = canonicalUrl(input.url);
  const requestedRevision = input.revision;
  if (!userId) return failure('unauthenticated');
  if (
    !DAILY_ROW_ID_PATTERN.test(activityId) ||
    !MEDIA_ID_PATTERN.test(fileId) ||
    !canonical ||
    canonical.length > 2048 ||
    (requestedRevision &&
      (!DAILY_ROW_ID_PATTERN.test(requestedRevision.submissionId) ||
        !Number.isSafeInteger(requestedRevision.expectedRevision) ||
        requestedRevision.expectedRevision < 1))
  )
    return failure('invalid');

  return inTransaction<SubmitResult>(ctx, async (tx) => {
    const lookup = (tableId: string, rowId: string) =>
      getTableRow(ctx.tables, {
        databaseId: ctx.databaseId,
        tableId,
        rowId,
        transactionId: tx.transactionId,
      }).catch((error: unknown) => {
        if (isAbsent(error)) return null;
        throw error;
      });
    const activity = await lookup('daily_activities', activityId);
    if (!activity) return failure('not_found');
    if (activity.active !== true) return failure('not_published');
    const target = requestedRevision
      ? await lookup('challenge_submissions', requestedRevision.submissionId)
      : null;
    if (
      requestedRevision &&
      (!target || target.userId !== userId || target.dailyActivityId !== activityId)
    )
      return failure('not_found');
    if (
      target &&
      (target.status !== 'revision_requested' ||
        target.revision !== requestedRevision?.expectedRevision)
    )
      return failure('conflict');

    const challengeId = `daily:${activityId}`;
    const day = brasiliaDate(ctx.now);
    const fingerprint = await dailyFingerprint(
      ctx,
      tx.transactionId,
      digest(challengeId, userId, canonical),
      requestedRevision?.submissionId,
    );
    if (fingerprint.existing) {
      const existing = fingerprint.existing;
      if (!target && existing.status === 'pending' && existing.activityDate === day)
        return done({
          submissionId: text(existing.$id),
          challengeId,
          status: 'pending',
          revision: Number(existing.revision),
          created: false,
          fileUsed: false,
        });
      return failure('duplicate_content');
    }

    let submissionId = requestedRevision?.submissionId;
    if (!submissionId) {
      const queries = [
        Query.equal('dailyActivityId', activityId),
        Query.equal('userId', userId),
        Query.equal('activityDate', day),
      ];
      const count = (extra: string[] = []) =>
        countTableRows(ctx.tables, {
          databaseId: ctx.databaseId,
          tableId: 'challenge_submissions',
          queries: [...queries, ...extra],
          transactionId: tx.transactionId,
        });
      const total = await count();
      const counted = await count([Query.notEqual('status', 'rejected')]);
      if (
        typeof activity.dailyLimit === 'number' &&
        activity.dailyLimit > 0 &&
        counted >= activity.dailyLimit
      )
        return failure('limit_reached');
      // Envios simultâneos disputam o mesmo ID mesmo com links diferentes. Os
      // rejeitados liberam cota e continuam no histórico, pelo qual o ID segue avançando.
      submissionId = rowId('daily-sub', activityId, userId, day, total);
    }

    const revision = (requestedRevision?.expectedRevision ?? 0) + 1;
    const data = {
      canonicalUrl: canonical,
      contentFingerprint: fingerprint.key,
      fileId,
      status: 'pending',
      revision,
      submittedAt: ctx.now.toISOString(),
      moderationReason: '',
    };
    const row = {
      databaseId: ctx.databaseId,
      tableId: 'challenge_submissions',
      rowId: submissionId,
      transactionId: tx.transactionId,
    };
    try {
      if (target) {
        await updateTableRow(ctx.tables, {
          ...row,
          data: { ...data, reviewedBy: '', reviewedAt: null },
        });
      } else {
        await createTableRow(ctx.tables, {
          ...row,
          permissions: ownerReadPermissions(userId),
          data: {
            ...data,
            challengeId,
            dailyActivityId: activityId,
            activityDate: day,
            userId,
            platform: text(activity.platform),
            pointsSnapshot: typeof activity.points === 'number' ? activity.points : 0,
          },
        });
      }
    } catch (error) {
      if (isConflict(error)) return failure('conflict');
      throw error;
    }
    await recordSubmissionHistory(ctx, tx, {
      submissionId,
      userId,
      revision,
      previousStatus: target ? 'revision_requested' : null,
      nextStatus: 'pending',
      payload: { url: canonical, fileId, dailyActivityId: activityId, source: DAILY_UPLOAD_SOURCE },
    });
    await recordOutbox(ctx, tx, {
      eventKey: `submission.created:${submissionId}:r${revision}`,
      type: 'submission.created',
      aggregateId: submissionId,
      payload: { userId, challengeId, submissionId },
    });
    return done({
      submissionId,
      challengeId,
      revision,
      created: !target,
      status: 'pending',
      fileUsed: true,
    });
  });
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function submitContent(
  ctx: CoreContext,
  input: SubmitInput,
): Promise<CoreResult<SubmitResult>> {
  const challengeId = (input.challengeId ?? '').trim();
  if (!challengeId || challengeId.length > 36) return failure('invalid');
  if (!ctx.actor.userId) return failure('unauthenticated');
  const fileId = (input.fileId ?? '').trim();
  const canonical = input.url ? canonicalUrl(input.url) : null;
  // Link informado que não canoniza é link inválido, não "sem link".
  if (input.url && input.url.trim() !== '' && !canonical) return failure('invalid');
  if (!canonical && !fileId) return failure('invalid');

  return inTransaction<SubmitResult>(
    ctx,
    async (tx) => {
      let challenge: Row;
      try {
        challenge = await getTableRow(ctx.tables, {
          databaseId: ctx.databaseId,
          tableId: 'challenges',
          rowId: challengeId,
          transactionId: tx.transactionId,
        });
      } catch (error) {
        if (isAbsent(error)) return failure('not_found');
        throw error;
      }
      if (!OPEN.includes(text(challenge.status))) return failure('not_published');
      const ends = challenge.endsAt ? new Date(text(challenge.endsAt)) : null;
      if (ends && !Number.isNaN(ends.getTime()) && ends.getTime() < ctx.now.getTime())
        return failure('window_closed');

      const participationId = rowId('join', challengeId, ctx.actor.userId);
      const participation = await getTableRow(ctx.tables, {
        databaseId: ctx.databaseId,
        tableId: 'challenge_participants',
        rowId: participationId,
        transactionId: tx.transactionId,
      }).catch((error: unknown) => {
        if (isAbsent(error)) return null;
        throw error;
      });
      if (!participation) return failure('not_participant');

      const requirements = await ctx.tables.listRows({
        databaseId: ctx.databaseId,
        tableId: 'challenge_requirements',
        queries: [Query.equal('challengeId', challengeId), Query.limit(100)],
        transactionId: tx.transactionId,
      });
      const needsLink = requirements.rows.some(
        (row) => row.required === true && text(row.type) === 'link',
      );
      if (needsLink && !canonical) return failure('invalid');

      const fingerprint = digest(challengeId, ctx.actor.userId, canonical ?? `file:${fileId}`);
      const submissionId = rowId('sub', challengeId, ctx.actor.userId, fingerprint);

      const mine = await ctx.tables.listRows({
        databaseId: ctx.databaseId,
        tableId: 'challenge_submissions',
        queries: [
          Query.equal('challengeId', challengeId),
          Query.equal('userId', ctx.actor.userId),
          Query.orderDesc('revision'),
          Query.limit(100),
        ],
        transactionId: tx.transactionId,
      });
      const latest = mine.rows[0] ?? null;
      const current = text(latest?.status);
      const revision = mine.rows.reduce(
        (highest, row) => Math.max(highest, typeof row.revision === 'number' ? row.revision : 0),
        0,
      );
      const data = {
        challengeId,
        participantId: participationId,
        userId: ctx.actor.userId,
        platform: text(input.platform) || (canonical ? platformFromUrl(canonical) : 'upload'),
        canonicalUrl: canonical ?? '',
        contentFingerprint: fingerprint,
        fileId,
        status: 'pending',
        submittedAt: ctx.now.toISOString(),
        moderationReason: '',
      };

      if (current === 'pending') {
        const same = mine.rows.find((row) => row.$id === submissionId);
        if (same)
          return done({
            submissionId,
            challengeId,
            revision: typeof same.revision === 'number' ? same.revision : revision,
            created: false,
            status: 'pending',
          });
        // Já existe conteúdo em análise: o ciclo só sai de `pending` pela moderação.
        return failure('conflict');
      }
      if (current === 'approved' || current === 'rejected') return failure('conflict');

      let created = true;
      const sameContent = mine.rows.find((row) => row.$id === submissionId);
      if (sameContent && current === 'revision_requested') {
        // Mesmo id lógico, revisão nova: o conteúdo anterior fica no histórico.
        created = false;
        await updateTableRow(ctx.tables, {
          databaseId: ctx.databaseId,
          tableId: 'challenge_submissions',
          rowId: submissionId,
          data: { ...data, revision: revision + 1 },
          transactionId: tx.transactionId,
        });
      } else {
        await createTableRow(ctx.tables, {
          databaseId: ctx.databaseId,
          tableId: 'challenge_submissions',
          rowId: submissionId,
          data: { ...data, revision: revision + 1 },
          permissions: ownerReadPermissions(ctx.actor.userId),
          transactionId: tx.transactionId,
        });
      }

      await recordSubmissionHistory(ctx, tx, {
        submissionId,
        userId: ctx.actor.userId,
        revision: revision + 1,
        previousStatus: current || null,
        nextStatus: 'pending',
        payload: { url: canonical ?? '', fileId },
      });
      await recordOutbox(ctx, tx, {
        eventKey: `submission.created:${submissionId}:r${revision + 1}`,
        type: 'submission.created',
        aggregateId: submissionId,
        payload: { userId: ctx.actor.userId, challengeId, submissionId },
      });
      await recordAudit(ctx, tx, {
        action: 'submission.created',
        entityType: 'challenge_submissions',
        entityId: submissionId,
        affectedUserId: ctx.actor.userId,
        ...(current ? { before: { status: current } } : {}),
        after: { status: 'pending', revision: revision + 1 },
      });

      return done({
        submissionId,
        challengeId,
        revision: revision + 1,
        created,
        status: 'pending',
      });
    },
    { conflict: 'duplicate_content' },
  );
}
