import { Client, MessageStatus, Messaging, Users, type Models } from 'node-appwrite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creatorApplicationEmailSender } from '../../functions/process-outbox/approval-mail';
import { rowId } from '../../src/features/workspace/core/ids';

const event = {
  eventKey: 'creator.application_approved:creator-1',
  userId: 'creator-1',
  panelUrl: 'https://nuy.example/app',
};
const primaryTarget = {
  $id: 'primary-email',
  userId: event.userId,
  providerType: 'email',
  identifier: 'criadora@example.com',
  expired: false,
};

function verifiedUser(overrides: Partial<Models.User> = {}) {
  return {
    $id: event.userId,
    status: true,
    email: primaryTarget.identifier,
    emailVerification: true,
    targets: [
      primaryTarget,
      { ...primaryTarget, $id: 'expired-email', expired: true },
      { ...primaryTarget, $id: 'additional-email', identifier: 'outro@example.com' },
    ],
    ...overrides,
  } as Models.User;
}

function simulateMessaging() {
  const create = vi.spyOn(Messaging.prototype, 'createEmail').mockImplementation(async (input) => {
    const { messageId, subject, content, html, targets } = input as unknown as {
      messageId: string;
      subject: string;
      content: string;
      html: boolean;
      targets: string[];
    };
    return {
      $id: messageId,
      $createdAt: '2026-01-01T00:00:00.000Z',
      $updatedAt: '2026-01-01T00:00:00.000Z',
      providerType: 'email',
      users: [],
      topics: [],
      targets,
      status: MessageStatus.Processing,
      deliveredTotal: 0,
      data: { subject, content, html, cc: [], bcc: [] },
    } satisfies Models.Message;
  });
  const get = vi.spyOn(Messaging.prototype, 'getMessage');
  return { create, get };
}

describe('transporte do e-mail de decisão sobre cadastro', () => {
  afterEach(() => vi.restoreAllMocks());

  it('usa um ID estável e apenas o target do e-mail principal verificado', async () => {
    vi.spyOn(Users.prototype, 'get').mockResolvedValue(verifiedUser());
    const { create, get } = simulateMessaging();
    const { sendApprovalEmail: deliver } = creatorApplicationEmailSender(new Client());

    await deliver(event);

    const messageId = rowId('approval-mail', event.eventKey);
    expect(create).toHaveBeenCalledWith({
      messageId,
      subject: 'Seu cadastro no NUY Creators foi aprovado',
      content: expect.stringContaining('<a href="https://nuy.example/app">Entrar no painel</a>'),
      targets: [primaryTarget.$id],
      html: true,
    });
    const queued = (await create.mock.results[0].value) as Models.Message;
    create.mockRejectedValueOnce({ code: 409 });
    get.mockResolvedValueOnce(queued);
    await expect(deliver(event)).resolves.toBeUndefined();
    expect(get).toHaveBeenCalledWith({ messageId });
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  });

  it('recusa a colisão com uma mensagem para outra pessoa', async () => {
    vi.spyOn(Users.prototype, 'get').mockResolvedValue(verifiedUser());
    const { create, get } = simulateMessaging();
    const { sendApprovalEmail: deliver } = creatorApplicationEmailSender(new Client());

    await deliver(event);
    const queued = (await create.mock.results[0].value) as Models.Message;
    create.mockRejectedValueOnce({ code: 409 });
    get.mockResolvedValueOnce({ ...queued, targets: ['different-target'] });

    await expect(deliver(event)).rejects.toThrow('approval_email_not_accepted');
  });

  it('bloqueia destinatário não verificado e link inadequado antes de enfileirar', async () => {
    const user = vi
      .spyOn(Users.prototype, 'get')
      .mockResolvedValue(verifiedUser({ emailVerification: false }));
    const { create } = simulateMessaging();
    const { sendApprovalEmail: deliver } = creatorApplicationEmailSender(new Client());

    await expect(
      deliver({ ...event, panelUrl: 'https://nuy.example/app?token=abc' }),
    ).rejects.toThrow('approval_email_invalid_link');
    expect(user).not.toHaveBeenCalled();
    await expect(deliver(event)).rejects.toThrow('approval_email_unverified_recipient');
    expect(create).not.toHaveBeenCalled();
  });

  it('envia a recusa como texto seguro ao e-mail principal e reaproveita o mesmo ID', async () => {
    vi.spyOn(Users.prototype, 'get').mockResolvedValue(verifiedUser());
    const { create, get } = simulateMessaging();
    const { sendRejectionEmail } = creatorApplicationEmailSender(new Client());
    const rejection = {
      eventKey: 'creator.application_rejected:creator-1',
      userId: event.userId,
      reason:
        'Falta aceitar <perfil> & enviar "Stories".\r\nConfira o nome d\'usuário.\rÚltima linha.\nFim.',
    };

    await sendRejectionEmail(rejection);

    const messageId = rowId('approval-mail', rejection.eventKey);
    expect(create).toHaveBeenCalledWith({
      messageId,
      subject: 'Seu cadastro no NUY Creators não foi aprovado',
      content: expect.stringContaining(
        'Motivo informado pela equipe</strong><br>Falta aceitar &lt;perfil&gt; &amp; enviar ' +
          '&quot;Stories&quot;.<br>Confira o nome d&#39;usuário.<br>Última linha.<br>Fim.',
      ),
      targets: [primaryTarget.$id],
      html: true,
    });
    const queued = (await create.mock.results[0].value) as Models.Message;
    const { content } = queued.data as { content: string };
    expect(content).not.toMatch(/<a\b|<perfil>/i);

    create.mockRejectedValueOnce({ code: 409 });
    get.mockResolvedValueOnce(queued);
    await expect(sendRejectionEmail(rejection)).resolves.toBeUndefined();
    expect(get).toHaveBeenCalledWith({ messageId });
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  });
});
