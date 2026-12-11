import 'server-only';
import { Query } from 'node-appwrite';
import { databaseId, listTableRows, operationsConfigured, opsTables } from '@/lib/appwrite/data';
import { isVisibleToCreators } from '../domain/catalog';
import {
  periodKey,
  periodLabel,
  positionOf,
  rankEntries,
  type RankingEntry,
} from '../domain/ranking';
import {
  integer,
  listSession,
  loaded,
  optionalText,
  text,
  unavailable,
  type Document,
  type Loaded,
} from './read';

const SCOPE = 'ranking';
const RANKING_LIMIT = 100;

export type RankingRow = {
  position: number;
  earnedPoints: number;
  /** Nome público da projeção sanitizada; rótulo neutro quando não há. */
  displayName: string;
  isViewer: boolean;
};

/** Campanha com classificação própria: a soma dos desafios publicados nela. */
export type RankingCampaign = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  /** Desafios visíveis à creator que somam nesta classificação. */
  challenges: string[];
};

export type RankingView = {
  /**
   * `month`: ranking geral do ciclo — todos os pontos aprovados no mês, de
   * atividades diárias e de desafios (Regulamento §4.1 e §5). `campaign`:
   * ranking do desafio — só os pontos dos desafios de uma campanha.
   */
  scope: 'month' | 'campaign';
  campaignId: string | null;
  campaignName: string | null;
  /** Desafios da campanha exibida; vazio no ranking do mês. */
  challenges: string[];
  periodKey: string;
  periodLabel: string;
  campaigns: RankingCampaign[];
  entries: Loaded<RankingRow>;
  /** Posição e pontos da própria usuária no recorte; `null` sem entrada. */
  own: { position: number | null; earnedPoints: number } | null;
};

type ScopedEntry = RankingEntry & { campaignId: string | null };

function mapEntry(document: Document): ScopedEntry {
  return {
    id: text(document.$id),
    userId: text(document.userId),
    earnedPoints: integer(document.earnedPoints),
    lastEarnedAt: optionalText(document.lastEarnedAt),
    campaignId: optionalText(document.campaignId),
  };
}

function mapPublic(document: Document) {
  return { userId: text(document.userId), displayName: text(document.displayName) };
}

function isTestAccount(displayName: string) {
  return displayName.toLocaleLowerCase('pt-BR').includes('teste');
}

async function removedCreatorIds(candidates: string[]) {
  const removed = new Set<string>();
  if (!operationsConfigured()) return removed;
  const ids = [...new Set(candidates.filter(Boolean))];
  const tables = opsTables();
  const database = databaseId();
  for (let start = 0; start < ids.length; start += RANKING_LIMIT) {
    const batch = ids.slice(start, start + RANKING_LIMIT);
    const { rows } = await listTableRows(tables, {
      databaseId: database,
      tableId: 'users',
      queries: [
        Query.equal('$id', batch),
        Query.select(['$id', 'status']),
        Query.limit(batch.length),
      ],
    });
    for (const row of rows)
      if (row.status === 'removed' && typeof row.$id === 'string') removed.add(row.$id);
  }
  return removed;
}

/**
 * Campanhas publicadas que têm ao menos um desafio visível à creator — só elas
 * têm classificação. Uma campanha sem desafio (uma duplicata criada por engano,
 * por exemplo) não vira opção de ranking vazia, e um nome repetido deixa de
 * esconder a campanha que de fato pontua.
 */
async function rankingCampaigns(secret: string): Promise<RankingCampaign[]> {
  const campaigns = await listSession(
    secret,
    SCOPE,
    'campaigns',
    (document) => ({
      id: text(document.$id),
      name: text(document.name),
      startsAt: text(document.startsAt),
      endsAt: text(document.endsAt),
    }),
    {
      queries: [Query.equal('status', ['published', 'active']), Query.orderDesc('startsAt')],
      limit: 100,
    },
  );
  if (campaigns.state !== 'ok' || campaigns.items.length === 0) return [];
  const challenges = await listSession(
    secret,
    SCOPE,
    'challenges',
    (document) => ({
      name: text(document.name),
      campaignId: text(document.campaignId),
      status: text(document.status),
    }),
    {
      queries: [
        Query.equal(
          'campaignId',
          campaigns.items.map((campaign) => campaign.id),
        ),
      ],
      limit: 500,
      paged: true,
    },
  );
  if (challenges.state !== 'ok') return [];
  const byCampaign = new Map<string, string[]>();
  for (const challenge of challenges.items) {
    if (!challenge.campaignId || !isVisibleToCreators(challenge.status)) continue;
    byCampaign.set(challenge.campaignId, [
      ...(byCampaign.get(challenge.campaignId) ?? []),
      challenge.name,
    ]);
  }
  return campaigns.items
    .filter((campaign) => byCampaign.has(campaign.id))
    .map((campaign) => ({ ...campaign, challenges: byCampaign.get(campaign.id) ?? [] }));
}

