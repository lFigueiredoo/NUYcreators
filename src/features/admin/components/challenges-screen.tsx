import Link from 'next/link';
import { Pill } from '@/features/workspace/components/ui/pill';
import { Block, ScreenHeader } from '@/features/workspace/components/ui/screen';
import { EmptyState } from '@/features/workspace/components/ui/state';
import { Tabs } from '@/features/workspace/components/ui/tabs';
import { catalogView, isLive, wallClockValue } from '@/features/workspace/domain/catalog';
import { deadlinePassed, notStarted } from '@/features/workspace/domain/format';
import type { CatalogChallenge, CatalogChallengeDetail } from '@/features/workspace/core';
import type { AdminOutcome } from '../services/console';
import appStyles from '@/features/workspace/styles/app.module.css';
import styles from '../styles/admin.module.css';
import organization from '../styles/challenges-organization.module.css';
import {
  CatalogTransitionForm,
  CatalogArchiveForm,
  ChallengeForm,
  type CatalogChoices,
  type ChallengeFormValues,
} from './admin-forms';
import { stampIn } from './format';
import { AuditList } from './overview-screen';
import { Outcome, StatusPill, Table } from './shared';

/** Filtro do catálogo. `live` é o "no ar" que `join` e `submit` aceitam. */
export const challengeTabs = [
  { id: 'all', label: 'Todos' },
  { id: 'live', label: 'Publicados' },
  { id: 'draft', label: 'Rascunhos' },
  { id: 'closed', label: 'Encerrados' },
  { id: 'archived', label: 'Arquivados' },
] as const;

export type ChallengeTab = (typeof challengeTabs)[number]['id'];

export function parseChallengeTab(value: string | string[] | undefined): ChallengeTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return challengeTabs.find((tab) => tab.id === raw)?.id ?? 'all';
}

const periodViews = {
  scheduled: { label: 'Agendado', tone: 'progress' },
  open: { label: 'Em andamento', tone: 'success' },
  ended: { label: 'Prazo encerrado', tone: 'attention' },
} as const;

function ChallengePeriod({ challenge, now }: { challenge: CatalogChallenge; now: Date }) {
  if (!isLive(challenge.status)) return '—';

  if (deadlinePassed(challenge.endsAt, now)) return <Pill view={periodViews.ended} />;
  if (notStarted(challenge.startsAt, now)) return <Pill view={periodViews.scheduled} />;

  return <Pill view={periodViews.open} />;
}

