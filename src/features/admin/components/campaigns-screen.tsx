import Link from 'next/link';
import { Block, ScreenHeader } from '@/features/workspace/components/ui/screen';
import { EmptyState } from '@/features/workspace/components/ui/state';
import { wallClockValue } from '@/features/workspace/domain/catalog';
import type { CatalogCampaign } from '@/features/workspace/core';
import type { AdminOutcome } from '../services/console';
import appStyles from '@/features/workspace/styles/app.module.css';
import styles from '../styles/admin.module.css';
import organization from '../styles/catalog-organization.module.css';
import { CampaignForm, CatalogArchiveForm, type CampaignFormValues } from './admin-forms';
import { stampIn } from './format';
import { Outcome, StatusPill, Table } from './shared';

export function CampaignsScreen({
  campaigns,
  editing,
  timeZone,
}: {
  campaigns: AdminOutcome<{ items: CatalogCampaign[] }>;
  editing: string;
  timeZone: string;
}) {
  return (
    <div className={styles.stack}>
      <ScreenHeader
        kicker="Administração"
        title="Campanhas"
        intro="Organize os desafios por campanha e acompanhe seus períodos."
      />

      <Outcome result={campaigns} what="a lista de campanhas">
        {({ items }) => (
          <div className={organization.campaignColumns}>
            <section className={organization.catalogTable} aria-labelledby="campaign-list-title">
              <div className={organization.listHeader}>
                <h2 id="campaign-list-title">Campanhas cadastradas</h2>
                {items.length > 0 ? (
                  <span className={organization.listCount}>
                    {items.length} {items.length === 1 ? 'campanha exibida' : 'campanhas exibidas'}
                  </span>
                ) : null}
              </div>
              {items.length === 0 ? (
                <EmptyState
                  title="Nenhuma campanha cadastrada"
                  text="Crie uma campanha para agrupar desafios e acompanhar o período."
                />
              ) : (
                <Table
                  caption="Campanhas cadastradas"
                  head={
                    <>
                      <th scope="col">Campanha</th>
                      <th scope="col">Estado</th>
                      <th scope="col" className={organization.number}>
                        Desafios
                      </th>
                      <th scope="col" className={organization.action}>
                        Ações
                      </th>
                    </>
                  }
                >
                  {items.map((campaign) => {
                    const selected = campaign.campaignId === editing;
                    return (
                      <tr
                        key={campaign.campaignId}
                        className={selected ? organization.selectedRow : undefined}
                      >
                        <td className={organization.item}>
                          <strong>{campaign.name}</strong>
                          {campaign.description ? (
                            <small className={organization.itemDetail}>
                              {campaign.description}
                            </small>
                          ) : null}
                          <span className={`${organization.itemDetail} ${organization.period}`}>
                            {stampIn(campaign.startsAt)} até {stampIn(campaign.endsAt)}
                          </span>
                        </td>
                        <td>
                          <StatusPill status={campaign.status} />
                        </td>
                        <td className={organization.number}>{campaign.challenges}</td>
                        <td className={organization.action}>
                          <div className={organization.campaignActions}>
                            <Link
                              href={`/admin/campanhas?editar=${campaign.campaignId}`}
                              className={organization.actionButton}
                              aria-current={selected ? 'true' : undefined}
                            >
                              Editar
                            </Link>
                            <CatalogArchiveForm kind="campaign" id={campaign.campaignId} compact />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </Table>
              )}
              <p className={organization.listNote}>
                A campanha agrupa desafios para a equipe. A pontuação segue as regras de cada
                desafio.
                {items.length > 0 ? (
                  <> A contagem é feita sobre a lista dos 100 desafios mais recentes do catálogo.</>
                ) : null}
              </p>
            </section>
            <CampaignEditor campaigns={items} editing={editing} timeZone={timeZone} />
          </div>
        )}
      </Outcome>
    </div>
  );
}

/** Criar, ou editar a campanha escolhida na lista. Mesmo formulário, mesma ação. */
function CampaignEditor({
  campaigns,
  editing,
  timeZone,
}: {
  campaigns: CatalogCampaign[];
  editing: string;
  timeZone: string;
}) {
  const current = editing
    ? (campaigns.find((campaign) => campaign.campaignId === editing) ?? null)
    : null;

  if (editing && !current)
    return (
      <Block title="Editar campanha" className={organization.campaignEditor}>
        <p className={styles.formHint}>
          A campanha <code>{editing}</code> não está na lista carregada — ela pode ter sido
          removida, ou estar fora dos 100 registros mais recentes.
        </p>
        <Link href="/admin/campanhas" className={`${appStyles.button} ${appStyles.buttonGhost}`}>
          Fechar
        </Link>
      </Block>
    );

  const values: CampaignFormValues | undefined = current
    ? {
        campaignId: current.campaignId,
        name: current.name,
        description: current.description,
        startsAt: wallClockValue(current.startsAt, timeZone),
        endsAt: wallClockValue(current.endsAt, timeZone),
        status: current.status as CampaignFormValues['status'],
      }
    : undefined;

  return (
    <Block
      title={current ? 'Editar campanha' : 'Nova campanha'}
      className={organization.campaignEditor}
    >
      {current ? (
        <div className={styles.editorIntro}>
          <strong>{current.name}</strong>
          <span>
            Atualize os dados da campanha. Os desafios e o histórico de pontos permanecem vinculados
            a ela.
          </span>
        </div>
      ) : null}
      <CampaignForm key={current?.campaignId ?? 'new'} values={values} />
      {current ? (
        <Link href="/admin/campanhas" className={styles.tableLink}>
          Cancelar edição
        </Link>
      ) : null}
    </Block>
  );
}
