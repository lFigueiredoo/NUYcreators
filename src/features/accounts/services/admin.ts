import 'server-only';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { Query, Teams } from 'node-appwrite';
import { databaseId, operationsConfigured, opsTables } from '@/lib/appwrite/data';
import { SESSION_COOKIE, sessionClient } from '@/lib/appwrite/server';
import { getEnvironment } from '@/lib/env/server';
import { requireStaff } from '@/lib/security/authorization';
import type { CoreContext } from '@/features/workspace/core/context';
import { loadCreatorApplications } from '../core/approval';
import type { CreatorApplicationPage, ReviewedAccountStatus } from '../domain/approval';

export type ApprovalListResult =
  { ok: true; value: CreatorApplicationPage } | { ok: false; message: string };

export async function approvalAdministrationContext(): Promise<CoreContext | null> {
  const { user, roles } = await requireStaff('review-creators');
  if (!operationsConfigured()) return null;
  return {
    tables: opsTables(),
    databaseId: databaseId(),
    actor: { userId: user.$id, roles },
    now: new Date(),
    correlationId: randomUUID(),
  };
}

/** A listagem de sessão só devolve as memberships do alvo pelo filtro do Appwrite. */
export async function creatorHasStaffMembership(userId: string): Promise<boolean> {
  const secret = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!secret) throw new Error('admin_session_required');
  const members = await new Teams(sessionClient(secret)).listMemberships({
    teamId: getEnvironment().APPWRITE_ADMIN_TEAM_ID,
    queries: [Query.equal('userId', userId), Query.limit(1)],
  });
  return members.total > 0 || members.memberships.length > 0;
}

export async function loadAdminCreatorApplications(input: {
  status: ReviewedAccountStatus;
  cursor?: string;
}): Promise<ApprovalListResult> {
  const ctx = await approvalAdministrationContext();
  if (!ctx)
    return { ok: false, message: 'A análise de contas ainda não está disponível neste ambiente.' };
  try {
    const result = await loadCreatorApplications(ctx, input);
    if (result.ok) return { ok: true, value: result.value };
    return {
      ok: false,
      message:
        result.failure.code === 'forbidden'
          ? 'Sua conta não tem permissão para analisar cadastros.'
          : 'Não foi possível carregar as solicitações. Tente novamente em instantes.',
    };
  } catch (error) {
    console.error('[accounts:approval-list] falha de leitura', {
      code: (error as { code?: unknown }).code ?? 0,
    });
    return { ok: false, message: 'Não foi possível carregar as solicitações. Tente novamente.' };
  }
}
