import Link from 'next/link';
import { Gift, Inbox, ShoppingBag, Sparkles, UsersRound } from 'lucide-react';
import { Block, ScreenHeader } from '@/features/workspace/components/ui/screen';
import { EmptyState } from '@/features/workspace/components/ui/state';
import type { AuditEntry } from '@/features/workspace/core';
import type { AdminOutcome } from '../services/console';
import appStyles from '@/features/workspace/styles/app.module.css';
import styles from '../styles/admin.module.css';
import organization from '../styles/overview-organization.module.css';
import { auditActionLabel, entityLabel } from './audit';
import { stampIn } from './format';
import { Kpi, Outcome, Table } from './shared';

/**
 * Visão geral.
 *
 * Cinco números do dia a dia (o que está no ar, o que espera decisão, quantas
 * creators existem) com link para a tela que age sobre cada um, e o rastro das
 * últimas ações administrativas. Nada aqui é decorativo: cada bloco leva a um
 * lugar onde a equipe faz alguma coisa.
 */
export function OverviewScreen({
  overview,
  audit,
}: {
  overview: AdminOutcome<Record<string, number>>;
  audit: AdminOutcome<{ items: AuditEntry[] }>;
}) {
  return (
    <div className={`${styles.stack} ${organization.overview}`}>
      <ScreenHeader
        kicker="Administração"
        title="Visão geral"
        intro="Acompanhe o que está no ar e encontre rapidamente o que precisa da equipe."
        className={organization.header}
      />
      <Outcome result={overview} what="os números da operação">
        {(counts) => (
          <>
            <div className={organization.kpis}>
              <Kpi
                label="Submissões pendentes"
                value={counts.submissionsPending}
                hint="Aguardando decisão"
                href="/admin/submissoes?estado=pending"
                icon={Inbox}
                attention
              />
              <Kpi
                label="Resgates pendentes"
                value={counts.redemptionsRequested}
                hint="Solicitados, sem tratamento"
                href="/admin/relatorios"
                icon={ShoppingBag}
                attention
              />
              <Kpi
                label="Desafios publicados"
                value={counts.challengesLive}
                hint="No catálogo"
                href="/admin/desafios?estado=live"
                icon={Sparkles}
              />
              <Kpi
                label="Creators cadastradas"
                value={counts.creators}
                hint="Cadastro concluído"
                href="/admin/creators"
                icon={UsersRound}
              />
              <Kpi
                label="Recompensas ativas"
                value={counts.rewardsLive}
                hint="No catálogo das creators"
                href="/admin/recompensas?estado=live"
                icon={Gift}
              />
            </div>

            <div className={`${styles.cols} ${organization.sections}`}>
              <Block title="O que espera a equipe" className={organization.work}>
                <Table
                  caption="Fila de trabalho da administração"
                  head={
                    <>
                      <th scope="col">Frente</th>
                      <th scope="col" className={`${styles.tableNum} ${organization.count}`}>
                        Abertos
                      </th>
                      <th scope="col" className={organization.action}>
                        Ação
                      </th>
                    </>
                  }
                >
                  <tr>
                    <td>
                      <strong>Envios aguardando decisão</strong>
                    </td>
                    <td className={styles.tableNum}>{counts.submissionsPending}</td>
                    <td className={organization.action}>
                      <Link className={styles.tableLink} href="/admin/submissoes?estado=pending">
                        Moderar
                      </Link>
                    </td>
                  </tr>
                  <tr>
                    <td>Envios com revisão solicitada</td>
                    <td className={styles.tableNum}>{counts.submissionsRevision}</td>
                    <td className={organization.action}>
                      <Link
                        className={styles.tableLink}
                        href="/admin/submissoes?estado=revision_requested"
                      >
                        Ver revisões
                      </Link>
                    </td>
                  </tr>
                  <tr>
                    <td>Resgates solicitados</td>
                    <td className={styles.tableNum}>{counts.redemptionsRequested}</td>
                    <td className={`${styles.tableMuted} ${organization.action}`}>
                      <span aria-hidden="true">—</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Resgates em processamento</td>
                    <td className={styles.tableNum}>{counts.redemptionsProcessing}</td>
                    <td className={`${styles.tableMuted} ${organization.action}`}>
                      <span aria-hidden="true">—</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Desafios em rascunho</td>
                    <td className={styles.tableNum}>{counts.challengesDraft}</td>
                    <td className={organization.action}>
                      <Link className={styles.tableLink} href="/admin/desafios?estado=draft">
                        Revisar
                      </Link>
                    </td>
                  </tr>
                  <tr>
                    <td>Recompensas em rascunho</td>
                    <td className={styles.tableNum}>{counts.rewardsDraft}</td>
                    <td className={organization.action}>
                      <Link className={styles.tableLink} href="/admin/recompensas?estado=draft">
                        Revisar
                      </Link>
                    </td>
                  </tr>
                </Table>
                <p className={`${styles.formHint} ${organization.redemptionNote}`}>
                  A expedição de resgates ainda não tem uma tela própria.
                </p>
              </Block>

              <Block
                title="Últimas ações administrativas"
                link={
                  <Link className={styles.tableLink} href="/admin/relatorios">
                    Relatórios
                  </Link>
                }
              >
                <Outcome result={audit} what="as últimas ações administrativas">
                  {(value) =>
                    value.items.length ? (
                      <ul className={`${styles.timeline} ${organization.timeline}`}>
                        {value.items.map((entry) => (
                          <li key={entry.id} className={styles.timelineItem}>
                            <p className={styles.timelineHead}>{auditActionLabel(entry.action)}</p>
                            <p className={`${styles.timelineMeta} ${organization.eventMeta}`}>
                              <span>
                                {entityLabel(entry.entityType)} · {entry.entityId.slice(0, 12)}
                              </span>
                              <time dateTime={entry.occurredAt}>{stampIn(entry.occurredAt)}</time>
                            </p>
                            {entry.reason ? (
                              <p className={styles.timelineReason}>{entry.reason}</p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyState
                        title="Nenhuma ação registrada ainda"
                        text="Criar, editar, publicar e encerrar aparecem aqui, com quem fez e quando."
                      />
                    )
                  }
                </Outcome>
              </Block>
            </div>
          </>
        )}
      </Outcome>
    </div>
  );
}

/** Esqueleto da visão geral: mesma grade, sem número inventado. */
export function OverviewSkeleton() {
  return (
    <div className={styles.stack} aria-hidden="true">
      <div className={organization.kpis}>
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className={styles.kpi}>
            <div
              className={`${appStyles.skeleton} ${appStyles.skeletonLine}`}
              style={{ width: '60%' }}
            />
            <div
              className={`${appStyles.skeleton} ${appStyles.skeletonLine}`}
              style={{ width: '35%' }}
            />
          </div>
        ))}
      </div>
      <div className={appStyles.card}>
        <div
          className={`${appStyles.skeleton} ${appStyles.skeletonLine}`}
          style={{ width: '30%' }}
        />
        <div className={`${appStyles.skeleton} ${appStyles.skeletonLine}`} />
        <div
          className={`${appStyles.skeleton} ${appStyles.skeletonLine}`}
          style={{ width: '70%' }}
        />
      </div>
    </div>
  );
}

/** Tabela de auditoria completa, usada nos detalhes (desafio, recompensa). */
export function AuditList({ items }: { items: AuditEntry[] }) {
  if (!items.length)
    return (
      <EmptyState
        title="Sem histórico para este registro"
        text="As ações desta rodada em diante aparecem aqui, com autor e motivo."
      />
    );
  return (
    <Table
      caption="Histórico de ações administrativas do registro"
      head={
        <>
          <th>Ação</th>
          <th>Quando</th>
          <th>Motivo</th>
        </>
      }
    >
      {items.map((entry) => (
        <tr key={entry.id}>
          <td>
            {auditActionLabel(entry.action)}
            {entry.correlationId ? (
              <span className={styles.tableMuted}> · {entry.correlationId.slice(0, 8)}</span>
            ) : null}
          </td>
          <td className={styles.tableNowrap}>{stampIn(entry.occurredAt)}</td>
          <td>{entry.reason || <span className={styles.tableMuted}>—</span>}</td>
        </tr>
      ))}
    </Table>
  );
}
