import { Permission, Query, Role } from 'node-appwrite';
import {
  createTableRow,
  listTableRows,
  updateTableRow,
  type Row,
} from '../../../lib/appwrite/data/contract';
import { lockCreatorAccount } from '../../accounts/core/account-write';
import { done, failure, requiresStaff, type CoreContext, type CoreResult } from './context';
import { periodKey, rankingPeriodKey, rowId } from './ids';
import { inTransaction } from './transaction';
import { rankingTimeZone } from '../domain/ranking';

/**
 * Reconstrução da projeção de ranking a partir do ledger.
 *
 * O ranking é projeção: quem manda é `point_transactions.rankingDelta`. Este job
 * soma o delta elegível por (período, usuária) e reescreve `ranking_entries`
 * com o valor absoluto — é o caminho de reparo quando a projeção divergir, e a
 * conferência de que ela não divergiu.
 *
 * O período é calculado no fuso do ciclo (`America/Sao_Paulo`), não em UTC: um
 * crédito às 22h de 31 de janeiro em São Paulo é de janeiro, mesmo já sendo
 * fevereiro em UTC. Débito de resgate entra com `rankingDelta` zero e por isso
 * não aparece aqui — gastar pontos não muda conquista (docs/database.md).
 *
 * Um mês explícito reconcilia o ranking mensal, que soma TODOS os créditos
 * elegíveis do mês — com ou sem campanha. Campanhas reúnem o histórico inteiro
 * de seus desafios e são reconciliadas na reconstrução completa.
 */
export type RebuildResult = {
  periods: { periodKey: string; entries: number; earnedPoints: number }[];
  scanned: number;
  /** Mantido no contrato da Function; paginação completa agora sempre devolve `false`. */
  truncated: boolean;
};

const PAGE = 100;

async function removeUnauthorizedRankingNames(
  ctx: CoreContext,
  transactionId: string,
  accounts: Row[],
) {
  const [profiles, publicProfiles] = await Promise.all([
    allRows(ctx, 'profiles', transactionId),
    allRows(ctx, 'public_creator_profiles', transactionId),
  ]);
  const active = new Set(
    accounts
      .filter((row) => row.status === 'active' && row.$id === (row.authUserId ?? row.userId))
      .map((row) => row.$id),
  );
  const consenting = new Set(
    profiles
      .filter(
        (row) => row.publicProfile === true && row.$id === row.userId && row.onboardingCompletedAt,
      )
      .map((row) => row.userId),
  );
  // A inclusão do nome cabe à ação autenticada de perfil. A reconstrução
  // corrige o que foi divulgado sem consentimento, sem copiar nomes privados.
  for (const row of publicProfiles) {
    if (!row.displayName || (active.has(row.userId) && consenting.has(row.userId))) continue;
    await updateTableRow(ctx.tables, {
      databaseId: ctx.databaseId,
      tableId: 'public_creator_profiles',
      rowId: String(row.$id),
      data: { displayName: '' },
      transactionId,
    });
  }
}

/**
 * Percorre a tabela inteira com ordem estável. Não existe “continuação” falsa:
 * a projeção só é chamada reconstruída depois de a fonte e o destino terminarem.
 */
async function allRows(ctx: CoreContext, tableId: string, transactionId: string): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  while (true) {
    const page = await listTableRows(ctx.tables, {
      databaseId: ctx.databaseId,
      tableId,
      queries: [
        Query.orderAsc('$id'),
        Query.limit(PAGE),
        ...(cursor ? [Query.cursorAfter(cursor)] : []),
      ],
      transactionId,
    });
    rows.push(...page.rows);
    if (page.rows.length < PAGE) return rows;
    const next = page.rows.at(-1)?.$id;
    if (typeof next !== 'string' || next === cursor) return rows;
    cursor = next;
  }
}

