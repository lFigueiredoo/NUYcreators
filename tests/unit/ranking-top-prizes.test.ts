import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RankingScreen } from '../../src/features/workspace/components/ranking-screen';
import type { RankingView } from '../../src/features/workspace/services/ranking';

const month: RankingView = {
  audience: 'creator',
  scope: 'month',
  campaignId: null,
  campaignName: null,
  challenges: [],
  periodKey: '2026-12',
  periodLabel: 'Dezembro de 2026',
  campaigns: [],
  entries: { state: 'ok', items: [] },
  own: null,
};

const natal = {
  id: 'natal',
  name: 'Casa Pronta pro Natal com NUY',
  startsAt: '2026-12-03T21:00:00.000Z',
  endsAt: '2026-12-10T20:00:00.000Z',
  challenges: ['Casa Pronta pro Natal com NUY ✨'],
  ended: false,
};

it('abre no ranking geral do mês e oferece o ranking de cada desafio', () => {
  const html = renderToStaticMarkup(
    createElement(RankingScreen, {
      ranking: {
        ...month,
        campaigns: [natal],
        entries: {
          state: 'ok',
          items: [{ position: 1, earnedPoints: 81, displayName: 'Creator NUY', isViewer: true }],
        },
        own: { position: 1, earnedPoints: 81 },
      },
    }),
  );

  expect(html).toContain('Ranking geral do mês');
  expect(html).toContain('81 pontos ganhos neste mês');
  expect(html).toContain('href="/app/ranking?campanha=natal"');
  expect(html).toContain('Desafio: Casa Pronta pro Natal com NUY ✨');
});

it('mostra o ranking do desafio com o nome do desafio e o caminho de volta ao mês', () => {
  const html = renderToStaticMarkup(
    createElement(RankingScreen, {
      ranking: {
        ...month,
        scope: 'campaign',
        campaignId: natal.id,
        campaignName: natal.name,
        challenges: natal.challenges,
        campaigns: [natal],
        entries: {
          state: 'ok',
          items: [{ position: 1, earnedPoints: 70, displayName: 'Nome público', isViewer: false }],
        },
        own: null,
      },
    }),
  );

  expect(html).toContain('Ranking do desafio');
  expect(html).toContain('Pontos ganhos em Casa Pronta pro Natal com NUY ✨');
  expect(html).toContain('href="/app/ranking"');
  expect(html).toContain('Sem pontos neste desafio');
});

it('mostra a proposta mensal completa no ranking mesmo antes da primeira pontuação', () => {
  const ranking = month;
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking }));

  expect(html).toContain('O ranking deste ciclo ainda está começando.');
  expect(html).toContain('Premiação mensal do Top 5');
  expect(html).toContain('Proposta sujeita ao Regulamento definitivo.');
  expect(html).toContain('href="/app/regulamento#premiacao"');

  const prizes = [
    '3 Kits Premium NUY',
    '1 Kit Premium NUY',
    '1 Kit Intermediário NUY',
    '1 Kit Básico NUY',
    '1 Produto NUY',
  ];
  let lastIndex = -1;
  for (const prize of prizes) {
    const index = html.indexOf(prize);
    expect(index).toBeGreaterThan(lastIndex);
    lastIndex = index;
  }
});

const encerrado = {
  id: 'inverno',
  name: 'Look de inverno',
  startsAt: '2026-11-01T00:00:00.000Z',
  endsAt: '2026-11-30T20:00:00.000Z',
  challenges: ['Look de inverno'],
  ended: true,
};
const equipe: RankingView = { ...month, audience: 'staff', campaigns: [natal, encerrado] };
const comLinhas = (ranking: RankingView): RankingView => ({
  ...ranking,
  entries: {
    state: 'ok',
    items: [{ position: 1, earnedPoints: 81, displayName: 'Creator NUY', isViewer: false }],
  },
});

it('equipe: aponta para /admin/ranking, marca o encerrado e esconde o que é da creator', () => {
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking: comLinhas(equipe) }));

  expect(html).toContain('Administração');
  expect(html).toContain('href="/admin/ranking"');
  expect(html).toContain('href="/admin/ranking?campanha=natal"');
  expect(html).toContain('href="/admin/ranking?campanha=inverno"');
  expect(html).toContain('Desafio: Look de inverno (encerrado)');
  expect(html).toContain('Desafio: Casa Pronta pro Natal com NUY ✨<');
  for (const hidden of ['Sua posição', 'Premiação mensal do Top 5', 'href="/app/', 'no seu perfil'])
    expect(html).not.toContain(hidden);
});

it('equipe: sem pontuação ainda, não oferece "Explorar desafios"', () => {
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking: equipe }));

  expect(html).toContain('O ranking deste ciclo ainda está começando.');
  expect(html).not.toContain('Explorar desafios');
});

it('equipe: avisa que o desafio escolhido já terminou', () => {
  const ranking: RankingView = {
    ...equipe,
    scope: 'campaign',
    campaignId: encerrado.id,
    campaignName: encerrado.name,
    challenges: encerrado.challenges,
  };
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking }));

  expect(html).toContain('Ranking do desafio');
  expect(html).toContain('Este desafio já terminou: as creators não veem mais este ranking.');
});

it('equipe: campanha encerrada com mais de um desafio, o aviso fala no plural', () => {
  const dois = { ...encerrado, challenges: ['Look de inverno', 'Look de outono'] };
  const ranking: RankingView = {
    ...equipe,
    campaigns: [natal, dois],
    scope: 'campaign',
    campaignId: dois.id,
    campaignName: dois.name,
    challenges: dois.challenges,
  };
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking }));

  expect(html).toContain('Ranking dos desafios');
  expect(html).toContain('Estes desafios já terminaram: as creators não veem mais este ranking.');
  expect(html).not.toContain('Este desafio já terminou');
});

it('equipe: o desafio em andamento não leva o aviso de encerrado', () => {
  const ranking: RankingView = {
    ...equipe,
    scope: 'campaign',
    campaignId: natal.id,
    campaignName: natal.name,
    challenges: natal.challenges,
  };
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking }));

  expect(html).toContain('Ranking do desafio');
  expect(html).not.toContain('Este desafio já terminou');
});

it('creator sem desafio em andamento: só o ranking do mês, sem a barra de escolha', () => {
  const html = renderToStaticMarkup(createElement(RankingScreen, { ranking: month }));

  expect(html).toContain('Ranking geral do mês');
  expect(html).toContain('Sua posição');
  expect(html).not.toContain('Escolha do ranking');
  expect(html).not.toContain('Administração');
});
