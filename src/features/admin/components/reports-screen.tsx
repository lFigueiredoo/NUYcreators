import { Block, ScreenHeader } from '@/features/workspace/components/ui/screen';
import { Tabs } from '@/features/workspace/components/ui/tabs';
import { submissionView } from '@/features/workspace/domain/status';
import type { ReportSummary } from '@/features/workspace/core';
import type { AdminOutcome } from '../services/console';
import styles from '../styles/admin.module.css';
import organization from '../styles/reports-organization.module.css';
import { dayIn } from './format';
import { Outcome, Table } from './shared';

/**
 * Relatórios.
 *
 * Quatro leituras — números, tendência, estado e pontos — e nenhuma delas decorativa:
 * cada bloco responde a uma pergunta que a equipe faz ("quantas entraram", "está
 * subindo", "o que está parado", "quanto foi distribuído"). Onde a agregação tem
 * teto, a tela mostra "≥" em vez de arredondar para cima: número inventado é pior
 * do que número parcial declarado.
 */
export const reportPeriods = [
  { id: '7', label: '7 dias', days: 7 },
  { id: '30', label: '30 dias', days: 30 },
  { id: '90', label: '90 dias', days: 90 },
  { id: 'all', label: 'Tudo', days: 0 },
] as const;

export type ReportPeriod = (typeof reportPeriods)[number]['id'];

export function parseReportPeriod(value: string | string[] | undefined): ReportPeriod {
  const raw = Array.isArray(value) ? value[0] : value;
  return reportPeriods.find((period) => period.id === raw)?.id ?? '30';
}

export function reportDays(period: ReportPeriod): number {
  return reportPeriods.find((entry) => entry.id === period)?.days ?? 30;
}

function atLeast(value: number, truncated: boolean) {
  return truncated ? `≥ ${value}` : String(value);
}

function percent(value: number | null) {
  if (value === null) return '—';
  return `${Math.round(value * 100)}%`;
}

export function ReportsScreen({
  period,
  report,
}: {
  period: ReportPeriod;
  report: AdminOutcome<ReportSummary>;
}) {
  return (
    <div className={`${styles.stack} ${organization.screen}`}>
      <ScreenHeader
        kicker="Administração"
        title="Relatórios"
        intro="Acompanhe os envios, as participações e os resgates no período selecionado."
      />
      <div className={organization.period}>
        <span aria-hidden="true">Período</span>
        <Tabs
          items={reportPeriods.map((entry) => ({ id: entry.id, label: entry.label }))}
          current={period}
          href={(id) => (id === '30' ? '/admin/relatorios' : `/admin/relatorios?periodo=${id}`)}
          label="Período do relatório"
          className={organization.periodTabs}
        />
      </div>

      <Outcome result={report} what="os números do período">
        {(value) => <ReportDetails value={value} />}
      </Outcome>
    </div>
  );
}

function ReportMetric({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | string;
  hint: string;
}) {
  return (
    <div className={`${styles.kpi} ${organization.metric}`}>
      <p className={styles.kpiLabel}>{label}</p>
      <p className={styles.kpiValue}>{value}</p>
      <p className={styles.kpiHint}>{hint}</p>
    </div>
  );
}

