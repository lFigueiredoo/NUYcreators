import 'server-only';
import { Query } from 'node-appwrite';
import { databaseId, listTableRows, operationsConfigured, opsTables } from '@/lib/appwrite/data';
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

export type RankingView = {
  campaignId: string | null;
  campaignName: string | null;
  periodKey: string;
  periodLabel: string;
  campaigns: Array<{ id: string; name: string; startsAt: string; endsAt: string }>;
  entries: Loaded<RankingRow>;
  /** Posição e pontos da própria usuária no ciclo; `null` sem entrada. */
  own: { position: number | null; earnedPoints: number } | null;
};

function mapEntry(document: Document): RankingEntry {
  return {
    id: text(document.$id),
    userId: text(document.userId),
    earnedPoints: integer(document.earnedPoints),
    lastEarnedAt: optionalText(document.lastEarnedAt),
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
 * Ranking do ciclo — sempre por pontos GANHOS no período (`earnedPoints`), nunca
 * pelo saldo: resgatar recompensa não derruba posição (docs/database.md §Pontos).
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
  const options = campaigns.state === 'ok' ? campaigns.items : [];
  const campaign = options.find((item) => item.id === selectedCampaignId) ?? options[0] ?? null;
  const key = periodKey(now);
  if (!campaign)
    return {
      campaignId: null,
      campaignName: null,
      periodKey: key,
      periodLabel: periodLabel(key),
      campaigns: [],
      entries: campaigns.state === 'ok' ? loaded([]) : unavailable<RankingRow>(),
      own: null,
    };
  const entries = await listSession(secret, SCOPE, 'ranking_entries', mapEntry, {
    queries: [Query.equal('campaignId', campaign.id), Query.orderDesc('earnedPoints')],
    limit: RANKING_LIMIT,
  });
  if (entries.state !== 'ok')
    return {
      periodKey: key,
      periodLabel: periodLabel(key),
      campaignId: campaign.id,
      campaignName: campaign.name,
      campaigns: options,
      entries: unavailable<RankingRow>(),
      own: null,
    };

  const profiles = await listSession(secret, SCOPE, 'public_creator_profiles', mapPublic, {
    queries: [Query.orderAsc('$id')],
    limit: 500,
    paged: true,
  });
  if (profiles.state !== 'ok')
    return {
      periodKey: key,
      periodLabel: periodLabel(key),
      campaignId: campaign.id,
      campaignName: campaign.name,
      campaigns: options,
      entries: unavailable<RankingRow>(),
      own: null,
    };

  // A ACL da projeção é revogada na exclusão. O status também protege a
  // classificação de uma reconstrução que tenha iniciado antes desse commit.
  const removed = await removedCreatorIds([
    userId,
    ...entries.items.map((entry) => entry.userId),
    ...profiles.items.map((profile) => profile.userId),
  ]).catch(() => null);
  if (!removed)
    return {
      periodKey: key,
      periodLabel: periodLabel(key),
      campaignId: campaign.id,
      campaignName: campaign.name,
      campaigns: options,
      entries: unavailable<RankingRow>(),
      own: null,
    };

  const names = new Map(
    profiles.items
      .filter((profile) => !removed.has(profile.userId))
      .map((profile) => [profile.userId, profile.displayName.trim()]),
  );
  const pointsByUser = new Map<string, RankingEntry>();
  for (const entry of entries.items) {
    if (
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
    own || removed.has(userId) ? null : ownOutsideWindow(secret, campaign.id, userId);

  return {
    periodKey: key,
    periodLabel: periodLabel(key),
    campaignId: campaign.id,
    campaignName: campaign.name,
    campaigns: options,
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
 * Sem entrada no ciclo a usuária ainda não pontuou — devolvemos `null`. Se ela
 * tiver entrada fora da janela exibida, mostramos os pontos sem inventar
 * posição: para saber a posição exata seria preciso contar o restante do ciclo.
 */
async function ownOutsideWindow(secret: string, campaignId: string, userId: string) {
  const result = await listSession(secret, SCOPE, 'ranking_entries', mapEntry, {
    queries: [Query.equal('campaignId', campaignId), Query.equal('userId', userId)],
    limit: 1,
  });
  const entry = result.state === 'ok' ? (result.items[0] ?? null) : null;
  return entry ? { position: null, earnedPoints: entry.earnedPoints } : null;
}