export function ChallengesScreen({
  status,
  challenges,
}: {
  status: ChallengeTab;
  challenges: AdminOutcome<{ items: CatalogChallenge[] }>;
}) {
  const now = new Date();

  return (
    <div className={styles.stack}>
      <ScreenHeader
        kicker="Administração"
        title="Desafios"
        intro="Confira o estado de publicação e o prazo de cada desafio."
        action={
          <Link
            href="/admin/desafios/novo"
            className={`${appStyles.button} ${appStyles.buttonPrimary}`}
          >
            Novo desafio
          </Link>
        }
      />
      <Tabs
        items={challengeTabs.map((tab) => ({ id: tab.id, label: tab.label }))}
        current={status}
        href={(id) => (id === 'all' ? '/admin/desafios' : `/admin/desafios?estado=${id}`)}
        label="Estado do desafio"
      />
      <Outcome result={challenges} what="a lista de desafios">
        {(value) =>
          value.items.length === 0 ? (
            <EmptyState
              title={status === 'all' ? 'Nenhum desafio cadastrado' : 'Nenhum desafio neste estado'}
              text="Enquanto não houver desafio publicado, a área das creators mostra o vazio dela — nada é preenchido com exemplo."
              action={
                <Link
                  href="/admin/desafios/novo"
                  className={`${appStyles.button} ${appStyles.buttonPrimary}`}
                >
                  Criar o primeiro desafio
                </Link>
              }
            />
          ) : (
            <div className={organization.list}>
              <Table
                caption="Desafios do NUY Creators"
                head={
                  <>
                    <th scope="col">Desafio</th>
                    <th scope="col">Estado</th>
                    <th scope="col">Prazo atual</th>
                    <th scope="col">Janela</th>
                    <th scope="col" className={organization.numeric}>
                      Pontos
                    </th>
                    <th scope="col" className={organization.numeric}>
                      Participantes
                    </th>
                    <th scope="col">Campanha</th>
                    <th scope="col" className={organization.open}>
                      Ficha
                    </th>
                  </>
                }
              >
                {value.items.map((challenge) => {
                  const href = `/admin/desafios/${challenge.challengeId}`;

                  return (
                    <tr key={challenge.challengeId} className={organization.row}>
                      <td className={organization.identity}>
                        <Link href={href} className={styles.tableLink}>
                          {challenge.name}
                        </Link>
                        <span className={organization.slug}>/{challenge.slug}</span>
                      </td>
                      <td>
                        <StatusPill status={challenge.status} />
                      </td>
                      <td className={organization.period}>
                        <ChallengePeriod challenge={challenge} now={now} />
                      </td>
                      <td className={styles.tableNowrap}>
                        {stampIn(challenge.startsAt)}
                        <br />
                        <span className={styles.tableMuted}>até {stampIn(challenge.endsAt)}</span>
                      </td>
                      <td className={organization.numeric}>{challenge.points}</td>
                      <td className={organization.numeric}>
                        {challenge.participantCount}
                        {challenge.participantLimit !== null
                          ? ` / ${challenge.participantLimit}`
                          : ''}
                      </td>
                      <td>
                        {challenge.campaignName || <span className={styles.tableMuted}>—</span>}
                      </td>
                      <td className={organization.open}>
                        <Link href={href} className={organization.openButton}>
                          Abrir
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            </div>
          )
        }
      </Outcome>
      <p className={styles.counter}>
        A lista mostra até 100 desafios por estado, do início mais recente ao mais antigo.
      </p>
    </div>
  );
}

/** Detalhe e edição do desafio: onde a operação publica, encerra e corrige. */
export function ChallengeDetailScreen({
  challenge,
  choices,
  timeZone,
  mediaEnabled,
}: {
  challenge: AdminOutcome<{ item: CatalogChallengeDetail | null }>;
  choices: AdminOutcome<CatalogChoices>;
  timeZone: string;
  mediaEnabled: boolean;
}) {
  return (
    <Outcome result={challenge} what="o desafio">
      {(value) =>
        !value.item ? (
          <EmptyState
            title="Desafio não encontrado"
            text="Ele pode ter sido removido. A lista de desafios continua valendo."
            action={
              <Link
                href="/admin/desafios"
                className={`${appStyles.button} ${appStyles.buttonGhost}`}
              >
                Voltar para a lista
              </Link>
            }
          />
        ) : (
          <ChallengeDetail
            challenge={value.item}
            choices={choices}
            timeZone={timeZone}
            mediaEnabled={mediaEnabled}
          />
        )
      }
    </Outcome>
  );
}

function ChallengeDetail({
  challenge,
  choices,
  timeZone,
  mediaEnabled,
}: {
  challenge: CatalogChallengeDetail;
  choices: AdminOutcome<CatalogChoices>;
  timeZone: string;
  mediaEnabled: boolean;
}) {
  const view = catalogView(challenge.status);
  const values: ChallengeFormValues = {
    challengeId: challenge.challengeId,
    slug: challenge.slug,
    name: challenge.name,
    description: challenge.description,
    platform: challenge.platform,
    startsAt: wallClockValue(challenge.startsAt, timeZone),
    endsAt: wallClockValue(challenge.endsAt, timeZone),
    points: String(challenge.points),
    imageFileId: challenge.imageFileId,
    participantLimit: challenge.participantLimit === null ? '' : String(challenge.participantLimit),
    campaignId: challenge.campaignId,
    productId: challenge.productId,
    hashtags: challenge.hashtags,
    mentions: challenge.mentions,
    version: challenge.version,
    requirements: challenge.requirements.map((requirement) => ({
      type: requirement.type,
      required: requirement.required,
      configJson: requirement.configJson,
    })),
  };

  return (
    <div className={styles.stack}>
      <ScreenHeader
        kicker="Desafio"
        title={challenge.name}
        intro={
          <>
            <code>/{challenge.slug}</code> · versão {challenge.version} · {view.hint}
          </>
        }
        action={
          <div className={styles.actions}>
            <StatusPill status={challenge.status} />
            <Link
              href={`/app/desafios/${challenge.slug}`}
              className={`${appStyles.button} ${appStyles.buttonGhost}`}
            >
              Ver como creator
            </Link>
          </div>
        }
      />

      <div className={styles.cols}>
        <div className={styles.stack}>
          <Block title="Editar">
            <Outcome result={choices} what="os níveis, campanhas e produtos do catálogo">
              {(options) => (
                <ChallengeForm
                  values={values}
                  choices={options}
                  mediaEnabled={mediaEnabled}
                  status={challenge.status}
                />
              )}
            </Outcome>
          </Block>
        </div>

        <div className={styles.stack}>
          <Block title="Estado">
            <p className={styles.formHint}>
              {challenge.status === 'draft'
                ? 'Este desafio é rascunho: nenhuma creator o vê, e nenhuma vê os requisitos dele.'
                : 'Publicado ou encerrado, o desafio é lido pelas creators — e o link acima abre o que elas veem.'}
            </p>
            <CatalogTransitionForm
              kind="challenge"
              id={challenge.challengeId}
              status={challenge.status}
              version={challenge.version}
            />
          </Block>
          <Block title="Excluir do catálogo">
            <CatalogArchiveForm
              kind="challenge"
              id={challenge.challengeId}
              version={challenge.version}
            />
          </Block>

          <Block title="Números">
            <dl className={styles.meta}>
              <div>
                <dt>Participantes</dt>
                <dd>
                  {challenge.participantCount}
                  {challenge.participantLimit !== null
                    ? ` de ${challenge.participantLimit}`
                    : ' (sem limite)'}
                </dd>
              </div>
              <div>
                <dt>Pontos por aprovação</dt>
                <dd>{challenge.points}</dd>
              </div>
              <div>
                <dt>Requisitos</dt>
                <dd>{challenge.requirements.length}</dd>
              </div>
              <div>
                <dt>Última alteração</dt>
                <dd>{stampIn(challenge.updatedAt)}</dd>
              </div>
            </dl>
          </Block>

          <Block title="Histórico">
            <AuditList items={challenge.history} />
          </Block>
        </div>
      </div>
    </div>
  );
}

/** Tela de criação: mesmo formulário, sem valor inicial e sem versão. */
export function NewChallengeScreen({
  choices,
  mediaEnabled,
}: {
  choices: AdminOutcome<CatalogChoices>;
  mediaEnabled: boolean;
}) {
  return (
    <div className={styles.stack}>
      <ScreenHeader
        kicker="Desafio"
        title="Novo desafio"
        intro="Salve como rascunho para revisar depois, ou publique de uma vez. Nada é inventado aqui: cada campo vira exatamente a coluna de mesmo nome."
      />
      <Block title="Dados do desafio">
        <Outcome result={choices} what="os níveis, campanhas e produtos do catálogo">
          {(options) => <ChallengeForm choices={options} mediaEnabled={mediaEnabled} />}
        </Outcome>
      </Block>
      <p className={styles.counter}>
        O formulário grava os campos que o schema já tem, e nada além deles. O identificador é a
        chave pública do desafio: depois de criado, ele não muda.
      </p>
    </div>
  );
}
