'use client';

import { useActionState } from 'react';
import type { AdminDailyActivity } from '@/features/workspace/core';
import type { AdminOutcome } from '../services/console';
import { Block, ScreenHeader } from '@/features/workspace/components/ui/screen';
import appStyles from '@/features/workspace/styles/app.module.css';
import styles from '../styles/admin.module.css';
import layout from '../styles/daily-activities.module.css';

export type DailyActivityFormState = { message: string; success?: boolean; formKey?: string };
type SaveAction = (
  previous: DailyActivityFormState,
  formData: FormData,
) => Promise<DailyActivityFormState>;

function ActivityFields({
  item,
  editing = false,
}: {
  item?: AdminDailyActivity;
  editing?: boolean;
}) {
  return (
    <>
      {item ? (
        <>
          <input type="hidden" name="activityId" value={item.activityId} />
          <input type="hidden" name="expectedVersion" value={item.version} />
        </>
      ) : null}
      <div className={styles.dailyFormGrid}>
        <label className={styles.dailyField}>
          <span>Nome da atividade</span>
          <input
            name="name"
            required
            maxLength={255}
            defaultValue={item?.name}
            placeholder="Ex.: Reel mostrando o produto"
          />
          <small>Um nome curto que a creator entenda de primeira.</small>
        </label>
        <label className={styles.dailyField}>
          <span>Plataforma</span>
          <input
            name="platform"
            required
            maxLength={255}
            defaultValue={item?.platform}
            placeholder="Instagram, TikTok ou Shopee"
          />
        </label>
        <label className={styles.dailyField}>
          <span>Formato ou ação</span>
          <input
            name="format"
            required
            maxLength={255}
            defaultValue={item?.format}
            placeholder="Ex.: Reel, story ou live"
          />
        </label>
        <label className={styles.dailyField}>
          <span>Pontos por envio</span>
          <input
            name="points"
            required
            type="number"
            min="0"
            max="2147483647"
            defaultValue={item?.points ?? 10}
          />
          <small>Entram no ranking depois da aprovação.</small>
        </label>
        <label className={styles.dailyField}>
          <span>Limite por dia</span>
          <input
            name="dailyLimit"
            required
            type="number"
            min="1"
            max="2147483647"
            defaultValue={item?.dailyLimit ?? 1}
          />
        </label>
      </div>
      <label className={`${styles.dailyField} ${styles.dailyFieldFull}`}>
        <span>O que precisa aparecer</span>
        <textarea
          name="rules"
          required
          maxLength={5000}
          defaultValue={item?.rules}
          placeholder="Explique em uma frase o que a creator precisa mostrar ou fazer."
        />
        <small>Essa orientação aparece antes do envio do link e do print.</small>
      </label>
      <label className={styles.dailyToggle}>
        <input name="active" type="checkbox" defaultChecked={item?.active ?? true} />
        <span>
          <strong>
            {editing ? 'Atividade disponível para creators' : 'Publicar assim que salvar'}
          </strong>
          <small>
            {editing
              ? 'Desmarque para pausar novos envios sem apagar o histórico.'
              : 'Você pode pausar depois sem perder os envios já recebidos.'}
          </small>
        </span>
      </label>
    </>
  );
}

function ActivityForm({ item, save }: { item?: AdminDailyActivity; save: SaveAction }) {
  const [state, action, pending] = useActionState(save, { message: '' });
  return (
    <form action={action} className={styles.dailyForm} onReset={(event) => event.preventDefault()}>
      <ActivityFields key={item?.version ?? state.formKey} item={item} editing={Boolean(item)} />
      <div className={styles.actions}>
        <button
          type="submit"
          className={`${appStyles.button} ${appStyles.buttonPrimary}`}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? 'Salvando…' : item ? 'Salvar alterações' : 'Criar atividade'}
        </button>
        {!item && (
          <span className={styles.dailyFormHint}>
            Para mudar uma atividade já cadastrada, use Editar na lista.
          </span>
        )}
      </div>
      {state.message && (
        <p
          className={`${appStyles.formStatus} ${state.success ? appStyles.formSuccess : appStyles.formError}`}
          role={state.success ? 'status' : 'alert'}
        >
          {state.message}
        </p>
      )}
    </form>
  );
}

export function DailyActivitiesScreen({
  result,
  save,
}: {
  result: AdminOutcome<{ items: AdminDailyActivity[] }>;
  save: SaveAction;
}) {
  const items = result.ok ? result.value.items : [];
  const activeCount = items.filter((item) => item.active).length;
  const pausedCount = items.length - activeCount;
  return (
    <div className={styles.stack}>
      <ScreenHeader
        kicker="Administração"
        title="Atividades diárias"
        intro="Crie tarefas simples para a comunidade enviar todos os dias. A equipe aprova cada envio antes de liberar os pontos."
        action={
          <a href="#criar-atividade" className={`${appStyles.button} ${appStyles.buttonPrimary}`}>
            Criar atividade
          </a>
        }
      />
      {result.ok ? (
        <ul className={layout.overview} aria-label="Resumo das atividades">
          <li>
            <strong>{activeCount}</strong> ativas
          </li>
          <li>
            <strong>{pausedCount}</strong> pausadas
          </li>
          <li>
            <strong>{items.length}</strong> no total
          </li>
        </ul>
      ) : null}
      <Block title="Atividades cadastradas">
        {!result.ok ? (
          <p className={styles.dailyError} role="alert">
            {result.message}
          </p>
        ) : items.length === 0 ? (
          <div className={styles.dailyEmpty}>
            <strong>Nenhuma atividade criada ainda</strong>
            <p>Use o formulário abaixo para cadastrar a primeira atividade.</p>
          </div>
        ) : (
          <div className={layout.list}>
            <div className={layout.columns} aria-hidden="true">
              <span>Atividade</span>
              <span>Plataforma</span>
              <span>Estado</span>
              <span>Pontos / envio</span>
              <span>Limite diário</span>
            </div>
            {items.map((item) => (
              <details key={item.activityId} className={layout.item}>
                <summary className={layout.summary}>
                  <span className={`${styles.dailyItemTitle} ${layout.title}`}>
                    <strong>{item.name}</strong>
                    <small>{item.format}</small>
                  </span>
                  <span className={layout.platform}>{item.platform}</span>
                  <span
                    className={`${styles.dailyStatus} ${layout.state} ${item.active ? styles.dailyStatusActive : styles.dailyStatusPaused}`}
                  >
                    {item.active ? 'Ativa' : 'Pausada'}
                  </span>
                  <span className={`${styles.dailyItemPoints} ${layout.points}`}>
                    <strong>{item.points}</strong>
                    <small>pontos / envio</small>
                  </span>
                  <span className={layout.limit}>
                    até {item.dailyLimit} {item.dailyLimit === 1 ? 'envio' : 'envios'}
                    <span className={layout.perDay}> por dia</span>
                  </span>
                  <span className={layout.edit} aria-hidden="true">
                    <span>Editar</span>
                    <span>Recolher</span>
                  </span>
                </summary>
                <div className={styles.dailyEditPanel}>
                  <p className={styles.dailyEditIntro}>
                    Ajuste os dados abaixo. Pausar não remove o histórico de envios.
                  </p>
                  <ActivityForm item={item} save={save} />
                </div>
              </details>
            ))}
          </div>
        )}
      </Block>
      <div id="criar-atividade" className={layout.createSection} tabIndex={-1}>
        <Block title="Criar atividade">
          <ActivityForm save={save} />
        </Block>
      </div>
    </div>
  );
}
