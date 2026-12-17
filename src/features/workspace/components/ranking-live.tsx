'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Intervalo entre consultas com a aba aberta e visível. */
const EVERY_MS = 60_000;
/** Quem volta à aba logo depois de uma consulta não precisa de outra. */
const MIN_GAP_MS = 15_000;

/**
 * Mantém o ranking em dia sem a creator precisar recarregar a página.
 *
 * Aprovar um envio já grava a projeção na própria transação do crédito; o que
 * faltava era a tela aberta perceber. Aqui ela pergunta de novo ao servidor — a
 * mesma leitura, na sessão da própria creator, nenhum dado buscado no cliente —
 * em dois momentos: ao voltar para a aba (quem aprovou ou enviou em outra aba
 * confere o resultado na hora) e a cada minuto enquanto a aba está visível. Aba
 * escondida e aparelho sem rede não consultam nada: sem rede, o Next trocaria a
 * atualização silenciosa por uma navegação completa.
 *
 * `router.refresh()` funde o resultado sem perder rolagem nem foco.
 */
export function RankingLive() {
  const router = useRouter();

  useEffect(() => {
    let lastAt = Date.now();
    const ready = () => document.visibilityState === 'visible' && navigator.onLine !== false;
    const refresh = () => {
      lastAt = Date.now();
      router.refresh();
    };
    const comingBack = () => {
      if (ready() && Date.now() - lastAt >= MIN_GAP_MS) refresh();
    };
    const timer = window.setInterval(() => {
      if (ready()) refresh();
    }, EVERY_MS);
    document.addEventListener('visibilitychange', comingBack);
    window.addEventListener('focus', comingBack);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', comingBack);
      window.removeEventListener('focus', comingBack);
    };
  }, [router]);

  return null;
}
