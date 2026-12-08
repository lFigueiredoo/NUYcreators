import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RankingScreen } from '../../src/features/workspace/components/ranking-screen';
import type { RankingView } from '../../src/features/workspace/services/ranking';

it('mostra a proposta mensal completa no ranking mesmo antes da primeira pontuação', () => {
  const ranking: RankingView = {
    campaignId: 'campanha',
    campaignName: 'Campanha NUY',
    periodKey: '2026-12',
    periodLabel: 'Dezembro de 2026',
    campaigns: [],
    entries: { state: 'ok', items: [] },
    own: null,
  };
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
