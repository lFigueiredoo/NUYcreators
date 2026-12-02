import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { Info } from 'lucide-react';
import { currentUser, authConfigured, readOwnProfile, SESSION_COOKIE } from '@/lib/appwrite/server';
import { currentSessionRoles } from '@/lib/security/authorization';
import { operationsConfigured } from '@/lib/appwrite/data';
import { currentAccountApproval } from '@/features/accounts/services/creator';
import { signedInRoute } from '@/features/auth/services/onboarding-gate';
import { getEnvironment } from '@/lib/env/server';
import { logoutAction } from '@/features/auth/services/actions';
import { OnboardingVerification } from '@/features/auth/components/onboarding-verification';
import { CURRENT_TERMS_VERSION } from '@/features/legal/versions';
import { AuthLayout } from '@/features/auth/components/auth-access-shell';
import { AuthFormShell } from '@/features/auth/components/auth-form-shell';
import { OnboardingForm } from '@/features/profiles/components/onboarding-form';
import styles from '@/features/auth/components/auth-access.module.css';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Seu perfil',
  robots: { index: false, follow: false },
};

export default async function Onboarding() {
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
  const profile = await readOwnProfile(secret, user.$id);
  if (profile?.onboardingCompletedAt || approval === 'rejected' || approval === 'unavailable')
    redirect(signedInRoute(profile, [], approval));

  return (
    <AuthLayout band="compact">
      <AuthFormShell
        title={
          <>
            Conte <em>sua história.</em>
          </>
        }
        lead="Seus dados, seu universo de criação e, se quiser, suas redes — o passo que prepara a sua participação na comunidade."
      >
        <OnboardingVerification userId={user.$id} verified={user.emailVerification} />

        <OnboardingForm
          key={user.$id}
          name={user.name}
          enabled={
            user.emailVerification &&
            getEnvironment().NUY_TERMS_VERSION === CURRENT_TERMS_VERSION &&
            (approval === 'active'
              ? getEnvironment().APPWRITE_FUNCTIONS_ENABLED === 'true'
              : operationsConfigured())
          }
        />

        <form action={logoutAction} className={styles.inlineForm}>
          <button type="submit" className={styles.ghost}>
            Sair da conta
          </button>
        </form>
      </AuthFormShell>
    </AuthLayout>
  );
}
