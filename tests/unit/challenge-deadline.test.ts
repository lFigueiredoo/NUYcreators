import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { deadlineLabel, deadlinePassed } from '../../src/features/workspace/domain/format';
import { journeySummary } from '../../src/features/workspace/domain/points';
import {
  loadChallenges,
  type ChallengeView,
} from '../../src/features/workspace/services/challenges';
import { listSession, loaded, type Document } from '../../src/features/workspace/services/read';

vi.mock('@/features/academy/components/comments', () => ({ CommunityComments: () => null }));
vi.mock('../../src/features/workspace/services/read', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/features/workspace/services/read')>()),
  listSession: vi.fn(),
}));
vi.mock('../../src/features/workspace/components/core-forms', () => ({
  JoinChallengeForm: () => 'JOIN_ACTION',
  SubmitContentForm: () => 'SUBMIT_ACTION',
}));

import {
  ChallengeDetailScreen,
  ChallengesScreen,
} from '../../src/features/workspace/components/challenges-screen';
import { DashboardData } from '../../src/features/workspace/components/dashboard-screen';

const end = '2026-11-04T12:00:00.000Z';

function challenge(participating = false): ChallengeView {
  return {
    id: 'challenge-1',
    slug: 'desafio-teste',
    name: 'Desafio teste',
    description: 'Briefing do desafio.',
    imageFileId: null,
    platform: 'instagram',
    startsAt: '2026-11-01T12:00:00.000Z',
    endsAt: end,
    points: 100,
    status: 'published',
    requiredLevelId: null,
    participantLimit: null,
    participantCount: participating ? 1 : 0,
    hashtags: null,
    mentions: null,
    campaignId: null,
    participation: participating
      ? {
          id: 'participation-1',
          challengeId: 'challenge-1',
          status: 'joined',
          joinedAt: '2026-11-02T12:00:00.000Z',
        }
      : null,
    submission: null,
    bucket: participating ? 'joined' : 'available',
  };
}

function renderDetail(item: ChallengeView, now: Date) {
  return renderToStaticMarkup(
    createElement(ChallengeDetailScreen, {
      detail: {
        challenge: { state: 'ok', items: [item] },
        requirements: { state: 'ok', items: [] },
      },
      slug: item.slug,
      now,
      participationEnabled: true,
      comments: { state: 'ok', items: [] },
      viewerId: 'viewer-1',
    }),
  );
}

function catalogRows(tables: Record<string, Document[]>) {
  vi.mocked(listSession).mockImplementation(async (_secret, _scope, table, map) =>
    loaded((tables[table] ?? []).map(map)),
  );
}