function ReportDetails({ value }: { value: ReportSummary }) {
  const cutoff = value.from ? dayIn(value.from) : '';
  const startedLabel = cutoff ? `Data de início desde ${cutoff}` : 'Desafios no total';
  const sampled = value.submissions.sampleTruncated;

  return (
    <>
      <div className={organization.summary}>
        <section className={organization.group} aria-labelledby="report-period-title">
          <h2 id="report-period-title">Atividade no período</h2>
          <div className={`${organization.cards} ${organization.activityCards}`}>
            <ReportMetric
              label="Envios"
              value={atLeast(value.submissions.inPeriod, sampled)}
              hint="Conteúdos enviados no período"
            />
            <ReportMetric
              label="Creators ativas"
              value={atLeast(value.activeCreators.total, value.activeCreators.sampled)}
              hint="Enviaram conteúdo no período"
            />
            <ReportMetric
              label="Participações"
              value={value.participations.inPeriod}
              hint="Entradas em desafios no período"
            />
            <ReportMetric
              label="Taxa de aprovação"
              value={percent(value.approvalRate)}
              hint={
                sampled
                  ? 'Aprovados entre as decisões lidas'
                  : 'Aprovados ÷ (aprovados + recusados)'
              }
            />
          </div>
        </section>

        <section className={organization.group} aria-labelledby="report-totals-title">
          <h2 id="report-totals-title">Totais do programa</h2>
          <div className={organization.cards}>
            <ReportMetric
              label="Creators cadastradas"
              value={value.creators.total}
              hint={`${value.creators.onboardedInPeriod} no período`}
            />
            <ReportMetric
              label="Desafios publicados"
              value={value.challenges.live}
              hint={
                cutoff
                  ? `${value.challenges.startedInPeriod} com data de início desde ${cutoff}`
                  : `${value.challenges.startedInPeriod} desafios no total`
              }
            />
          </div>
        </section>
      </div>

      <div className={styles.cols}>
        <div className={styles.stack}>
          <Block title="Envios por semana">
            <WeeklyBars weeks={value.weeks} />
            {value.weeks.length ? (
              <p className={styles.formHint}>Da semana mais antiga para a mais recente.</p>
            ) : null}
          </Block>

          <Block title="Envios por estado no período">
            <Table
              caption="Envios do período por estado"
              head={
                <>
                  <th scope="col">Estado</th>
                  <th scope="col" className={organization.quantity}>
                    Envios
                  </th>
                </>
              }
            >
              {(
                [
                  ['pending', value.submissions.pending],
                  ['revision_requested', value.submissions.revisionRequested],
                  ['approved', value.submissions.approved],
                  ['rejected', value.submissions.rejected],
                ] as const
              ).map(([status, count]) => (
                <tr key={status}>
                  <td>{submissionView(status).label}</td>
                  <td className={organization.quantity}>{count}</td>
                </tr>
              ))}
            </Table>
            {sampled ? (
              <p className={styles.counter}>
                O limite de leitura é de 1.000 envios. O total exibido é um mínimo. As contagens por
                estado, a taxa de aprovação e a série semanal usam os registros lidos.
              </p>
            ) : null}
          </Block>
        </div>

        <div className={styles.stack}>
          <Block title="Fila de resgates agora">
            <RedemptionTable
              caption="Resgates ainda em aberto"
              rows={[
                ['Aguardando ação da equipe', value.redemptions.requested],
                ['Em processamento', value.redemptions.processing],
              ]}
            />
            <p className={styles.formHint}>Inclui pedidos de qualquer data.</p>
          </Block>

          <Block title="Resgates do período">
            <RedemptionTable
              caption="Resgates solicitados no período"
              rows={[
                ['Solicitados no período', value.redemptions.inPeriod],
                ['Pedidos do período já entregues', value.redemptions.delivered],
              ]}
            />
          </Block>

          <Block title="Pontos no período">
            <dl className={styles.meta}>
              <div>
                <dt>Concedidos</dt>
                <dd>{atLeast(value.points.granted, value.points.truncated)}</dd>
              </div>
              <div>
                <dt>Resgatados</dt>
                <dd>{atLeast(value.points.redeemed, value.points.truncated)}</dd>
              </div>
            </dl>
            <p className={styles.formHint}>Créditos do período e débitos por resgates.</p>
          </Block>

          <Block title="Desafios">
            <dl className={styles.meta}>
              <div>
                <dt>Publicados</dt>
                <dd>{value.challenges.live}</dd>
              </div>
              <div>
                <dt>{startedLabel}</dt>
                <dd>{value.challenges.startedInPeriod}</dd>
              </div>
              <div>
                <dt>Encerrados no acervo</dt>
                <dd>{value.challenges.closed}</dd>
              </div>
            </dl>
            {cutoff ? (
              <p className={styles.formHint}>A contagem por início inclui datas futuras.</p>
            ) : null}
          </Block>
        </div>
      </div>
    </>
  );
}

function RedemptionTable({ caption, rows }: { caption: string; rows: [string, number][] }) {
  return (
    <Table
      caption={caption}
      head={
        <>
          <th scope="col">Situação</th>
          <th scope="col" className={organization.quantity}>
            Quantidade
          </th>
        </>
      }
    >
      {rows.map(([label, count]) => (
        <tr key={label}>
          <td>{label}</td>
          <td className={organization.quantity}>{count}</td>
        </tr>
      ))}
    </Table>
  );
}

/** Tendência: barra proporcional ao maior valor da série. Zero fica sem barra. */
function WeeklyBars({ weeks }: { weeks: ReportSummary['weeks'] }) {
  const max = weeks.reduce((highest, week) => Math.max(highest, week.submissions), 0);
  if (!weeks.length)
    return <p className={styles.formHint}>Sem série para mostrar neste período.</p>;
  return (
    <div className={styles.bars}>
      {weeks.map((week) => (
        <div key={week.label} className={styles.barRow}>
          <p className={styles.barLabel}>{week.label}</p>
          <div className={styles.barTrack}>
            <div
              className={styles.barFill}
              style={{ width: max > 0 ? `${(week.submissions / max) * 100}%` : '0%' }}
            />
          </div>
          <p className={styles.barValue}>{week.submissions}</p>
        </div>
      ))}
    </div>
  );
}