/**
 * Ranking — sempre por pontos GANHOS (`earnedPoints`), nunca pelo saldo:
 * resgatar recompensa não derruba posição (docs/database.md §Pontos).
 *
 * Abre no ranking geral do mês, que soma tudo o que foi aprovado no ciclo —
 * atividades diárias e desafios. Com uma campanha escolhida (`?campanha=`),
 * mostra o ranking do desafio: só os pontos dos desafios daquela campanha.
 *
 * Nomes vêm só de `public_creator_profiles`, a projeção sanitizada aprovada
 * para leitura pública. Nada de `profiles` (PII) entra aqui: nem e-mail, nem
 * telefone, nem cidade, nem handle declarado.
 */
export async function loadRanking(
  secret: string,
  userId: string,
  selectedCampaignId?: string | null,
  now: Date = new Date(),
): Promise<RankingView> {
  const key = periodKey(now);
  const campaigns = await rankingCampaigns(secret);
  const campaign = campaigns.find((item) => item.id === selectedCampaignId) ?? null;
  const view = {
    scope: campaign ? ('campaign' as const) : ('month' as const),
    campaignId: campaign?.id ?? null,
    campaignName: campaign?.name ?? null,
    challenges: campaign?.challenges ?? [],
    periodKey: key,
    periodLabel: periodLabel(key),
    campaigns,
  };
  // O mês conta só linhas mensais: uma linha de campanha gravada no formato
  // antigo (com a chave do mês) é total de campanha, não do mês.
  const scoped = campaign ? Query.equal('campaignId', campaign.id) : Query.equal('periodKey', key);
  const inScope = (entry: ScopedEntry) =>
    campaign ? entry.campaignId === campaign.id : !entry.campaignId;
  const entries = await listSession(secret, SCOPE, 'ranking_entries', mapEntry, {
    queries: [scoped, Query.orderDesc('earnedPoints')],
    limit: RANKING_LIMIT,
  });
  if (entries.state !== 'ok') return { ...view, entries: unavailable<RankingRow>(), own: null };

  const profiles = await listSession(secret, SCOPE, 'public_creator_profiles', mapPublic, {
    queries: [Query.orderAsc('$id')],
    limit: 500,
    paged: true,
  });
  if (profiles.state !== 'ok') return { ...view, entries: unavailable<RankingRow>(), own: null };

  // A ACL da projeção é revogada na exclusão. O status também protege a
  // classificação de uma reconstrução que tenha iniciado antes desse commit.
  const removed = await removedCreatorIds([
    userId,
    ...entries.items.map((entry) => entry.userId),
    ...profiles.items.map((profile) => profile.userId),
  ]).catch(() => null);
  if (!removed) return { ...view, entries: unavailable<RankingRow>(), own: null };

  const names = new Map(
    profiles.items
      .filter((profile) => !removed.has(profile.userId))
      .map((profile) => [profile.userId, profile.displayName.trim()]),
  );
  const pointsByUser = new Map<string, RankingEntry>();
  for (const entry of entries.items) {
    if (
      !inScope(entry) ||
      !entry.userId ||
      removed.has(entry.userId) ||
      isTestAccount(names.get(entry.userId) ?? '') ||
      pointsByUser.has(entry.userId)
    )
      continue;
    pointsByUser.set(entry.userId, entry);
  }
  // Uma janela cheia pode ocultar pontuações abaixo da última linha exibida.
  // Quando ela não está cheia, perfis públicos sem crédito têm zero confirmado.
  if (entries.items.length < RANKING_LIMIT) {
    for (const [userId, name] of names) {
      if (!userId || !name || isTestAccount(name) || pointsByUser.has(userId)) continue;
      pointsByUser.set(userId, {
        id: `zero:${userId}`,
        userId,
        earnedPoints: 0,
        lastEarnedAt: null,
      });
    }
  }
  const ranked = rankEntries([...pointsByUser.values()]);
  const own = positionOf(ranked, userId);
  const foraDaJanela =
    own || removed.has(userId) ? null : ownOutsideWindow(secret, scoped, inScope, userId);

  return {
    ...view,
    entries: loaded(
      ranked.map((entry) => ({
        position: entry.position,
        earnedPoints: entry.earnedPoints,
        displayName: names.get(entry.userId) || 'Creator NUY',
        isViewer: entry.userId === userId,
      })),
    ),
    own: own ? { position: own.position, earnedPoints: own.earnedPoints } : await foraDaJanela,
  };
}

/**
 * Sem entrada no recorte a usuária ainda não pontuou — devolvemos `null`. Se ela
 * tiver entrada fora da janela exibida, mostramos os pontos sem inventar
 * posição: para saber a posição exata seria preciso contar o restante do ciclo.
 * Uma linha por (recorte, usuária) é garantida pelos índices únicos de
 * `ranking_entries`, então `limit: 1` não esconde a linha certa.
 */
async function ownOutsideWindow(
  secret: string,
  scoped: string,
  inScope: (entry: ScopedEntry) => boolean,
  userId: string,
) {
  const result = await listSession(secret, SCOPE, 'ranking_entries', mapEntry, {
    queries: [scoped, Query.equal('userId', userId)],
    limit: 1,
  });
  const entry = result.state === 'ok' ? (result.items.find(inScope) ?? null) : null;
  return entry ? { position: null, earnedPoints: entry.earnedPoints } : null;
}
