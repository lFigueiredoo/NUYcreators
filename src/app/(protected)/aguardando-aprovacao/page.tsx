import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Clock3, ShieldCheck, CircleAlert } from 'lucide-react';
import { AuthLayout } from '@/features/auth/components/auth-access-shell';
import { AuthFormShell } from '@/features/auth/components/auth-form-shell';
import { logoutAction } from '@/features/auth/services/actions';
import { ApprovalStatusRefresh } from '@/features/accounts/components/approval-status-refresh';
import {
  currentAccountApproval,
  ownCreatorApplication,
} from '@/features/accounts/services/creator';
import { readOwnProfile, SESSION_COOKIE } from '@/lib/appwrite/server';
import { requireSession, sessionRoles } from '@/lib/security/authorization';
import styles from '@/features/auth/components/auth-access.module.css';
import approvalStyles from '@/features/accounts/components/waiting.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Análise do cadastro', robots: { index: false, follow: false } };

export default async function AwaitingApproval() {
  const user = await requireSession();
  const secret = (await cookies()).get(SESSION_COOKIE)!.value;
  if ((await sessionRoles(secret, user.$id)).length) redirect('/admin');
  const status = await currentAccountApproval(secret, user.$id);
  if (status === 'active') redirect('/app');
  const removed = status === 'removed';
  let profile: Awaited<ReturnType<typeof readOwnProfile>> = null;
  let profileUnavailable = false;
  if (!removed) {
    try {
      profile = await readOwnProfile(secret, user.$id);
    } catch {
      profileUnavailable = true;
    }
  }
  if (
    !profileUnavailable &&
    (status === 'missing' || status === 'pending_review') &&
    !profile?.onboardingCompletedAt
  )
    redirect('/onboarding');
  const rejected = status === 'rejected';
  const application = rejected ? await ownCreatorApplication(secret, user.$id) : null;
  const unavailable = status === 'unavailable' || status === 'missing' || profileUnavailable;
  const canCorrect = !unavailable && rejected && application?.status === 'rejected';
  const Icon = unavailable || rejected || removed ? CircleAlert : Clock3;

  return (
    <AuthLayout band="compact">
      <AuthFormShell
        title={
          unavailable
            ? 'Não foi possível consultar seu cadastro.'
            : removed
              ? 'Acesso ao programa encerrado.'
              : rejected
                ? 'Cadastro não aprovado.'
                : 'Seu cadastro está em análise.'
        }
        lead={
          unavailable
            ? 'Tente consultar novamente em instantes. Se precisar, fale com a equipe NUY.'
            : removed
              ? 'A equipe NUY encerrou sua participação. Fale com a equipe se tiver dúvidas sobre o histórico da sua conta.'
              : rejected
                ? canCorrect
                  ? 'Confira o motivo da recusa, corrija seus dados e envie o cadastro novamente.'
                  : 'Confira a orientação da equipe NUY sobre o seu cadastro.'
                : 'Recebemos seu perfil. Assim que a equipe NUY aprovar o cadastro, o painel será aberto automaticamente.'
        }
      >
        {!removed ? <ApprovalStatusRefresh userId={user.$id} currentStatus={status} /> : null}
        <div className={approvalStyles.statusBox}>
          <Icon size={24} aria-hidden="true" />
          <div>
            <strong>
              {unavailable
                ? 'Consulta indisponível'
                : removed
                  ? 'Exclusão do programa registrada'
                  : rejected
                    ? 'Solicitação recusada'
                    : 'Aguardando aprovação da NUY'}
            </strong>
            <p>{user.email}</p>
            {rejected && application?.status === 'rejected' && application.reason ? (
              <p className={approvalStyles.reason}>{application.reason}</p>
            ) : null}
          </div>
        </div>
        {!unavailable && !rejected && !removed ? (
          <p className={approvalStyles.hint}>
            <ShieldCheck size={18} aria-hidden="true" /> Sua solicitação já está com a equipe. Você
            não precisa criar outra conta.
          </p>
        ) : null}
        <div className={approvalStyles.actions}>
          {canCorrect ? (
            <Link href="/onboarding?corrigir=1" className={styles.submit}>
              Corrigir cadastro
            </Link>
          ) : !removed ? (
            <a href="/aguardando-aprovacao" className={styles.submit}>
              Consultar situação
            </a>
          ) : null}
          <a href="mailto:mundonuy@gmail.com" className={approvalStyles.support}>
            Falar com a equipe NUY
          </a>
        </div>
        <form action={logoutAction} className={styles.inlineForm}>
          <button type="submit" className={approvalStyles.exit}>
            Sair da conta
          </button>
        </form>
      </AuthFormShell>
    </AuthLayout>
  );
}
