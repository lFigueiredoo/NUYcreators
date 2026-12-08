import Link from 'next/link';
import { ArrowRight, Trophy } from 'lucide-react';
import { topFivePrizes } from '@/features/regulation/top-prizes';
import { plural } from '../domain/format';
import { formatPoints } from '../domain/points';
import type { RankingView } from '../services/ranking';
import { Card } from './ui/card';
import { Block, ScreenHeader } from './ui/screen';
import { EmptyState, UnavailableState } from './ui/state';
import styles from '../styles/app.module.css';

function RankingEmpty({ periodLabel }: { periodLabel: string }) {
  return (
    <EmptyState
      icon={<Trophy size={18} />}
      title="O ranking deste ciclo ainda está começando."
      text={`Quando os creators da comunidade pontuarem em ${periodLabel}, a classificação aparece aqui.`}
      action={
        <Link
          href="/app/desafios?aba=available"
          className={`${styles.button} ${styles.buttonPrimary}`}
        >
          Explorar desafios
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      }
    />
  );
}

function MonthlyPrizes() {
  return (
    <section className={styles.block} aria-labelledby="ranking-monthly-prizes">
      <h2 id="ranking-monthly-prizes" className={styles.blockTitle}>
        Premiação mensal do Top 5
      </h2>
      <p className={styles.rankPrizeNote}>Proposta sujeita ao Regulamento definitivo.</p>
      <ol className={styles.rankList} role="list">
        {topFivePrizes.map((prize) => (
          <li key={prize.place} className={styles.rankItem}>
            <span className={styles.rankPosition} aria-hidden="true">
              {prize.place}
            </span>
            <span className={styles.visuallyHidden}>{prize.label}</span>
            <div className={styles.rankPrize}>
              <strong>{prize.reward}</strong>
              <small>{prize.detail}</small>
            </div>
          </li>
        ))}
      </ol>
      <p className={styles.footNote}>
        <Link href="/app/regulamento#premiacao" className={styles.blockLink}>
          Ver premiação no Regulamento
        </Link>
      </p>
    </section>
  );
}

/**
 * Ranking do ciclo.
 *
 * A régua é sempre pontos GANHOS no período (`earnedPoints`) — nunca o saldo
 * disponível: quem resgata recompensa não cai de posição. O nome exibido vem
 * apenas da projeção pública sanitizada; e-mail, telefone, cidade e handle
 * declarado não existem nesta tela.
 */
export function RankingScreen({ ranking }: { ranking: RankingView }) {
  const unavailable = ranking.entries.state === 'unavailable';
  const entries = ranking.entries.state === 'ok' ? ranking.entries.items : [];
  const podium = entries.slice(0, 3);
  const classification = entries.slice(3);
  const scored = entries.filter((entry) => entry.earnedPoints > 0).length;

  return (
    <>
      <ScreenHeader
        kicker="Ranking"
        title="Ranking por campanha"
        intro={
          ranking.campaignName
            ? `Pontos ganhos em ${ranking.campaignName}. Cada desafio publicado nessa campanha soma na mesma classificação.`
            : 'As campanhas publicadas aparecem aqui para você acompanhar os pontos dos desafios.'
        }
        className={styles.enter}
      />

      {ranking.campaigns.length > 0 ? (
        <nav aria-label="Campanhas do ranking" className={styles.enter}>
          <p className={styles.footNote}>Selecione uma campanha para ver a classificação.</p>
          {ranking.campaigns.map((campaign) => (
            <Link
              key={campaign.id}
              href={`/app/ranking?campanha=${encodeURIComponent(campaign.id)}`}
              className={`${styles.button} ${
                campaign.id === ranking.campaignId ? styles.buttonPrimary : styles.buttonGhost
              }`}
            >
              Campanha: {campaign.name}
            </Link>
          ))}
        </nav>
      ) : null}

      {unavailable ? (
        <UnavailableState what="o ranking" />
      ) : (
        <Card tone="navy" className={`${styles.enter} ${styles.i1}`}>
          <p className={styles.statLabel}>Sua posição</p>
          <p className={styles.statValueInline}>
            <Trophy size={20} aria-hidden="true" />
            {ranking.own?.position ? `${ranking.own.position}º` : '—'}
          </p>
          <p className={styles.statHint}>
            {ranking.own?.position
              ? `${formatPoints(ranking.own.earnedPoints)} pontos ganhos em ${ranking.campaignName ?? 'nenhuma campanha'}.`
              : ranking.own
                ? `Você ganhou ${formatPoints(ranking.own.earnedPoints)} pontos nesta campanha; a posição aparece junto com a classificação.`
                : 'Sem pontos ganhos nesta campanha. Participe de um desafio para entrar no ranking.'}
          </p>
        </Card>
      )}

      {podium.length > 0 ? (
        <Block title="Destaques da campanha" className={`${styles.enter} ${styles.i2}`}>
          {/* A grade se ajusta a quem existe: três colunas para três pessoas, duas
              para duas, e uma só — sem largura fixa deixando um buraco na terceira
              coluna. Um ciclo com pouca gente não vira uma tela pela metade. */}
          <ol
            className={
              podium.length === 1 ? `${styles.podiumRow} ${styles.podiumSolo}` : styles.podiumRow
            }
          >
            {podium.map((entry, index) => (
              <li
                key={entry.displayName + index}
                className={index === 0 ? `${styles.podium} ${styles.podiumFirst}` : styles.podium}
              >
                <span className={styles.podiumPlace}>{entry.position}º</span>
                <span className={styles.podiumName}>{entry.displayName}</span>
                <span className={styles.podiumPoints}>
                  {formatPoints(entry.earnedPoints)} pontos ganhos
                </span>
                {entry.isViewer ? (
                  <span className={`${styles.pill} ${styles.toneNeutral}`}>Você</span>
                ) : null}
              </li>
            ))}
          </ol>
          {entries.length <= 3 ? (
            <p className={styles.footNote}>
              {scored > 0
                ? `Nesta campanha, ${plural(scored, 'pessoa pontuou', 'pessoas pontuaram')} até agora.`
                : 'As primeiras pontuações desta campanha ainda não foram registradas.'}
            </p>
          ) : null}
        </Block>
      ) : null}

      {classification.length > 0 ? (
        <Block title="Classificação" className={`${styles.enter} ${styles.i3}`}>
          <ol className={styles.rankList}>
            {classification.map((entry, index) => (
              <li
                key={entry.displayName + index}
                className={
                  entry.isViewer ? `${styles.rankItem} ${styles.rankItemSelf}` : styles.rankItem
                }
              >
                <span className={styles.rankPosition}>{entry.position}º</span>
                <span className={styles.rankName}>{entry.displayName}</span>
                {entry.isViewer ? (
                  <span className={`${styles.pill} ${styles.toneNeutral}`}>Você</span>
                ) : null}
                <span className={styles.rankPoints}>{formatPoints(entry.earnedPoints)} pontos</span>
              </li>
            ))}
          </ol>
        </Block>
      ) : null}

      {!unavailable && entries.length === 0 && ranking.campaignName ? (
        <Block title="Classificação">
          <RankingEmpty periodLabel={ranking.campaignName} />
        </Block>
      ) : null}

      {entries.length > 0 ? (
        <p className={styles.footNote}>
          O ranking mostra apenas o nome público de cada creator. Nenhum dado de contato é exibido —
          o seu e-mail, telefone e endereço ficam só no seu perfil.
        </p>
      ) : null}

      <MonthlyPrizes />
    </>
  );
}
