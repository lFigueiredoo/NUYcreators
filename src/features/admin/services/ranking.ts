import 'server-only';
import { cookies } from 'next/headers';
import { loadRanking, type RankingView } from '@/features/workspace/services/ranking';
import { SESSION_COOKIE } from '@/lib/appwrite/server';

/**
 * Ranking lido pela equipe.
 *
 * Lê as MESMAS linhas públicas que a creator lê (projeção sanitizada, só o nome
 * público, sem PII), com a sessão de quem abriu a tela: nenhuma chave entra no
 * processo do app. A diferença está só no recorte: a equipe recebe também os
 * desafios já encerrados e não tem posição própria (`audience: 'staff'`).
 *
 * Quem chama já passou por `requireStaff('view-audit')`. Esta porta não decide
 * acesso: entrega o recorte da equipe.
 */
export async function loadStaffRanking(
  userId: string,
  campaignId: string | null,
): Promise<RankingView> {
  const secret = (await cookies()).get(SESSION_COOKIE)!.value;
  return loadRanking(secret, userId, campaignId, new Date(), 'staff');
}
