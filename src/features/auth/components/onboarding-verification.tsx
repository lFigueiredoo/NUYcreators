'use client';

import { Info } from 'lucide-react';
import { VerificationResendForm } from './auth-recovery-forms';
import { useAccountStatusRefresh } from './use-account-status-refresh';
import styles from './auth-access.module.css';

function isVerified(status: Record<string, unknown>) {
  return status.verified === true;
}

export function OnboardingVerification({
  userId,
  verified,
}: {
  userId: string;
  verified: boolean;
}) {
  useAccountStatusRefresh(verified ? null : '/api/auth/email-verification', userId, isVerified);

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
