'use server';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getEnvironment } from '@/lib/env/server';
import { currentUser, SESSION_COOKIE } from '@/lib/appwrite/server';
import { currentTermsState } from '@/features/legal/services/consent';
import { DAILY_ROW_ID_PATTERN } from '@/features/regulation/daily-activities';
import { createMediaFile, deleteMediaFile, mediaConfigured } from '@/lib/appwrite/media';
import { mediaExtension, mediaIssue } from '../domain/media';
import { canonicalUrl } from '../core/ids';
import { flashHref, returnPath } from '../domain/flash';
import {
  commandAdjustPoints,
  commandJoin,
  commandModerate,
  commandReadAllNotifications,
  commandRedeem,
  commandSetNotificationRead,
  commandSubmit,
  commandUpdateProfile,
  describe,
  OPERATIONS_OFFLINE,
  workspaceContext,
} from './commands';
import { submitDailyContent, type ModerationDecision, type ProfileInput } from '../core';

/**
 * Server Actions do workspace.
 *
 * Mesmo contrato das actions de autenticação: `FormState` com uma mensagem em
 * português e nada de exceção crua chegando à tela. Toda action confere a ORIGEM
 * da requisição antes de olhar o formulário — Server Function é alcançável por
 * POST direto, então a origem é conferida aqui e a identidade é sempre a da
 * sessão, nunca um campo do formulário.
 *
 * Duas dessas mensagens não podem voltar por `useActionState`: quando a ação dá
 * certo, o formulário que as mostraria já desmontou como CONSEQUÊNCIA da própria
 * gravação (o "Participar" vira "Seu envio", o "Resgatar" vira "Limite atingido").
 * Essas três (entrar, enviar, resgatar) terminam em `redirect` para a própria
 * tela com o aviso na URL, e quem o exibe é o `Flash` do shell. O caminho de
 * volta vem LIGADO à action — argumento cifrado pelo Next, nunca campo do
 * formulário — e ainda passa pelo guarda de `returnPath`.
 */
export type FormState = { message: string; success?: boolean };

const DENIED = 'Requisição não reconhecida. Recarregue a página e tente novamente.';
const TERMS_REQUIRED = 'Aceite a versão atual dos Termos de Uso para continuar.';

async function allowedRequest() {
  const origin = (await headers()).get('origin');
  return origin === new URL(getEnvironment().APP_URL).origin;
}

async function acceptedCurrentTerms() {
  const secret = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!secret) return false;
  const user = await currentUser();
  return Boolean(user && (await currentTermsState(secret, user.$id)) === 'accepted');
}

