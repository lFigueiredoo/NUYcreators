import Link from 'next/link';
import { ArrowRight, Trophy } from 'lucide-react';
import { topFivePrizes } from '@/features/regulation/top-prizes';
import { plural } from '../domain/format';
import { formatPoints } from '../domain/points';
import { rankingScopePhrase } from '../domain/ranking';
import type { RankingCampaign, RankingView } from '../services/ranking';
import { Card } from './ui/card';
import { Block, ScreenHeader } from './ui/screen';
import { EmptyState, UnavailableState } from './ui/state';
import styles from '../styles/app.module.css';

const listFormat = new Intl.ListFormat('pt-BR', { style: 'long', type: 'conjunction' });

/** Só a equipe chega a um desafio encerrado; para a creator ele nem é oferecido. */
const finishedNote = (several: boolean) =>
  `${several ? 'Estes desafios já terminaram' : 'Este desafio já terminou'}: as creators não veem mais este ranking.`;
const PRIVACY_NOTE =
  'O ranking mostra apenas o nome público de cada creator. Nenhum dado de contato é exibido';

function RankingEmpty({ ranking }: { ranking: RankingView }) {
  const month = ranking.scope === 'month';
  return (
    <EmptyState
      icon={<Trophy size={18} />}
      title={
        month
          ? 'O ranking deste ciclo ainda está começando.'
          : 'O ranking deste desafio ainda está começando.'
      }
      text={
        month
          ? `Quando os creators da comunidade pontuarem em ${ranking.periodLabel}, a classificação aparece aqui.`
          : 'Assim que os envios deste desafio forem aprovados, a classificação aparece aqui.'
      }
      action={
        ranking.audience === 'staff' ? undefined : (
          <Link
            href="/app/desafios?aba=available"
            className={`${styles.button} ${styles.buttonPrimary}`}
          >
            Explorar desafios
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        )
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

/** O creator procura o ranking pelo desafio de que participou, não pela campanha. */
function campaignOptionLabel(campaign: RankingCampaign) {
  const suffix = campaign.ended ? ' (encerrado)' : '';
  if (campaign.challenges.length === 0) return `Campanha: ${campaign.name}${suffix}`;
  const label = campaign.challenges.length > 1 ? 'Desafios' : 'Desafio';
  return `${label}: ${campaign.challenges.join(' + ')}${suffix}`;
}

function rankingIntro(ranking: RankingView) {
  if (ranking.scope === 'month')
    return `Classificação de ${ranking.periodLabel}: soma tudo o que foi aprovado no mês, de atividades diárias e desafios. Um novo ciclo começa no dia 1º.`;
  const challenges = listFormat.format(ranking.challenges) || ranking.campaignName;
  const scope =
    ranking.challenges.length > 1
      ? `Pontos ganhos em ${challenges}, da campanha ${ranking.campaignName}.`
      : `Pontos ganhos em ${challenges}.`;
  const finished =
    ranking.audience === 'staff' &&
    ranking.campaigns.some((item) => item.id === ranking.campaignId && item.ended);
  const note = finished ? ` ${finishedNote(ranking.challenges.length > 1)}` : '';
  return `${scope} Eles também contam no ranking geral do mês.${note}`;
}

/**
 * Ranking — geral do mês (padrão) ou do desafio.
 *
 * A régua é sempre pontos GANHOS no recorte (`earnedPoints`) — nunca o saldo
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
  const month = ranking.scope === 'month';
  const phrase = rankingScopePhrase(ranking);
  // A equipe lê a mesma classificação pelo painel: outra base de links, sem o que
  // é da participante (posição própria, premiação, convite para participar).
  const staff = ranking.audience === 'staff';
  const base = staff ? '/admin/ranking' : '/app/ranking';

  return (
    <>
      <ScreenHeader
        kicker={staff ? 'Administração' : 'Ranking'}
        title={
          month
            ? 'Ranking geral do mês'
            : ranking.challenges.length > 1
              ? 'Ranking dos desafios'
              : 'Ranking do desafio'
        }
        intro={rankingIntro(ranking)}
        className={styles.enter}
      />

      {ranking.campaigns.length > 0 ? (
        <nav aria-label="Escolha do ranking" className={`${styles.rankingScopes} ${styles.enter}`}>
          <p className={styles.footNote}>Veja o ranking geral do mês ou o de cada desafio.</p>
          <Link
            href={base}
            aria-current={month ? 'page' : undefined}
            className={`${styles.button} ${month ? styles.buttonPrimary : styles.buttonGhost}`}
          >
            Geral do mês
          </Link>
          {ranking.campaigns.map((campaign) => (
            <Link
              key={campaign.id}
              href={`${base}?campanha=${encodeURIComponent(campaign.id)}`}
              aria-current={campaign.id === ranking.campaignId ? 'page' : undefined}
              className={`${styles.button} ${
                campaign.id === ranking.campaignId ? styles.buttonPrimary : styles.buttonGhost
              }`}
            >
              {campaignOptionLabel(campaign)}
            </Link>
          ))}
        </nav>
      ) : null}

      {unavailable ? (
        <UnavailableState what="o ranking" />
      ) : staff ? null : (
        <Card tone="navy" className={`${styles.enter} ${styles.i1}`}>
          <p className={styles.statLabel}>Sua posição</p>
          <p className={styles.statValueInline}>
            <Trophy size={20} aria-hidden="true" />
            {ranking.own?.position ? `${ranking.own.position}º` : '—'}
          </p>
          <p className={styles.statHint}>
            {ranking.own?.position
              ? `${formatPoints(ranking.own.earnedPoints)} pontos ganhos ${phrase}.`
              : ranking.own
                ? `Você ganhou ${formatPoints(ranking.own.earnedPoints)} pontos ${phrase}; a posição aparece junto com a classificação.`
                : month
                  ? 'Sem pontos aprovados neste mês. Atividades diárias e desafios aprovados entram aqui.'
                  : `Sem pontos ${phrase}. Participe e envie seu conteúdo para entrar no ranking.`}
          </p>
        </Card>
      )}

      {podium.length > 0 ? (
        <Block
          title={month ? 'Destaques do mês' : 'Destaques do desafio'}
          className={`${styles.enter} ${styles.i2}`}
        >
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
                ? `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}, ${plural(scored, 'pessoa pontuou', 'pessoas pontuaram')} até agora.`
                : `As primeiras pontuações ${month ? 'deste mês' : 'deste desafio'} ainda não foram registradas.`}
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

      {!unavailable && entries.length === 0 ? (
        <Block title="Classificação">
          <RankingEmpty ranking={ranking} />
        </Block>
      ) : null}

      {entries.length > 0 ? (
        <p className={styles.footNote}>
          {staff
            ? `${PRIVACY_NOTE}.`
            : `${PRIVACY_NOTE} — o seu e-mail, telefone e endereço ficam só no seu perfil.`}
        </p>
      ) : null}

      {staff ? null : <MonthlyPrizes />}
    </>
  );
}
