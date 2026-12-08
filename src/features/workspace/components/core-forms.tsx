'use client';
import { useActionState, useId, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, LoaderCircle, Mail, MailOpen } from 'lucide-react';
import {
  joinChallengeAction,
  moderateSubmissionAction,
  notificationReadAction,
  notificationsReadAllAction,
  redeemRewardAction,
  submitContentAction,
  updateProfileAction,
  type FormState,
} from '../services/actions';
import { creatorTypeLabel, nicheLabel } from '../domain/labels';
import { latestEligibleBirthDate } from '../../profiles/domain/age';
import { notificationReadTarget } from '../domain/status';
import { MEDIA_MAX_LABEL } from '../domain/media';
import styles from '../styles/app.module.css';

/**
 * Formulários do núcleo operacional.
 *
 * Cada um chama UMA server action, que por sua vez chama UM comando do núcleo.
 * Nada aqui calcula saldo, decide moderação ou inventa estado: a tela envia a
 * intenção e mostra a resposta do servidor — inclusive quando a resposta é uma
 * recusa de negócio ("sem estoque", "vagas preenchidas", "já resgatado").
 *
 * Toda escrita é mediada pelo servidor com a chave de operação: medido em
 * staging que a sessão da usuária leva 401 em `createRow` mesmo com
 * `rowSecurity`. Por isso estes formulários só aparecem quando a operação está
 * configurada — sem ela, as telas informam o estado real em vez de simular.
 */
const EMPTY: FormState = { message: '' };

function ActionMessage({ state, pending }: { state: FormState; pending: boolean }) {
  if (pending)
    return (
      <p
        key="envio"
        className={`${styles.formStatus} ${styles.formBusy}`}
        role="status"
        aria-live="polite"
      >
        <LoaderCircle size={14} className={styles.spin} aria-hidden="true" />
        Enviando…
      </p>
    );
  if (!state.message) return null;
  const error = !state.success;
  return (
    <p
      /* A chave separa envio, erro e sucesso. Sem ela o React reaproveitaria o
         mesmo `<p>` (é o mesmo tipo, na mesma posição) e a entrada só animaria na
         primeira mensagem — a confirmação de "salvo" apareceria seca, que é
         justamente o momento em que a §12 quer o retorno. Nada mora neste nó:
         nenhum campo, nenhum estado, só o recado do servidor. */
      key={error ? 'erro' : 'sucesso'}
      className={`${styles.formStatus} ${error ? styles.formError : styles.formSuccess}`}
      role={error ? 'alert' : 'status'}
      aria-live={error ? 'assertive' : 'polite'}
    >
      {error ? (
        <CircleAlert size={14} aria-hidden="true" />
      ) : (
        <CircleCheck size={14} aria-hidden="true" />
      )}
      {state.message}
    </p>
  );
}

/**
 * Entrar no desafio. Idempotente no servidor: repetir devolve a mesma entrada.
 *
 * `returnTo` é a tela dona do formulário: a confirmação do servidor volta para
 * ELA (via `Flash`), porque este botão desmonta assim que a entrada é gravada.
 */
export function JoinChallengeForm({
  challengeId,
  returnTo,
}: {
  challengeId: string;
  returnTo: string;
}) {
  const [state, action, pending] = useActionState(joinChallengeAction.bind(null, returnTo), EMPTY);
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="challengeId" value={challengeId} />
      <button
        type="submit"
        className={`${styles.button} ${styles.buttonPrimary}`}
        disabled={pending}
      >
        Participar do desafio
      </button>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}

/** Enviar conteúdo: o link é canonizado e o fingerprint bloqueia repetição. */
export function SubmitContentForm({
  challengeId,
  dailyActivityId,
  daily = false,
  returnTo,
  isLive = false,
  revision,
}: {
  challengeId: string;
  dailyActivityId?: string;
  daily?: boolean;
  returnTo: string;
  isLive?: boolean;
  revision?: { submissionId: string; version: number; url: string };
}) {
  const [state, action, pending] = useActionState(submitContentAction.bind(null, returnTo), EMPTY);
  const [url, setUrl] = useState(revision?.url ?? '');
  const urlId = useId();
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="challengeId" value={challengeId} />
      {dailyActivityId ? (
        <input type="hidden" name="dailyActivityId" value={dailyActivityId} />
      ) : null}
      {revision ? (
        <>
          <input type="hidden" name="revisionSubmissionId" value={revision.submissionId} />
          <input type="hidden" name="expectedRevision" value={revision.version} />
        </>
      ) : null}
      <label className={styles.fieldLabel} htmlFor={urlId}>
        {isLive ? 'Link da live' : daily ? 'Link da atividade' : 'Link da publicação'}
      </label>
      <input
        id={urlId}
        className={styles.input}
        name="url"
        type="url"
        inputMode="url"
        placeholder="https://www.instagram.com/p/..."
        maxLength={2048}
        required
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        aria-describedby={`${urlId}-hint`}
      />
      {daily ? (
        <>
          <label className={styles.fieldLabel} htmlFor={`${urlId}-file`}>
            Print ou screenshot
          </label>
          <input
            id={`${urlId}-file`}
            className={styles.input}
            name="file"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
          />
        </>
      ) : null}
      <p id={`${urlId}-hint`} className={styles.statHint}>
        {daily
          ? `O link e o print vão para análise da equipe NUY. Use JPEG, PNG ou WebP de até ${MEDIA_MAX_LABEL}.`
          : 'O link entra na análise da equipe NUY. Um conteúdo por vez por desafio.'}
      </p>
      <button
        type="submit"
        className={`${styles.button} ${styles.buttonPrimary}`}
        disabled={pending}
      >
        {revision ? 'Reenviar para análise' : 'Enviar para análise'}
      </button>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}