export async function rebuildRanking(
  ctx: CoreContext,
  input: { period?: string } = {},
): Promise<CoreResult<RebuildResult>> {
  const blocked = requiresStaff<RebuildResult>(ctx, 'manage-catalog');
  if (blocked) return blocked;
  if (input.period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)) return failure('invalid');

  return inTransaction(ctx, async (tx) => {
    const transactionId = tx.transactionId;
    if (!transactionId) throw new Error('rebuild_transaction_missing');
    const totals = new Map<string, Map<string, { points: number; last: string }>>();
    const accounts = await allRows(ctx, 'users', transactionId);
    const existingAccounts = new Map(accounts.map((row) => [row.$id, row]));
    const removed = new Set(
      accounts.filter((row) => row.status === 'removed').map((row) => row.$id),
    );
    if (!input.period) await removeUnauthorizedRankingNames(ctx, transactionId, accounts);
    const ledger = await allRows(ctx, 'point_transactions', transactionId);
    const submissions = await allRows(ctx, 'challenge_submissions', transactionId);
    const submissionCampaigns = new Map<string, string>();
    const challengeIds = [
      ...new Set(
        submissions
          .map((row) => (typeof row.challengeId === 'string' ? row.challengeId : ''))
          .filter(Boolean),
      ),
    ];
    if (challengeIds.length) {
      const challenges = await allRows(ctx, 'challenges', transactionId);
      const campaigns = new Map(
        challenges
          .map(
            (row) =>
              [String(row.$id), typeof row.campaignId === 'string' ? row.campaignId : ''] as const,
          )
          .filter((entry): entry is readonly [string, string] => Boolean(entry[1])),
      );
      for (const submission of submissions) {
        const submissionId = String(submission.$id);
        const campaignId = campaigns.get(String(submission.challengeId));
        if (campaignId) submissionCampaigns.set(submissionId, campaignId);
      }
    }
    for (const row of ledger) {
      const delta = typeof row.rankingDelta === 'number' ? row.rankingDelta : 0;
      if (delta <= 0) continue;
      const createdAt = typeof row.createdAt === 'string' ? new Date(row.createdAt) : null;
      const userId = typeof row.userId === 'string' ? row.userId : '';
      if (!createdAt || Number.isNaN(createdAt.getTime()) || !userId || removed.has(userId))
        continue;
      const key = periodKey(createdAt, rankingTimeZone);
      if (input.period && key !== input.period) continue;
      const campaignId =
        typeof row.campaignId === 'string' && row.campaignId
          ? row.campaignId
          : row.referenceType === 'challenge_submission' && typeof row.referenceId === 'string'
            ? (submissionCampaigns.get(row.referenceId) ?? null)
            : null;
      if (
        campaignId &&
        !input.period &&
        (!row.campaignId || typeof row.campaignId !== 'string') &&
        typeof row.$id === 'string'
      ) {
        await updateTableRow(ctx.tables, {
          databaseId: ctx.databaseId,
          tableId: 'point_transactions',
          rowId: row.$id,
          data: { campaignId },
          transactionId,
        });
      }
      // Mesma regra da projeção ao vivo (`creditPoints`): todo crédito elegível
      // soma no mês; o de campanha soma também na campanha, que só a
      // reconstrução completa reconcilia.
      const scopes = [`period:${key}`];
      if (campaignId && !input.period) scopes.push(`campaign:${campaignId}`);
      const stamp = createdAt.toISOString();
      for (const scope of scopes) {
        const perUser = totals.get(scope) ?? new Map();
        const current = perUser.get(userId) ?? { points: 0, last: '' };
        // A projeção ao vivo atualiza `lastEarnedAt` a cada crédito. O rebuild precisa
        // produzir o MESMO estado a partir do ledger, portanto conserva o mais recente.
        perUser.set(userId, {
          points: current.points + delta,
          last: current.last && current.last > stamp ? current.last : stamp,
        });
        totals.set(scope, perUser);
      }
    }

    const projected = await allRows(ctx, 'ranking_entries', transactionId);
    const existingByPeriod = new Map<string, Row[]>();
    for (const row of projected) {
      if (typeof row.userId === 'string' && removed.has(row.userId)) {
        if (!input.period || (!row.campaignId && row.periodKey === input.period)) {
          await ctx.tables.deleteRow({
            databaseId: ctx.databaseId,
            tableId: 'ranking_entries',
            rowId: String(row.$id),
            transactionId,
          });
        }
        continue;
      }
      const campaignId =
        typeof row.campaignId === 'string' && row.campaignId ? row.campaignId : null;
      const period = typeof row.periodKey === 'string' ? row.periodKey : '';
      if (input.period && campaignId && period === input.period) {
        // O formato antigo reservava o mês da primeira pontuação também para campanhas.
        // Libere a chave mensal sem alterar o total da campanha.
        await updateTableRow(ctx.tables, {
          databaseId: ctx.databaseId,
          tableId: 'ranking_entries',
          rowId: String(row.$id),
          data: { periodKey: rankingPeriodKey(period, campaignId) },
          transactionId,
        });
      }
      if (input.period ? campaignId || period !== input.period : !campaignId && !period) continue;
      const key = campaignId ? `campaign:${campaignId}` : `period:${period}`;
      const entries = existingByPeriod.get(key) ?? [];
      entries.push(row);
      existingByPeriod.set(key, entries);
    }
    // Período explícito também precisa ser reconciliado quando não há nenhum
    // crédito: nesse caso todas as linhas existentes são projeções órfãs.
    const keys = [...new Set([...totals.keys(), ...existingByPeriod.keys()])].sort();
    const periods: RebuildResult['periods'] = [];
    for (const key of keys) {
      const perUser = totals.get(key) ?? new Map<string, { points: number; last: string }>();
      const existing = existingByPeriod.get(key) ?? [];
      const campaignId = key.startsWith('campaign:') ? key.slice('campaign:'.length) : null;
      const period = campaignId ? key : key.slice('period:'.length);
      const scope = campaignId ?? period;
      const existingIds = new Set<string>();
      for (const row of existing) {
        const userId = typeof row.userId === 'string' ? row.userId : '';
        const id = String(row.$id);
        if (perUser.has(userId) && id === rowId('rank', scope, userId)) {
          existingIds.add(id);
          continue;
        }
        // Retira órfãos e duplicatas legadas antes de reservar a chave canônica.
        // O crédito ao vivo continuará a mesma projeção no próximo envio.
        await ctx.tables.deleteRow({
          databaseId: ctx.databaseId,
          tableId: 'ranking_entries',
          rowId: id,
          transactionId,
        });
      }
      for (const [userId, total] of perUser) {
        const id = rowId('rank', scope, userId);
        const data = {
          periodKey: rankingPeriodKey(period, campaignId),
          userId,
          campaignId,
          earnedPoints: total.points,
          lastEarnedAt: total.last,
        };
        if (existingIds.has(id))
          await updateTableRow(ctx.tables, {
            databaseId: ctx.databaseId,
            tableId: 'ranking_entries',
            rowId: id,
            data,
            transactionId,
          });
        else {
          if (existingAccounts.get(userId)?.authUserId === userId) {
            const owner = await lockCreatorAccount(ctx, tx, userId);
            if (owner.status === 'removed' || owner.authUserId !== userId) {
              perUser.delete(userId);
              continue;
            }
          }
          await createTableRow(ctx.tables, {
            databaseId: ctx.databaseId,
            tableId: 'ranking_entries',
            rowId: id,
            data,
            permissions: [Permission.read(Role.users())],
            transactionId,
          });
        }
      }
      periods.push({
        periodKey: period,
        entries: perUser.size,
        earnedPoints: [...perUser.values()].reduce((sum, entry) => sum + entry.points, 0),
      });
    }
    return done({ periods, scanned: ledger.length, truncated: false });
  });
}
