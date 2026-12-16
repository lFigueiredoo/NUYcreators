import { RankingScreen } from '@/features/workspace/components/ranking-screen';
import type { RankingView } from '@/features/workspace/services/ranking';
import styles from '../styles/admin.module.css';

/**
 * Ranking pelo painel.
 *
 * A mesma tela da creator — uma só fonte da classificação —, lida com
 * `audience: 'staff'`: todos os desafios, os já encerrados marcados, e nenhuma
 * linha tratada como "você". É aqui que o histórico continua acessível, já que a
 * creator só enxerga o mês e o desafio em andamento.
 */
export function AdminRankingScreen({ ranking }: { ranking: RankingView }) {
  return (
    <div className={styles.stack}>
      <RankingScreen ranking={ranking} />
    </div>
  );
}