describe('prazo dos desafios', () => {
  it('marca como encerrado imediatamente depois do instante final', () => {
    const after = new Date('2026-11-04T12:00:00.001Z');
    expect(deadlinePassed(end, after)).toBe(true);
    expect(deadlineLabel(end, after)).toBe('Encerrado');
  });

  it('mantém o último instante da janela disponível, como o servidor', () => {
    const exact = new Date(end);
    expect(deadlinePassed(end, exact)).toBe(false);
    expect(deadlineLabel(end, exact)).toBe('Último dia');
    expect(renderDetail(challenge(), exact)).toContain('JOIN_ACTION');
    expect(renderDetail(challenge(true), exact)).toContain('SUBMIT_ACTION');
  });

  it('leva do desafio ao ranking dele — ou ao do mês, quando não há campanha', () => {
    const exact = new Date(end);
    const withCampaign = renderDetail({ ...challenge(), campaignId: 'natal' }, exact);
    expect(withCampaign).toContain('href="/app/ranking?campanha=natal"');
    expect(withCampaign).toContain('Ver ranking do desafio');

    const monthly = renderDetail(challenge(), exact);
    expect(monthly).toContain('href="/app/ranking"');
    expect(monthly).toContain('Ver ranking do mês');
  });

  it('depois do prazo, o cartão de ranking leva ao do mês e explica', () => {
    const after = new Date('2026-11-04T12:00:00.001Z');
    const html = renderDetail({ ...challenge(), campaignId: 'natal' }, after);

    expect(html).toContain('href="/app/ranking"');
    expect(html).toContain('Ver ranking do mês');
    expect(html).toContain('Este desafio terminou. Os pontos dele contam no ranking geral do mês.');
    expect(html).not.toContain('campanha=natal');
    expect(html).not.toContain('Ver ranking do desafio');
  });

  it('desafio fechado, mesmo antes do prazo, também leva ao ranking do mês', () => {
    const closed = { ...challenge(), campaignId: 'natal', status: 'closed' };
    const html = renderDetail(closed, new Date('2026-11-03T12:00:00.000Z'));

    expect(html).toContain('Ver ranking do mês');
    expect(html).not.toContain('campanha=natal');
  });

  it('troca as ações por uma explicação depois do prazo', () => {
    const after = new Date('2026-11-04T12:00:00.001Z');
    const available = renderDetail(challenge(), after);
    expect(available).toContain('Prazo encerrado');
    expect(available).not.toContain('JOIN_ACTION');

    const joined = renderDetail(challenge(true), after);
    expect(joined).toContain('Novos envios não estão mais disponíveis');
    expect(joined).not.toContain('SUBMIT_ACTION');
  });

  it('lista como disponíveis só os desafios publicados que ainda não encerraram', async () => {
    const item = challenge();
    const future = '2026-11-20T12:00:00.000Z';
    catalogRows({
      challenges: [
        { ...item, $id: 'vencido' },
        { ...item, $id: 'encerrado', status: 'closed', endsAt: future },
        { ...item, $id: 'aberto', status: 'active', endsAt: future },
        { ...item, $id: 'em-breve', startsAt: '2026-11-10T12:00:00.000Z', endsAt: future },
      ],
    });

    const result = await loadChallenges('sessao', 'creator', new Date(end));
    expect(result).toMatchObject({
      state: 'ok',
      items: [
        { id: 'em-breve', bucket: 'available' },
        { id: 'vencido', bucket: 'available' },
        { id: 'aberto', bucket: 'available' },
      ],
    });

    const after = await loadChallenges('sessao', 'creator', new Date('2026-11-04T12:00:00.001Z'));
    expect(after).toMatchObject({
      state: 'ok',
      items: [
        { id: 'em-breve', bucket: 'available' },
        { id: 'aberto', bucket: 'available' },
      ],
    });
  });

  it('leva participações encerradas ao histórico e preserva envios pendentes em análise', async () => {
    const item = challenge();
    const participation = challenge(true).participation!;
    const now = new Date('2026-11-05T12:00:00.000Z');
    catalogRows({
      challenges: [
        {
          ...item,
          $id: 'challenge-1',
          name: 'Encerrado pela equipe',
          status: 'closed',
          endsAt: '2026-11-20T12:00:00.000Z',
        },
        { ...item, $id: 'challenge-2', name: 'Com envio em análise' },
        { ...item, $id: 'challenge-3', name: 'Vencido com revisão' },
        { ...item, $id: 'challenge-4', name: 'Vencido sem envio' },
      ],
      challenge_participants: [
        { ...participation, $id: participation.id, userId: 'creator' },
        { ...participation, $id: 'part-4', challengeId: 'challenge-4', userId: 'creator' },
      ],
      challenge_submissions: [
        {
          $id: 'envio',
          userId: 'creator',
          challengeId: 'challenge-2',
          status: 'pending',
          submittedAt: '2026-11-03T12:00:00.000Z',
          revision: 1,
          platform: 'instagram',
        },
        {
          $id: 'envio-3',
          userId: 'creator',
          challengeId: 'challenge-3',
          status: 'revision_requested',
          submittedAt: '2026-11-03T12:00:00.000Z',
          revision: 1,
          platform: 'instagram',
        },
      ],
    });

    const result = await loadChallenges('sessao', 'creator', now);
    expect(result).toMatchObject({
      state: 'ok',
      items: [
        { id: 'challenge-1', bucket: 'done' },
        { id: 'challenge-2', bucket: 'in_review' },
        { id: 'challenge-3', bucket: 'done' },
        { id: 'challenge-4', bucket: 'done' },
      ],
    });
    if (result.state !== 'ok') return;

    const history = renderToStaticMarkup(
      createElement(ChallengesScreen, { view: result.items, tab: 'done', now }),
    );
    expect(history).toContain('Histórico');
    expect(history).toContain('Encerrado pela equipe');
    expect(history).toContain('Vencido com revisão');
    expect(history).toContain('Vencido sem envio');
    expect(history).not.toContain('Com envio em análise');

    const review = renderToStaticMarkup(
      createElement(ChallengesScreen, { view: result.items, tab: 'in_review', now }),
    );
    expect(review).toContain('Com envio em análise');
    expect(review).not.toContain('Encerrado pela equipe');
  });

  it('troca o convite para continuar pelo acompanhamento do envio pendente quando o prazo fecha', () => {
    const item: ChallengeView = {
      ...challenge(true),
      bucket: 'in_review',
      submission: {
        id: 'envio',
        challengeId: 'challenge-1',
        status: 'pending',
        submittedAt: '2026-11-03T12:00:00.000Z',
        revision: 1,
        url: null,
        fileId: null,
        platform: 'instagram',
        moderationReason: null,
      },
    };
    const dashboard = renderToStaticMarkup(
      createElement(DashboardData, {
        journey: {
          accountState: 'ok',
          summary: journeySummary(null),
          levels: [],
          progress: null,
          transactions: loaded([]),
        },
        challenges: loaded([item]),
        ranking: {
          audience: 'creator',
          scope: 'month',
          campaignId: null,
          campaignName: null,
          challenges: [],
          periodKey: '',
          periodLabel: '',
          campaigns: [],
          entries: loaded([]),
          own: null,
        },
        catalog: {
          accountState: 'ok',
          hasAccount: false,
          balance: 0,
          rewards: loaded([]),
          redemptions: loaded([]),
        },
        now: new Date('2026-11-05T12:00:00.000Z'),
      }),
    );

    expect(dashboard).not.toContain('Continuar participando');
    expect(dashboard).not.toContain(item.name);
    expect(dashboard).toContain('/app/desafios?aba=in_review');
    expect(dashboard).toContain('1 desafio em análise');
  });

  it('bloqueia as ações no detalhe se o admin encerrar antes da data final', () => {
    const before = new Date('2026-11-03T12:00:00.000Z');
    const closed = renderDetail({ ...challenge(), status: 'closed' }, before);
    expect(closed).toContain('Prazo encerrado');
    expect(closed).not.toContain('JOIN_ACTION');

    const joined = renderDetail({ ...challenge(true), status: 'closed' }, before);
    expect(joined).toContain('Novos envios não estão mais disponíveis');
    expect(joined).not.toContain('SUBMIT_ACTION');
  });
});
