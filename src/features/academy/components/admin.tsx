import Link from 'next/link';
import { ArrowRight, BookOpen, FolderOpen, MessageCircle, Plus, ShieldCheck } from 'lucide-react';
import {
  academyDateLabel,
  academyModerationTransitions,
  type AcademyCategory,
  type AcademyCommentStatus,
  type AcademyCourse,
  type AcademyLoad,
  type AcademyModerationComment,
  type AcademyPage,
  type AcademyProgressSummary,
  type AcademyReport,
} from '../domain';
import styles from '../academy.module.css';
import adminStyles from './admin-academy.module.css';
import { AcademyNotice } from './creator';
import { AcademyModerationControls } from './moderation-controls';
import { AcademyCategoryForm } from './category-controls';

const moderationStatusLabel: Record<AcademyCommentStatus, string> = {
  pending: 'Aguardando aprovação',
  visible: 'Visível',
  hidden: 'Oculto',
  rejected: 'Rejeitado',
  unknown: 'Status desconhecido',
};

const courseStates = {
  draft: { label: 'Rascunho', count: 'Rascunhos nesta página' },
  published: { label: 'Publicado', count: 'Publicados nesta página' },
  archived: { label: 'Arquivado', count: 'Arquivados nesta página' },
} as const;

export function AdminAcademyHome({
  courses,
  enabled = false,
}: {
  courses: AcademyPage<AcademyCourse>;
  enabled?: boolean;
}) {
  const counts = { draft: 0, published: 0, archived: 0 };
  for (const course of courses.items) counts[course.status]++;
  return (
    <div className={`${styles.page} ${adminStyles.page}`}>
      <div className={styles.sectionHead}>
        <div>
          <p className={styles.eyebrow}>Conteúdo e comunidade</p>
          <h1>Academia NUY</h1>
          <p>Gerencie os treinamentos e as categorias da Academia.</p>
        </div>
        <div className={styles.editorActions}>
          <Link
            className={`${styles.button} ${styles.buttonSecondary}`}
            href="/admin/academia/categorias"
          >
            Categorias
          </Link>
          <Link className={styles.button} href="/admin/academia/novo">
            <Plus size={17} aria-hidden="true" /> Novo treinamento
          </Link>
        </div>
      </div>
      {!enabled ? (
        <AcademyNotice text="A gestão será ativada após a migração aprovada e os controles de acesso." />
      ) : null}
      <dl className={adminStyles.courseStats} aria-label="Estados dos treinamentos">
        {(['draft', 'published', 'archived'] as const).map((status) => (
          <div className={adminStyles.courseStat} key={status}>
            <dt>{courseStates[status].count}</dt>
            <dd>{courses.state === 'ok' ? counts[status] : '—'}</dd>
          </div>
        ))}
      </dl>
      <section className={adminStyles.section} aria-labelledby="academy-training-title">
        <h2 id="academy-training-title">Treinamentos</h2>
        {courses.items.length ? (
          <div className={adminStyles.courses}>
            <div className={adminStyles.courseCaptions} aria-hidden="true">
              <span>Treinamento</span>
              <span>Estado</span>
              <span>Ação</span>
            </div>
            <ul className={adminStyles.courseList}>
              {courses.items.map((course) => (
                <li key={course.id}>
                  <Link
                    className={adminStyles.courseRow}
                    href={`/admin/academia/${encodeURIComponent(course.id)}`}
                  >
                    <div className={adminStyles.courseIdentity}>
                      <span className={adminStyles.courseIcon}>
                        <BookOpen size={20} aria-hidden="true" />
                      </span>
                      <div className={adminStyles.courseCopy}>
                        <h3>{course.title}</h3>
                        {course.summary ? <p>{course.summary}</p> : null}
                      </div>
                    </div>
                    <span className={adminStyles.courseStatus} data-status={course.status}>
                      {courseStates[course.status].label}
                    </span>
                    <span className={adminStyles.courseEdit}>
                      Editar treinamento <ArrowRight size={15} aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className={styles.empty}>
            <FolderOpen size={27} aria-hidden="true" />
            <h3>
              {courses.state === 'unavailable'
                ? 'Não foi possível ler os treinamentos'
                : 'Nenhum treinamento cadastrado'}
            </h3>
            <p>
              {enabled
                ? 'Abra o editor para criar o primeiro treinamento.'
                : 'Abra o editor para revisar campos, módulos, aulas e a prévia. Nenhum dado será salvo antes da ativação segura.'}
            </p>
            <Link className={styles.button} href="/admin/academia/novo">
              Abrir editor
            </Link>
          </div>
        )}
      </section>
      {courses.state === 'ok' && (courses.page > 1 || courses.hasNext) ? (
        <nav className={styles.pagination} aria-label="Páginas dos treinamentos">
          {courses.page > 1 ? (
            <Link href={`/admin/academia?pagina=${courses.page - 1}`}>Página anterior</Link>
          ) : (
            <span />
          )}
          <span>Página {courses.page}</span>
          {courses.hasNext ? (
            <Link href={`/admin/academia?pagina=${courses.page + 1}`}>Próxima página</Link>
          ) : null}
        </nav>
      ) : null}
      <div className={adminStyles.utilities}>
        <section className={adminStyles.utility}>
          <h2>
            <MessageCircle size={19} aria-hidden="true" /> Comunidade e moderação
          </h2>
          <Link
            className={`${styles.button} ${styles.buttonSecondary}`}
            href="/admin/academia/comentarios"
          >
            Abrir fila de moderação
          </Link>
        </section>
        <section className={adminStyles.utility}>
          <h2>
            <ShieldCheck size={19} aria-hidden="true" /> Progresso
          </h2>
          <Link
            className={`${styles.button} ${styles.buttonSecondary}`}
            href="/admin/academia/progresso"
          >
            Consultar progresso
          </Link>
        </section>
      </div>
    </div>
  );
}

export function AdminAcademyCategories({
  categories,
  enabled = false,
}: {
  categories: AcademyLoad<AcademyCategory>;
  enabled?: boolean;
}) {
  return (
    <div className={styles.page}>
      <div className={styles.sectionHead}>
        <div>
          <p className={styles.eyebrow}>Organização do catálogo</p>
          <h1>Categorias</h1>
          <p>Os temas ajudam a creator a encontrar o próximo treinamento.</p>
        </div>
        <Link className={`${styles.button} ${styles.buttonSecondary}`} href="/admin/academia">
          Voltar à Academia
        </Link>
      </div>
      {!enabled ? (
        <AcademyNotice text="Categorias serão habilitadas após a migração aprovada." />
      ) : null}
      <div className={styles.detailGrid}>
        <section className={styles.panel}>
          <h2>Categorias cadastradas</h2>
          {categories.items.length ? (
            <ul className={styles.list}>
              {categories.items.map((item) => (
                <li className={styles.listItem} key={item.id}>
                  <h3>{item.name}</h3>
                  <p className={styles.muted}>
                    {item.slug} · ordem {item.order} · {item.active ? 'ativa' : 'inativa'}
                  </p>
                  <AcademyCategoryForm category={item} enabled={enabled} />
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {categories.state === 'unavailable'
                ? 'Não foi possível ler as categorias.'
                : 'Nenhuma categoria cadastrada.'}
            </p>
          )}
        </section>
        <section className={styles.panel}>
          <h2>Nova categoria</h2>
          <AcademyCategoryForm enabled={enabled} />
        </section>
      </div>
    </div>
  );
}

type ModerationEntry = {
  comment: AcademyModerationComment;
  related: AcademyReport[];
  needsAttention: boolean;
};

export function AdminAcademyComments({
  comments,
  reports,
  enabled = false,
}: {
  comments: AcademyPage<AcademyModerationComment>;
  reports: AcademyLoad<AcademyReport>;
  enabled?: boolean;
}) {
  const reportsByComment = new Map<string, AcademyReport[]>();
  for (const report of reports.items) {
    const related = reportsByComment.get(report.commentId) ?? [];
    related.push(report);
    reportsByComment.set(report.commentId, related);
  }
  const attention: ModerationEntry[] = [];
  const remaining: ModerationEntry[] = [];
  for (const comment of comments.items) {
    const related = reportsByComment.get(comment.id) ?? [];
    const needsAttention =
      comment.status === 'pending' || related.some((item) => item.status === 'open');
    const item = { comment, related, needsAttention };
    (needsAttention ? attention : remaining).push(item);
  }
  const queue = [...attention, ...remaining];
  const queueItems = queue.flatMap((item, index) => {
    const heading =
      index === 0 && attention.length > 0 ? (
        <h3 className={adminStyles.queueLabel} key="attention">
          Precisam de atenção
        </h3>
      ) : index === attention.length ? (
        <h3 className={adminStyles.queueLabel} key="remaining">
          {attention.length ? 'Demais comentários' : 'Comentários recentes'}
        </h3>
      ) : null;
    // As fichas usam a mesma lista para manter a expansão quando uma decisão troca o grupo.
    return [
      heading,
      <ModerationItem key={`comment-${item.comment.id}`} enabled={enabled} {...item} />,
    ];
  });

  return (
    <div className={`${styles.page} ${adminStyles.page}`}>
      <div className={styles.sectionHead}>
        <div>
          <p className={styles.eyebrow}>Comunidade de marca</p>
          <h1>Comentários</h1>
          <p>Conversa por aula ou desafio, com resposta e moderação no mesmo painel.</p>
        </div>
        <Link className={`${styles.button} ${styles.buttonSecondary}`} href="/admin/academia">
          Voltar à Academia
        </Link>
      </div>
      {!enabled ? (
        <AcademyNotice text="A moderação será ativada após a migração aprovada e os controles de acesso." />
      ) : null}
      <div className={adminStyles.moderation}>
        <section className={adminStyles.section} aria-labelledby="academy-queue-title">
          <h2 id="academy-queue-title">Fila de comentários</h2>
          {queue.length ? (
            <div className={adminStyles.queue}>{queueItems}</div>
          ) : (
            <div className={styles.empty}>
              <MessageCircle size={27} aria-hidden="true" />
              <h3>
                {comments.state === 'unavailable'
                  ? 'Não foi possível ler a fila'
                  : 'Nenhum comentário para moderar'}
              </h3>
              <p>
                Os comentários de aulas e desafios aparecerão aqui quando o módulo estiver ativo.
              </p>
            </div>
          )}
          {comments.state === 'ok' && (comments.page > 1 || comments.hasNext) ? (
            <nav className={styles.pagination} aria-label="Páginas dos comentários">
              {comments.page > 1 ? (
                <Link href={`/admin/academia/comentarios?pagina=${comments.page - 1}`}>
                  Página anterior
                </Link>
              ) : (
                <span />
              )}
              <span>Página {comments.page}</span>
              {comments.hasNext ? (
                <Link href={`/admin/academia/comentarios?pagina=${comments.page + 1}`}>
                  Próxima página
                </Link>
              ) : null}
            </nav>
          ) : null}
        </section>
        <section className={adminStyles.reports} aria-labelledby="academy-reports-title">
          <h2 id="academy-reports-title">Denúncias</h2>
          {reports.items.length ? (
            reports.items.map((report) => (
              <article className={adminStyles.report} key={report.id}>
                <span className={styles.status}>
                  {report.status === 'open' ? 'Em aberto' : report.status}
                </span>
                <p>{report.reason}</p>
                <p className={adminStyles.origin}>Comentário relacionado · revisão pela equipe</p>
                <button className={styles.button} type="button" disabled>
                  Resolver denúncia
                </button>
              </article>
            ))
          ) : (
            <p className={adminStyles.noReports}>
              {reports.state === 'unavailable'
                ? 'Não foi possível ler as denúncias.'
                : 'Nenhuma denúncia para revisar.'}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function ModerationItem({
  comment,
  related,
  needsAttention,
  enabled,
}: ModerationEntry & { enabled: boolean }) {
  const origin = {
    lesson: 'Aula',
    challenge: 'Desafio',
    unknown: 'Alvo desconhecido',
  }[comment.targetType];
  return (
    <article className={adminStyles.comment} data-attention={needsAttention || undefined}>
      <div className={adminStyles.commentHead}>
        <div className={adminStyles.commentAuthor}>
          <strong>{comment.authorName}</strong>
          <span>{academyDateLabel(comment.createdAt)}</span>
        </div>
        <span className={adminStyles.commentStatus}>{moderationStatusLabel[comment.status]}</span>
      </div>
      <span className={adminStyles.origin}>
        {origin} · {comment.targetTitle}
      </span>
      <p className={adminStyles.commentText}>{comment.body}</p>
      {related.length ? (
        <p className={adminStyles.related}>
          {related.length === 1
            ? '1 denúncia relacionada'
            : `${related.length} denúncias relacionadas`}
          {' · '}
          {related.map((report) => report.reason).join(' · ')}
        </p>
      ) : null}
      {academyModerationTransitions[comment.status].length > 0 ? (
        <details className={adminStyles.controls}>
          <summary>
            {comment.status === 'visible'
              ? comment.targetType === 'unknown'
                ? 'Moderar comentário'
                : 'Moderar ou responder'
              : 'Revisar comentário'}
          </summary>
          <AcademyModerationControls comment={comment} enabled={enabled} />
        </details>
      ) : null}
    </article>
  );
}

export function AdminAcademyProgress({
  progress,
}: {
  progress: AcademyLoad<AcademyProgressSummary>;
}) {
  return (
    <div className={styles.page}>
      <div className={styles.sectionHead}>
        <div>
          <p className={styles.eyebrow}>Aprendizagem</p>
          <h1>Progresso</h1>
          <p>Acompanhe a conclusão das aulas com acesso restrito à equipe autorizada.</p>
        </div>
        <Link className={`${styles.button} ${styles.buttonSecondary}`} href="/admin/academia">
          Voltar à Academia
        </Link>
      </div>
      <AcademyNotice text="A consulta individual será liberada somente após a tabela privada e a política de acesso serem aprovadas." />
      <section className={styles.panel}>
        <h2>Conclusões registradas</h2>
        <p>
          {progress.state === 'ok'
            ? `${progress.items[0]?.completedLessons ?? 0} conclusão(ões) registradas.`
            : 'Nenhum dado de progresso disponível neste ambiente.'}
        </p>
        <p className={styles.muted}>
          Nomes e histórico individual permanecem ocultos até a revisão de privacidade.
        </p>
      </section>
    </div>
  );
}
