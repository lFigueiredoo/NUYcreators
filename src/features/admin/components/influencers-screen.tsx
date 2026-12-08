'use client';

import Image from 'next/image';
import { useActionState, useEffect, useRef, useState } from 'react';
import { CircleCheck, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';

import {
  INFLUENCER_PHOTO_MAX_BYTES,
  INFLUENCER_PHOTO_MAX_LABEL,
  influencerByHandle,
  type Influencer,
} from '@/features/public-landing/influencers';
import appStyles from '@/features/workspace/styles/app.module.css';
import { influencerImageAction, type FormState } from '../services/actions';
import styles from '../styles/admin.module.css';
import roster from '../styles/influencers-organization.module.css';

const EMPTY: FormState = { message: '' };
const IMAGE_TYPES = 'image/jpeg,image/png,image/webp';
const PHOTO_LIMIT_MESSAGE = `Escolha uma foto de até ${INFLUENCER_PHOTO_MAX_LABEL}.`;
type Editor = { kind: 'add' } | { kind: 'replace'; current: Influencer };

export function InfluencersScreen({ influencers }: { influencers: readonly Influencer[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const modal = dialog.current;
    if (editor && modal && !modal.open) modal.showModal();
  }, [editor]);

  function openEditor(next: Editor) {
    setNotice('');
    setEditor(next);
  }

  return (
    <div className={styles.admin}>
      <header className={`${styles.pageHeader} ${roster.heading}`}>
        <div>
          <p className={styles.eyebrow}>Conteúdo público</p>
          <h1>Fotos das influencers</h1>
          <p className={styles.lede}>
            Gerencie as influenciadoras e suas fotos na faixa da página inicial.
          </p>
        </div>
        <button
          type="button"
          className={`${appStyles.button} ${appStyles.buttonPrimary}`}
          onClick={() => openEditor({ kind: 'add' })}
        >
          <Plus size={16} aria-hidden="true" />
          Adicionar influenciadora
        </button>
      </header>
      <div className={roster.notice} role="status" aria-atomic="true">
        {notice}
      </div>
      <div className={`${styles.cardGrid} ${roster.grid}`}>
        {influencers.map((influencer) => (
          <InfluencerCard
            key={influencer.handle}
            influencer={influencer}
            replace={() => openEditor({ kind: 'replace', current: influencer })}
          />
        ))}
      </div>
      <dialog
        ref={dialog}
        className={roster.dialog}
        aria-labelledby="influencer-editor-title"
        onClose={() => setEditor(null)}
      >
        {editor && (
          <InfluencerEditor
            editor={editor}
            close={() => dialog.current?.close()}
            saved={(message) => {
              dialog.current?.close();
              setNotice(message);
            }}
          />
        )}
      </dialog>
    </div>
  );
}

function InfluencerEditor({
  editor,
  close,
  saved,
}: {
  editor: Editor;
  close: () => void;
  saved: (message: string) => void;
}) {
  const [state, action, pending] = useActionState(async (previous: FormState, data: FormData) => {
    const result = await influencerImageAction(previous, data);
    if (result.success) saved(result.message);
    return result;
  }, EMPTY);
  const current = editor.kind === 'replace' ? editor.current : null;

  return (
    <>
      <h2 id="influencer-editor-title">
        {current ? 'Substituir influenciadora' : 'Adicionar influenciadora'}
      </h2>
      <p className={roster.dialogIntro}>
        {current
          ? `A nova influenciadora ocupará a posição de @${current.handle} na página inicial.`
          : 'A nova influenciadora aparecerá no fim da faixa da página inicial.'}
      </p>
      <form action={action} className={roster.editor} onReset={(event) => event.preventDefault()}>
        <input type="hidden" name="intent" value={editor.kind} />
        <input type="hidden" name="handle" value={current?.handle ?? ''} />
        <input type="hidden" name="currentFileId" value={current?.fileId ?? ''} />
        <label className={roster.field}>
          <span>@ do Instagram</span>
          <input
            name="newHandle"
            placeholder="@nome.do.perfil"
            maxLength={31}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </label>
        <label className={roster.field}>
          <span>Foto da influenciadora</span>
          <input
            type="file"
            name="image"
            accept={IMAGE_TYPES}
            onChange={({ currentTarget }) => {
              const tooLarge = (currentTarget.files?.[0]?.size ?? 0) > INFLUENCER_PHOTO_MAX_BYTES;
              currentTarget.setCustomValidity(tooLarge ? PHOTO_LIMIT_MESSAGE : '');
              if (tooLarge) currentTarget.reportValidity();
            }}
            required
          />
          <small>JPG, PNG ou WebP até {INFLUENCER_PHOTO_MAX_LABEL}.</small>
        </label>
        {state.message && !state.success && (
          <p role="alert" className={roster.error}>
            {state.message}
          </p>
        )}
        <div className={roster.editorActions}>
          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={close}
            disabled={pending}
          >
            Cancelar
          </button>
          <button type="submit" className={styles.button} disabled={pending}>
            {pending ? 'Salvando…' : current ? 'Confirmar substituição' : 'Adicionar à landing'}
          </button>
        </div>
      </form>
    </>
  );
}

function InfluencerCard({ influencer, replace }: { influencer: Influencer; replace: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [state, action, pending] = useActionState(async (previous: FormState, data: FormData) => {
    const result = await influencerImageAction(previous, data);
    if (result.success) {
      if (input.current) input.current.value = '';
      setSelected('');
    }
    return result;
  }, EMPTY);

  const defaultPhoto = influencerByHandle(influencer.handle);

  return (
    <article className={styles.card} aria-label={`@${influencer.handle}`}>
      <div className={roster.photo}>
        <Image
          src={influencer.src}
          alt={`Prévia de @${influencer.handle}`}
          fill
          sizes="(max-width: 480px) 100vw, (max-width: 960px) 42vw, 280px"
        />
      </div>
      <div className={`${styles.cardBody} ${roster.cardBody}`}>
        <div className={roster.identity}>
          <h2 translate="no">@{influencer.handle}</h2>
          <span>{influencer.fileId ? 'Foto personalizada' : 'Foto padrão'}</span>
        </div>
        <form action={action} onReset={(event) => event.preventDefault()}>
          <input type="hidden" name="handle" value={influencer.handle} />
          <input type="hidden" name="currentFileId" value={influencer.fileId ?? ''} />
          <input
            ref={input}
            type="file"
            name="image"
            accept={IMAGE_TYPES}
            onChange={({ currentTarget }) => {
              const file = currentTarget.files?.[0];
              if (file && file.size > INFLUENCER_PHOTO_MAX_BYTES) {
                currentTarget.value = '';
                setSelected('');
                setPhotoError(PHOTO_LIMIT_MESSAGE);
                return;
              }
              setPhotoError('');
              setSelected(file?.name ?? '');
            }}
            hidden
          />
          <div className={roster.photoActions}>
            <button
              type="button"
              className={styles.buttonSecondary}
              onClick={() => input.current?.click()}
              disabled={pending}
            >
              <Upload size={15} aria-hidden="true" /> Trocar foto
            </button>
            <button
              type="submit"
              name="intent"
              value="photo"
              className={styles.button}
              disabled={pending || !selected}
            >
              <CircleCheck size={15} aria-hidden="true" /> {pending ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
          {selected && (
            <span className={roster.selected} aria-live="polite">
              {selected}
            </span>
          )}
          {defaultPhoto && (
            <button
              type="submit"
              name="intent"
              value="restore"
              className={roster.restore}
              disabled={!influencer.fileId || pending}
            >
              <Trash2 size={14} aria-hidden="true" /> Restaurar foto padrão
            </button>
          )}
          {photoError && (
            <p role="alert" className={roster.error}>
              {photoError}
            </p>
          )}
          {state.message && (
            <p
              role={state.success ? 'status' : 'alert'}
              className={state.success ? undefined : roster.error}
            >
              {state.message}
            </p>
          )}
        </form>
        <button type="button" className={roster.replace} onClick={replace} disabled={pending}>
          <RefreshCw size={14} aria-hidden="true" /> Substituir influenciadora
        </button>
      </div>
    </article>
  );
}
