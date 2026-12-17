import { describe, expect, it } from 'vitest';
import { defaultInfluencers } from '../../src/features/public-landing/influencers';
import {
  applyInfluencerChange,
  normalizeInfluencerHandle,
  parseInfluencerRoster,
} from '../../src/features/public-landing/influencer-roster';

const first = defaultInfluencers[0].handle;
const second = defaultInfluencers[1].handle;

describe('lista de influenciadoras da página inicial', () => {
  it('preserva ordem e fotos personalizadas do formato anterior', () => {
    const entries = parseInfluencerRoster(
      JSON.stringify([{ handle: second, fileId: 'foto_existente' }]),
    );
    expect(entries.map(({ handle }) => handle)).toEqual(
      defaultInfluencers.map(({ handle }) => handle),
    );
    expect(entries[1].fileId).toBe('foto_existente');
  });

  it('substitui na mesma posição e grava novas influenciadoras no fim', () => {
    const entries = parseInfluencerRoster(null);
    const replacement = applyInfluencerChange(entries, {
      currentHandle: first,
      expectedFileId: '',
      handle: 'nova.creator',
      fileId: 'foto_replacement',
    });
    expect(replacement.ok).toBe(true);
    if (!replacement.ok) return;
    const added = applyInfluencerChange(replacement.entries, {
      currentHandle: '',
      expectedFileId: '',
      handle: 'outra_creator',
      fileId: 'foto_add',
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.entries[0].handle).toBe('nova.creator');
    expect(added.entries[1].handle).toBe(second);
    expect(added.entries.at(-1)?.handle).toBe('outra_creator');
    expect(parseInfluencerRoster(JSON.stringify({ entries: added.entries }))).toEqual(
      added.entries,
    );
    expect(added.entries.some(({ handle }) => handle === first)).toBe(false);
  });

  it('recusa duplicatas, tela desatualizada e perfil personalizado sem foto', () => {
    const entries = parseInfluencerRoster(null);
    expect(
      applyInfluencerChange(entries, {
        currentHandle: first,
        expectedFileId: '',
        handle: second,
        fileId: 'foto_replacement',
      }),
    ).toEqual({ ok: false, code: 'duplicate_content' });
    expect(
      applyInfluencerChange(entries, {
        currentHandle: first,
        expectedFileId: 'antiga',
        handle: first,
        fileId: 'foto_replacement',
      }),
    ).toEqual({ ok: false, code: 'conflict' });
    expect(
      applyInfluencerChange(entries, {
        currentHandle: '',
        expectedFileId: '',
        handle: 'perfil.novo',
        fileId: '',
      }),
    ).toEqual({ ok: false, code: 'invalid' });
  });

  it('aceita somente identificadores de perfil e falha em configuração inválida', () => {
    expect(normalizeInfluencerHandle(' @Nova.Creator ')).toBe('nova.creator');
    expect(normalizeInfluencerHandle('https://example.com/creator')).toBeNull();
    expect(() => parseInfluencerRoster('{"entries":[{"handle":"nova","fileId":""}]}')).toThrow();
  });
});
