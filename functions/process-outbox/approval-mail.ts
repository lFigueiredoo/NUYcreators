import { MessageStatus, Messaging, Users, type Client, type Models } from 'node-appwrite';
import { rowId } from '../../src/features/workspace/core/ids';
import type { ApprovalEmailEvent } from '../../src/features/workspace/core/outbox';

const subject = 'Seu cadastro no NUY Creators foi aprovado';

function panelLink(raw: string): string {
  const link = new URL(raw);
  if (link.protocol !== 'https:' || link.href !== `${link.origin}/app`)
    throw new Error('approval_email_invalid_link');
  return link.href;
}

function welcomeEmail(link: string): string {
  return [
    '<h1>Seu cadastro foi aprovado!</h1>',
    '<p>Boas notícias! Seu acesso ao NUY Creators já está liberado.</p>',
    `<p><a href="${link}">Entrar no painel</a></p>`,
    '<p>Até lá,<br>Equipe NUY Creators</p>',
  ].join('');
}

function acceptedMessage(
  message: Models.Message,
  messageId: string,
  targetId: string,
  content: string,
): boolean {
  const data = message.data as Record<string, unknown>;
  return (
    message.$id === messageId &&
    message.providerType === 'email' &&
    message.targets.length === 1 &&
    message.targets[0] === targetId &&
    message.users.length === 0 &&
    message.topics.length === 0 &&
    data.subject === subject &&
    data.content === content &&
    data.html === true &&
    Array.isArray(data.cc) &&
    data.cc.length === 0 &&
    Array.isArray(data.bcc) &&
    data.bcc.length === 0 &&
    (message.status === MessageStatus.Processing ||
      (message.status === MessageStatus.Sent && message.deliveredTotal === 1))
  );
}

export function approvalEmailSender(client: Client) {
  const users = new Users(client);
  const messaging = new Messaging(client);

  return async ({ eventKey, userId, panelUrl }: ApprovalEmailEvent): Promise<void> => {
    const content = welcomeEmail(panelLink(panelUrl));
    const user = await users.get({ userId });
    if (user.$id !== userId || !user.status || !user.email || !user.emailVerification)
      throw new Error('approval_email_unverified_recipient');

    const targets = user.targets.filter(
      (target) =>
        target.userId === userId &&
        target.providerType === 'email' &&
        !target.expired &&
        target.identifier === user.email,
    );
    if (targets.length !== 1 || !targets[0].$id)
      throw new Error('approval_email_recipient_unavailable');
    const targetId = targets[0].$id;
    const messageId = rowId('approval-mail', eventKey);
    let result: Models.Message;
    try {
      result = await messaging.createEmail({
        messageId,
        subject,
        content,
        targets: [targetId],
        html: true,
      });
    } catch (error) {
      if ((error as { code?: unknown }).code !== 409) throw error;
      // O outro processo pode ter enfileirado o e-mail antes de fechar o outbox.
      result = await messaging.getMessage({ messageId });
    }
    // O Appwrite assume a entrega a partir daqui. "Processing" confirma a fila,
    // enquanto "Sent" é o estado de entrega registrado pelo Messaging.
    if (!acceptedMessage(result, messageId, targetId, content))
      throw new Error('approval_email_not_accepted');
  };
}
