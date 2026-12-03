import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { Info } from 'lucide-react';
import { currentUser, authConfigured, readOwnProfile, SESSION_COOKIE } from '@/lib/appwrite/server';
import { currentSessionRoles } from '@/lib/security/authorization';
import { operationsConfigured } from '@/lib/appwrite/data';
import {
  currentAccountApproval,
  ownCreatorApplication,
  ownCreatorCorrectionDraft,
} from '@/features/accounts/services/creator';
import { signedInRoute } from '@/features/auth/services/onboarding-gate';
import { getEnvironment } from '@/lib/env/server';
import { logoutAction } from '@/features/auth/services/actions';
import { OnboardingVerification } from '@/features/auth/components/onboarding-verification';
import { CURRENT_TERMS_VERSION } from '@/features/legal/versions';
import { AuthLayout } from '@/features/auth/components/auth-access-shell';
import { AuthFormShell } from '@/features/auth/components/auth-form-shell';
import { OnboardingForm } from '@/features/profiles/components/onboarding-form';
import styles from '@/features/auth/components/auth-access.module.css';
import approvalStyles from '@/features/accounts/components/waiting.module.css';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Seu perfil',
  robots: { index: false, follow: false },
};

export default async function Onboarding({
  searchParams,
}: {
  searchParams: Promise<{ corrigir?: string }>;
}) {
  if (!authConfigured())
    return (
      <AuthLayout band="compact">
        <AuthFormShell
          title={
            <>
              Queremos conhecer <em>sua história.</em>
            </>
          }
          lead="O perfil NUY Creators é o passo que prepara a sua participação na comunidade."
        >
          <p className={styles.notice} role="status">
            <Info size={16} aria-hidden="true" />O onboarding estará disponível quando a
            autenticação for conectada. Nenhum perfil foi criado.
          </p>
        </AuthFormShell>
      </AuthLayout>
    );

  const user = await currentUser();
  if (!user) redirect('/login');
  // Operação administrativa não passa pelo onboarding de criadora — nem na
  // visita manual: quem tem membership confirmada em `nuy-admins` sai daqui
  // para a sua área. É destino, não autorização: a porta do `/admin` continua
  // sendo o `requireStaff` de lá dentro.
  if ((await currentSessionRoles(user.$id)).length) redirect('/admin');
  const secret = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!secret) redirect('/login');
  const approval = await currentAccountApproval(secret, user.$id);
  if (approval === 'removed') redirect('/aguardando-aprovacao');
  const correcting = (await searchParams).corrigir === '1';
  const application =
    correcting && approval === 'rejected' ? await ownCreatorApplication(secret, user.$id) : null;
  if (correcting && approval === 'rejected' && application?.status !== 'rejected')
    redirect('/aguardando-aprovacao');
  if (!application) {
    const profile = await readOwnProfile(secret, user.$id);
    if (
      correcting ||
      profile?.onboardingCompletedAt ||
      approval === 'rejected' ||
      approval === 'unavailable'
    )
      redirect(signedInRoute(profile, [], approval));
  }
  const draft = application
    ? await ownCreatorCorrectionDraft(secret, user.$id).catch(() => null)
    : null;

  return (
    <AuthLayout band="compact">
      <AuthFormShell
        title={
          application ? (
            'Corrigir cadastro'
          ) : (
            <>
              Conte <em>sua história.</em>
            </>
          )
        }
        lead={
          application
            ? 'Revise seus dados e envie novamente. O painel será liberado após a aprovação da equipe.'
            : 'Seus dados, seu universo de criação e, se quiser, suas redes — o passo que prepara a sua participação na comunidade.'
        }
      >
        <OnboardingVerification userId={user.$id} verified={user.emailVerification} />

        {application?.reason ? (
          <div className={approvalStyles.statusBox}>
            <div>
              <strong>Motivo da recusa</strong>
              <p className={approvalStyles.reason}>{application.reason}</p>
            </div>
          </div>
        ) : null}
        {application && !draft ? (
          <p className={styles.notice} role="status">
            <Info size={16} aria-hidden="true" />
            Não foi possível carregar seus dados. Atualize a página para tentar novamente.
          </p>
        ) : (
          <OnboardingForm
            key={application ? `${user.$id}:${application.revision ?? 'correcao'}` : user.$id}
            name={user.name}
            correction={
              application && draft ? { draft, revision: application.revision } : undefined
            }
            enabled={
              user.emailVerification &&
              getEnvironment().NUY_TERMS_VERSION === CURRENT_TERMS_VERSION &&
              (approval === 'active'
                ? getEnvironment().APPWRITE_FUNCTIONS_ENABLED === 'true'
                : operationsConfigured())
            }
          />
        )}

        <form action={logoutAction} className={styles.inlineForm}>
          {application ? (
            <Link href="/aguardando-aprovacao" className={styles.ghost}>
              Voltar à situação do cadastro
            </Link>
          ) : null}
          <button type="submit" className={styles.ghost}>
            Sair da conta
          </button>
        </form>
      </AuthFormShell>
    </AuthLayout>
  );
}
