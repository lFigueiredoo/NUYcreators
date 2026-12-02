'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function useAccountStatusRefresh(
  endpoint: string | null,
  userId: string,
  shouldRefresh: (status: Record<string, unknown>) => boolean,
) {
  const router = useRouter();

  useEffect(() => {
    if (!endpoint) return;
    const url = endpoint;
    let inFlight: AbortController | undefined;

    async function checkStatus() {
      if (inFlight || document.visibilityState !== 'visible') return;

      const request = new AbortController();
      inFlight = request;
      const timeout = window.setTimeout(() => request.abort(), 8_000);
      try {
        const response = await fetch(url, {
          cache: 'no-store',
          headers: { 'X-NUY-Account': userId },
          signal: request.signal,
        });
        if (!response.ok) return;

        const status = await response.json();
        if (status && !request.signal.aborted && shouldRefresh(status)) router.refresh();
      } catch {
        // Uma falha temporária pode ser recuperada na próxima consulta.
      } finally {
        window.clearTimeout(timeout);
        inFlight = undefined;
      }
    }

    window.addEventListener('focus', checkStatus);
    document.addEventListener('visibilitychange', checkStatus);
    const timer = window.setInterval(checkStatus, 12_000);

    return () => {
      inFlight?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', checkStatus);
      document.removeEventListener('visibilitychange', checkStatus);
    };
  }, [endpoint, router, shouldRefresh, userId]);
}
