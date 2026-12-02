'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Info } from 'lucide-react';
import { VerificationResendForm } from './auth-recovery-forms';
import styles from './auth-access.module.css';

export function OnboardingVerification({
  userId,
  verified,
}: {
  userId: string;
  verified: boolean;
}) {
  const router = useRouter();

  useEffect(() => {
    if (verified) return;

    let inFlight: AbortController | undefined;

    async function checkVerification() {
      if (inFlight || document.visibilityState !== 'visible') return;

      const request = new AbortController();
      inFlight = request;
      const timeout = window.setTimeout(() => request.abort(), 8_000);
      try {
        const response = await fetch('/api/auth/email-verification', {
          cache: 'no-store',
          headers: { 'X-NUY-Account': userId },
          signal: request.signal,
        });
        if (!response.ok) return;

        const status = await response.json();
        // A atualização do Next mantém o formulário montado e reconfere as guardas no servidor.
        if (status.verified === true && !request.signal.aborted) router.refresh();
      } catch {
        // A próxima consulta pode prosseguir sem interromper o preenchimento.
      } finally {
        window.clearTimeout(timeout);
        inFlight = undefined;
      }
    }

    window.addEventListener('focus', checkVerification);
    document.addEventListener('visibilitychange', checkVerification);
    const timer = window.setInterval(checkVerification, 12_000);

    return () => {
      inFlight?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', checkVerification);
      document.removeEventListener('visibilitychange', checkVerification);
    };
  }, [router, userId, verified]);

  return (
    <div className={styles.block}>
      <p className={verified ? `${styles.message} ${styles.success}` : styles.notice} role="status">
        {verified ? (
          'E-mail confirmado. Continue preenchendo seu perfil.'
        ) : (
          <>
            <Info size={16} aria-hidden="true" />
            Verifique seu e-mail antes de salvar o perfil.
          </>
        )}
      </p>
      {!verified && <VerificationResendForm />}
    </div>
  );
}