function field(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function numberField(data: FormData, key: string): number | null {
  const raw = field(data, key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function joinChallengeAction(
  returnTo: string,
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  if (!(await acceptedCurrentTerms())) return { message: TERMS_REQUIRED };
  const outcome = await commandJoin(field(data, 'challengeId'));
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/desafios');
  revalidatePath('/app');
  redirect(flashHref(returnPath(returnTo, '/app/desafios'), outcome.message));
}

export async function submitContentAction(
  returnTo: string,
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  if (!(await acceptedCurrentTerms())) return { message: TERMS_REQUIRED };
  const dailyActivityId = field(data, 'dailyActivityId');
  if (dailyActivityId) {
    if (!mediaConfigured()) return { message: OPERATIONS_OFFLINE };
    const ctx = await workspaceContext();
    if (!ctx) return { message: OPERATIONS_OFFLINE };
    const url = field(data, 'url');
    const canonical = canonicalUrl(url);
    if (!canonical || canonical.length > 2048) return { message: 'Confira o link da atividade.' };
    const revisionId = field(data, 'revisionSubmissionId');
    const expectedRevision = numberField(data, 'expectedRevision');
    if (
      revisionId &&
      (!DAILY_ROW_ID_PATTERN.test(revisionId) ||
        expectedRevision === null ||
        !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 1)
    )
      return { message: 'Recarregue a página antes de reenviar.' };
    if (!DAILY_ROW_ID_PATTERN.test(dailyActivityId)) return { message: 'Atividade inválida.' };
    const file = data.get('file');
    if (!(file instanceof File) || file.size === 0)
      return { message: 'Anexe o print da atividade para enviar.' };
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const issue = mediaIssue({
      name: file.name,
      declaredType: file.type,
      size: file.size,
      head: bytes,
    });
    if (issue) return { message: issue };
    let uploaded: string;
    try {
      uploaded = await createMediaFile({
        bytes: await file.arrayBuffer(),
        name: file.name,
        extension: mediaExtension(file.name),
      });
    } catch {
      return { message: 'Não foi possível enviar o print agora. Tente novamente.' };
    }
    const result = await submitDailyContent(ctx, {
      activityId: dailyActivityId,
      url,
      fileId: uploaded,
      ...(revisionId && expectedRevision !== null
        ? { revision: { submissionId: revisionId, expectedRevision } }
        : {}),
    }).catch((error: unknown) => {
      // Recusa da plataforma já vem como `unavailable` (e vai ao log pelo
      // contexto); o que sobe até aqui é rede ou defeito nosso. Sem a mensagem,
      // que pode levar o endpoint.
      const details = (error ?? {}) as { name?: unknown; code?: unknown; type?: unknown };
      console.error(
        '[workspace:daily-submit] envio sem resposta de negócio',
        JSON.stringify({
          name: typeof details.name === 'string' ? details.name : 'unknown',
          code: typeof details.code === 'number' ? details.code : 0,
          type: typeof details.type === 'string' ? details.type : 'unknown',
        }),
      );
      return null;
    });
    // A perda da resposta ao commit pode deixar o resultado incerto. Preserve
    // o print nesses casos para não quebrar uma submissão já gravada.
    if (!result)
      return { message: 'Não foi possível confirmar seu envio. Confira em Meus conteúdos.' };
    if (!result.ok) {
      if (result.failure.code === 'unavailable')
        return { message: 'Não foi possível confirmar seu envio. Confira em Meus conteúdos.' };
      await deleteMediaFile(uploaded);
      return {
        message:
          result.failure.code === 'limit_reached'
            ? 'Você já atingiu o limite de envios desta atividade hoje.'
            : describe(result, '').message,
      };
    }
    if (!result.value.fileUsed) await deleteMediaFile(uploaded);
    revalidatePath('/app/desafios');
    revalidatePath('/app/conteudos');
    const message = result.value.fileUsed
      ? 'Envio registrado. Ele entra na fila de análise da equipe NUY.'
      : 'Este conteúdo já está registrado e em análise pela equipe NUY.';
    redirect(flashHref(returnPath(returnTo, '/app/conteudos'), message));
  }
  const outcome = await commandSubmit({
    challengeId: field(data, 'challengeId') || undefined,
    url: field(data, 'url'),
  });
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/desafios');
  revalidatePath('/app/conteudos');
  redirect(flashHref(returnPath(returnTo, '/app/conteudos'), outcome.message));
}

export async function moderateSubmissionAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  const decision = field(data, 'decision') as ModerationDecision;
  if (!['approve', 'reject', 'request_revision'].includes(decision))
    return { message: 'Decisão inválida.' };
  const outcome = await commandModerate({
    submissionId: field(data, 'submissionId'),
    decision,
    reason: field(data, 'reason'),
    // A revisão vai e volta pelo formulário para que a equipe decida sobre o
    // que VIU: se a criadora reenviar no meio, o comando recusa em vez de
    // aprovar conteúdo que ninguém leu.
    expectedRevision: numberField(data, 'expectedRevision'),
  });
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/submissoes');
  revalidatePath('/app/conteudos');
  return { message: outcome.message, success: true };
}

export async function redeemRewardAction(
  returnTo: string,
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  if (!(await acceptedCurrentTerms())) return { message: TERMS_REQUIRED };
  const rewardId = field(data, 'rewardId');
  const idempotencyKey = field(data, 'idempotencyKey');
  if (!rewardId || !idempotencyKey || idempotencyKey.length > 64)
    return { message: 'Recarregue a página antes de resgatar.' };
  const outcome = await commandRedeem({
    rewardId,
    expectedCost: numberField(data, 'expectedCost'),
    idempotencyKey,
  });
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/recompensas');
  revalidatePath('/app/pontos');
  redirect(flashHref(returnPath(returnTo, '/app/recompensas'), outcome.message));
}

export async function notificationReadAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  if (!(await acceptedCurrentTerms())) return { message: TERMS_REQUIRED };
  const outcome = await commandSetNotificationRead({
    notificationId: field(data, 'notificationId'),
    read: field(data, 'read') !== 'false',
  });
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/notificacoes');
  return { message: outcome.message, success: true };
}

/**
 * Marca toda a central como lida. Não declara parâmetro nenhum de propósito:
 * esta ação não lê NADA do formulário — o alvo é sempre a dona da sessão. Menos
 * parâmetro é menos coisa para um payload conseguir influenciar.
 */
export async function notificationsReadAllAction(): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  if (!(await acceptedCurrentTerms())) return { message: TERMS_REQUIRED };
  const outcome = await commandReadAllNotifications();
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/notificacoes');
  return { message: outcome.message, success: true };
}

export async function updateProfileAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  if (!(await acceptedCurrentTerms())) return { message: TERMS_REQUIRED };
  const input: ProfileInput = {
    name: field(data, 'name'),
    phone: field(data, 'phone'),
    city: field(data, 'city'),
    state: field(data, 'state'),
    birthDate: field(data, 'birthDate'),
    niche: field(data, 'niche'),
    creatorType: field(data, 'creatorType'),
    publicProfile: field(data, 'publicProfile') === 'on' || field(data, 'publicProfile') === 'true',
  };
  const outcome = await commandUpdateProfile(input);
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/perfil');
  revalidatePath('/app/ranking');
  return { message: outcome.message, success: true };
}

/**
 * Ajuste administrativo de pontos.
 *
 * Uma única implementação, agora usada pela ficha da creator na administração: o
 * comando é de equipe e exige motivo e referência. Duplicar esta action na área
 * administrativa criaria duas validações do mesmo ajuste — e uma delas envelheceria.
 * A revalidação cobre as duas telas que mostram o mesmo saldo.
 */
export async function adjustPointsAction(_previous: FormState, data: FormData): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  const amount = numberField(data, 'amount');
  if (amount === null || !Number.isInteger(amount) || amount === 0)
    return { message: 'Informe um número inteiro de pontos diferente de zero.' };
  const userId = field(data, 'userId');
  const outcome = await commandAdjustPoints({
    userId,
    amount,
    reason: field(data, 'reason'),
    referenceId: field(data, 'referenceId'),
    key: field(data, 'key'),
  });
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/app/pontos');
  if (userId) {
    revalidatePath('/admin/creators');
    revalidatePath(`/admin/creators/${userId}`);
  }
  return { message: outcome.message, success: true };
}
