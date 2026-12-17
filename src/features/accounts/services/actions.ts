'use server';
import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { Functions } from 'node-appwrite';
import { SESSION_COOKIE, sessionClient } from '@/lib/appwrite/server';
import { getEnvironment } from '@/lib/env/server';
import { reviewCreatorApplication } from '../core/approval';
import { removeCreator } from '../core/removal';
import { isApplicationRevision } from '../domain/approval';
import { approvalAdministrationContext, creatorHasStaffMembership } from './admin';

export type ApprovalReviewState = { message: string; success?: boolean };

function field(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

export async function reviewCreatorApplicationAction(
  _previous: ApprovalReviewState,
  data: FormData,
): Promise<ApprovalReviewState> {
  const origin = (await headers()).get('origin');
  const env = getEnvironment();
  if (origin !== new URL(env.APP_URL).origin)
    return { message: 'Requisição não reconhecida. Recarregue a página e tente novamente.' };
  const ctx = await approvalAdministrationContext();
  if (!ctx) return { message: 'A análise de contas ainda não está disponível. Nada foi alterado.' };

  const userId = field(data, 'userId');
  const decision = field(data, 'decision');
  const expectedStatus = field(data, 'expectedStatus');
  const expectedRevision = field(data, 'expectedRevision') || null;
  const reason = field(data, 'reason');
  if (
    !userId ||
    userId.length > 36 ||
    (expectedRevision !== null && !isApplicationRevision(expectedRevision)) ||
    !['approve', 'reject'].includes(decision) ||
    !['pending_review', 'rejected'].includes(expectedStatus)
  )
    return { message: 'Selecione uma decisão válida para este cadastro.' };
  if (reason.length > 2000 || (decision === 'reject' && reason.length < 3))
    return { message: 'Informe o motivo da recusa, entre 3 e 2.000 caracteres.' };

  try {
    const result = await reviewCreatorApplication(ctx, {
      userId,
      decision: decision as 'approve' | 'reject',
      expectedStatus: expectedStatus as 'pending_review' | 'rejected',
      expectedRevision,
      reason,
      panelUrl: new URL('/app', env.APP_URL).href,
    });
    if (!result.ok) {
      const messages: Record<string, string> = {
        forbidden: 'Sua conta não tem permissão para analisar cadastros.',
        not_found: 'Este cadastro não foi encontrado. Recarregue a lista.',
        conflict: 'Este cadastro mudou desde que a página foi aberta. Recarregue antes de decidir.',
        invalid: 'Confira a decisão, o motivo e se o perfil está completo.',
      };
      return {
        message:
          messages[result.failure.code] ??
          'Não foi possível confirmar a decisão. Tente novamente em instantes.',
      };
    }
  } catch (error) {
    console.error('[accounts:approval-review] falha ao registrar decisão', {
      code: (error as { code?: unknown }).code ?? 0,
    });
    return {
      message: 'Não foi possível confirmar a decisão. Recarregue a lista e tente novamente.',
    };
  }
  if (env.APPWRITE_FUNCTIONS_ENABLED === 'true') {
    const secret = (await cookies()).get(SESSION_COOKIE)?.value;
    if (secret)
      after(async () => {
        try {
          await new Functions(sessionClient(secret)).createExecution({
            functionId: 'process-outbox',
            async: true,
          });
        } catch (error) {
          // A agenda da Function ainda pode processar o evento confirmado.
          console.error('[accounts:decision-email] disparo imediato indisponível', {
            code: (error as { code?: number }).code ?? 0,
          });
        }
      });
  }
  revalidatePath('/admin/aprovacoes');
  revalidatePath('/admin/creators');
  revalidatePath('/aguardando-aprovacao');
  revalidatePath('/app');
  redirect(
    `/admin/aprovacoes?status=pending_review&resultado=${decision === 'approve' ? 'approved' : 'rejected'}`,
  );
}

export async function removeCreatorAction(
  _previous: ApprovalReviewState,
  data: FormData,
): Promise<ApprovalReviewState> {
  const origin = (await headers()).get('origin');
  if (origin !== new URL(getEnvironment().APP_URL).origin)
    return { message: 'Requisição não reconhecida. Recarregue a página e tente novamente.' };

  const userId = field(data, 'userId');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(userId) || field(data, 'confirmRemoval') !== 'yes')
    return { message: 'Marque a confirmação para excluir a creator do programa.' };
  const ctx = await approvalAdministrationContext();
  if (!ctx) return { message: 'A exclusão de creators está indisponível neste ambiente.' };

  try {
    if (userId === ctx.actor.userId || (await creatorHasStaffMembership(userId)))
      return { message: 'Contas da equipe não podem ser excluídas por este formulário.' };
    const result = await removeCreator(ctx, userId);
    if (!result.ok)
      return {
        message:
          result.failure.code === 'not_found'
            ? 'A conta da creator não foi encontrada.'
            : 'Não foi possível excluir a creator. Consulte o cadastro e tente novamente.',
      };
  } catch (error) {
    console.error('[accounts:creator-removal] falha ao registrar exclusão', {
      code: (error as { code?: unknown }).code ?? 0,
    });
    return {
      message: 'Não foi possível confirmar a exclusão. Consulte o cadastro e tente novamente.',
    };
  }

  revalidatePath('/admin/creators');
  revalidatePath(`/admin/creators/${encodeURIComponent(userId)}`);
  revalidatePath('/admin/aprovacoes');
  revalidatePath('/app/ranking');
  revalidatePath('/aguardando-aprovacao');
  redirect(`/admin/creators/${encodeURIComponent(userId)}`);
}