/**
 * Resgatar recompensa.
 *
 * A chave de idempotência nasce da INTENÇÃO, não do clique: ela é criada na
 * primeira tentativa e reaproveitada se o botão for apertado de novo enquanto a
 * resposta não chega — duas requisições da mesma intenção resgatam uma vez só.
 * Depois de um resgate concluído, a próxima tentativa é uma intenção nova.
 */
export function RedeemRewardForm({
  rewardId,
  expectedCost,
  returnTo,
}: {
  rewardId: string;
  expectedCost: number;
  returnTo: string;
}) {
  const [state, action, pending] = useActionState(redeemRewardAction.bind(null, returnTo), EMPTY);
  const key = useRef('');
  const field = useRef<HTMLInputElement>(null);
  return (
    <form
      action={action}
      className={styles.form}
      onSubmit={() => {
        if (!key.current || state.success) key.current = crypto.randomUUID();
        if (field.current) field.current.value = key.current;
      }}
    >
      <input type="hidden" name="rewardId" value={rewardId} />
      <input type="hidden" name="expectedCost" value={String(expectedCost)} />
      {/* Preenchido no clique, no cliente: o valor do servidor é vazio e estável. */}
      <input type="hidden" name="idempotencyKey" ref={field} defaultValue="" />
      <button
        type="submit"
        className={`${styles.button} ${styles.buttonPrimary}`}
        disabled={pending}
      >
        Resgatar
      </button>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}

/** Leitura de um aviso: quem grava `readAt` é o servidor, na linha da própria dona. */
export function NotificationReadForm({
  notificationId,
  read,
}: {
  notificationId: string;
  read: boolean;
}) {
  const [state, action, pending] = useActionState(notificationReadAction, EMPTY);
  // O rótulo descreve o DESTINO da ação, e continua existindo por extenso no
  // nome acessível: o ícone é a forma, não o nome.
  const label = read ? 'Marcar como não lida' : 'Marcar como lida';
  return (
    <form action={action} className={styles.formInline}>
      <input type="hidden" name="notificationId" value={notificationId} />
      {/* O campo carrega o estado PEDIDO, não o atual: o rótulo do botão já diz o
          destino. Ver `notificationReadTarget` — ali está o defeito que isto
          conserta e o que ele fazia na tela. */}
      <input type="hidden" name="read" value={notificationReadTarget(read)} />
      {/* Ação de ícone: treze avisos na mesma central davam treze botões de texto,
          e o botão virava o maior elemento de cada aviso. O alvo de toque continua
          folgado (44px) — o que sai é a largura do rótulo, não a área clicável. */}
      <button
        type="submit"
        className={`${styles.button} ${styles.buttonQuiet} ${styles.buttonIcon}`}
        aria-label={label}
        title={label}
        disabled={pending}
      >
        {read ? <MailOpen size={17} aria-hidden="true" /> : <Mail size={17} aria-hidden="true" />}
      </button>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}

/** Marca a central inteira como lida — em uma passada, no servidor. */
export function NotificationsReadAllForm({ unread }: { unread: number }) {
  const [state, action, pending] = useActionState(notificationsReadAllAction, EMPTY);
  if (unread <= 0) return null;
  return (
    <form action={action} className={styles.formInline}>
      <button type="submit" className={`${styles.button} ${styles.buttonGhost}`} disabled={pending}>
        Marcar todas como lidas
      </button>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}

/**
 * Edição do perfil — os mesmos campos do cadastro, já preenchidos.
 *
 * Só os campos editáveis são enviados; saldo, papel e status de conta não
 * existem neste formulário e não são copiados de lugar nenhum.
 */
export function ProfileEditForm({
  initial,
  states,
  niches,
  creatorTypes,
}: {
  initial: {
    name: string;
    phone: string;
    city: string;
    state: string;
    birthDate: string;
    niche: string;
    creatorType: string;
    publicProfile: boolean;
  };
  states: string[];
  niches: string[];
  creatorTypes: string[];
}) {
  const [state, action, pending] = useActionState(updateProfileAction, EMPTY);
  // Campos controlados preservam a edição quando a action devolve uma recusa.
  // O reset automático do React após uma action só alcança campos não controlados.
  const [values, setValues] = useState(initial);
  function set<K extends keyof typeof initial>(field: K, value: (typeof initial)[K]) {
    setValues((current) => ({ ...current, [field]: value }));
  }
  const nameId = useId();
  const phoneId = useId();
  const cityId = useId();
  const stateId = useId();
  const birthId = useId();
  const nicheId = useId();
  const creatorId = useId();
  const publicId = useId();
  return (
    <form action={action} className={styles.form}>
      <div className={styles.formGrid}>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={nameId}>
            Nome
          </label>
          <input
            id={nameId}
            className={styles.input}
            name="name"
            value={values.name}
            onChange={(event) => set('name', event.target.value)}
            autoComplete="name"
            required
            minLength={2}
            maxLength={100}
          />
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={phoneId}>
            Telefone
          </label>
          <input
            id={phoneId}
            className={styles.input}
            name="phone"
            value={values.phone}
            onChange={(event) => set('phone', event.target.value)}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            maxLength={20}
          />
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={cityId}>
            Cidade
          </label>
          <input
            id={cityId}
            className={styles.input}
            name="city"
            value={values.city}
            onChange={(event) => set('city', event.target.value)}
            autoComplete="address-level2"
            required
            minLength={2}
            maxLength={100}
          />
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={stateId}>
            UF
          </label>
          <select
            id={stateId}
            className={styles.input}
            name="state"
            value={values.state}
            onChange={(event) => set('state', event.target.value)}
            autoComplete="address-level1"
          >
            {states.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={birthId}>
            Data de nascimento
          </label>
          <input
            id={birthId}
            className={styles.input}
            name="birthDate"
            type="date"
            value={values.birthDate}
            onChange={(event) => set('birthDate', event.target.value)}
            autoComplete="bday"
            min="1900-01-01"
            max={latestEligibleBirthDate()}
            required
          />
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={nicheId}>
            Seu universo
          </label>
          <select
            id={nicheId}
            className={styles.input}
            name="niche"
            value={values.niche}
            onChange={(event) => set('niche', event.target.value)}
          >
            {niches.map((value) => (
              <option key={value} value={value}>
                {nicheLabel(value)}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor={creatorId}>
            Como você cria
          </label>
          <select
            id={creatorId}
            className={styles.input}
            name="creatorType"
            value={values.creatorType}
            onChange={(event) => set('creatorType', event.target.value)}
          >
            {/* O `value` é o mesmo código de sempre: quem muda é a palavra lida. */}
            {creatorTypes.map((value) => (
              <option key={value} value={value}>
                {creatorTypeLabel(value)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className={styles.formCheck}>
        <input
          id={publicId}
          className={styles.checkbox}
          name="publicProfile"
          type="checkbox"
          checked={values.publicProfile}
          onChange={(event) => set('publicProfile', event.target.checked)}
        />
        <label htmlFor={publicId} className={styles.checkLabel}>
          Exibir meu nome em áreas públicas, como o ranking. Só o nome — nunca e-mail, telefone ou
          endereço.
        </label>
      </div>

      {/* A linha de ações é a mesma do resto do produto: sem ela o botão
          atravessava o cartão inteiro (1080px) e deixava de parecer botão. */}
      <div className={styles.formActions}>
        <button
          type="submit"
          className={`${styles.button} ${styles.buttonPrimary}`}
          disabled={pending}
        >
          Salvar alterações
        </button>
      </div>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}

/**
 * Decisão de moderação.
 *
 * `expectedRevision` viaja no formulário: a equipe decide sobre a revisão que
 * VIU. Se a criadora reenviou no meio, o servidor recusa em vez de aprovar
 * conteúdo que ninguém leu.
 */
export function ModerationDecisionForm({
  submissionId,
  expectedRevision,
}: {
  submissionId: string;
  expectedRevision: number;
}) {
  const [state, action, pending] = useActionState(moderateSubmissionAction, EMPTY);
  const reasonId = useId();
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="expectedRevision" value={String(expectedRevision)} />
      <label className={styles.fieldLabel} htmlFor={reasonId}>
        Motivo (obrigatório para recusar ou pedir revisão)
      </label>
      <input
        id={reasonId}
        className={styles.input}
        name="reason"
        maxLength={2000}
        placeholder="Ex.: ajuste a legenda e reenvie."
      />
      <div className={styles.formActions}>
        <button
          type="submit"
          name="decision"
          value="approve"
          className={`${styles.button} ${styles.buttonPrimary}`}
          disabled={pending}
        >
          Aprovar
        </button>
        <button
          type="submit"
          name="decision"
          value="request_revision"
          className={`${styles.button} ${styles.buttonGhost}`}
          disabled={pending}
        >
          Pedir revisão
        </button>
        <button
          type="submit"
          name="decision"
          value="reject"
          className={`${styles.button} ${styles.buttonQuiet}`}
          disabled={pending}
        >
          Recusar
        </button>
      </div>
      <ActionMessage state={state} pending={pending} />
    </form>
  );
}
