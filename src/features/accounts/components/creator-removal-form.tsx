'use client';

import { useActionState } from 'react';
import appStyles from '@/features/workspace/styles/app.module.css';
import styles from '@/features/admin/styles/admin.module.css';
import { removeCreatorAction } from '../services/actions';

export function CreatorRemovalForm({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState(removeCreatorAction, { message: '' });

  return (
    <form action={action} className={styles.stack}>
      <input type="hidden" name="userId" value={userId} />
      <p>
        A creator perderá o acesso ao painel e sairá do ranking. Os pontos, envios e resgates
        anteriores continuarão no histórico da equipe.
      </p>
      <label>
        <input type="checkbox" name="confirmRemoval" value="yes" required disabled={pending} />{' '}
        Confirmo a exclusão desta creator do programa
      </label>
      <div className={styles.actions}>
        <button
          type="submit"
          className={`${appStyles.button} ${styles.dangerButton}`}
          disabled={pending}
        >
          {pending ? 'Excluindo…' : 'Confirmar exclusão'}
        </button>
      </div>
      {state.message ? <p role="alert">{state.message}</p> : null}
    </form>
  );
}
