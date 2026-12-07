import { describe, expect, it } from 'vitest';
import { applyTrackUpdate, languageChanger, languageName, latestOnly, uploadedSubtitlesNote } from './tracks';

const t = (id: number, sourceId: number, isDefault: boolean) => ({ id, sourceId, isDefault });

describe('applyTrackUpdate', () => {
  it('marcar uma faixa como padrão desmarca as outras do mesmo arquivo', () => {
    const out = applyTrackUpdate([t(1, 10, true), t(2, 10, false), t(3, 20, true)], t(2, 10, true));
    expect(out.map((x) => x.isDefault)).toEqual([false, true, true]);
  });
  it('desmarcar não mexe nas outras', () => {
    const out = applyTrackUpdate([t(1, 10, true), t(2, 10, false)], t(2, 10, false));
    expect(out.map((x) => x.isDefault)).toEqual([true, false]);
  });
});

describe('languageName', () => {
  it('nomeia em português e devolve o código quando não conhece', () => {
    expect(languageName('en')).toBe('Inglês');
    expect(languageName('!!')).toBe('!!');
  });
});

describe('languageChanger', () => {
  // faixa e servidor simulados: o primeiro PATCH fica em voo até `release`, e cada PATCH atualiza a faixa
  function setup(track: { language: string; label: string | null }, draft: string | null = null) {
    const patches: { language: string; label?: string }[] = [];
    let release: () => void = () => {};
    const change = languageChanger(
      () => ({ language: track.language, label: draft ?? track.label }),
      async (patch) => {
        patches.push(patch);
        if (patches.length === 1) await new Promise<void>((r) => (release = r));
        Object.assign(track, patch);
      },
    );
    return { patches, change, release: () => release() };
  }

  it('rajada pt-BR → pt-PT → en numa faixa sem rótulo termina com o rótulo do último idioma', async () => {
    const track = { language: 'und', label: null as string | null };
    const { patches, change, release } = setup(track);
    const all = [change('pt-BR'), change('pt-PT'), change('en')];
    release();
    await Promise.all(all);
    expect(patches).toEqual([
      { language: 'pt-BR', label: 'Português (Brasil)' },
      { language: 'en', label: 'Inglês' },
    ]);
    expect(track).toEqual({ language: 'en', label: 'Inglês' });
  });
  it('rajada numa faixa com rótulo não toca o rótulo', async () => {
    const track = { language: 'por', label: 'COMPLETA PT-BR' as string | null };
    const { patches, change, release } = setup(track);
    const all = [change('pt-BR'), change('pt-PT'), change('en')];
    release();
    await Promise.all(all);
    expect(patches).toEqual([{ language: 'pt-BR' }, { language: 'en' }]);
    expect(track.label).toBe('COMPLETA PT-BR');
  });
  it('rótulo igual ao nome do idioma, vindo de antes da rajada, continua intocado', async () => {
    const track = { language: 'pt-BR', label: 'Português (Brasil)' as string | null };
    const { patches, change, release } = setup(track);
    const p = change('en');
    release();
    await p;
    expect(patches).toEqual([{ language: 'en' }]);
  });
  it('rascunho de rótulo não salvo conta como rótulo escrito', async () => {
    const { patches, change, release } = setup({ language: 'und', label: null }, 'Rascunho');
    const p = change('en');
    release();
    await p;
    expect(patches).toEqual([{ language: 'en' }]);
  });
  it('a rajada seguinte decide de novo: o rótulo automático gravado já conta como rótulo', async () => {
    const track = { language: 'und', label: null as string | null };
    const { patches, change, release } = setup(track);
    const p = change('es-419');
    release();
    await p;
    await change('en');
    expect(patches).toEqual([{ language: 'es-419', label: 'Espanhol (América Latina)' }, { language: 'en' }]);
  });
  it('und vira Indefinido', async () => {
    expect(languageName('und')).toBe('Indefinido');
    const { patches, change, release } = setup({ language: 'en', label: null });
    const p = change('und');
    release();
    await p;
    expect(patches).toEqual([{ language: 'und', label: 'Indefinido' }]);
  });
});

describe('uploadedSubtitlesNote', () => {
  const sub = (sourceId: number, streamIndex: number | null) => ({ sourceId, streamIndex });
  it('conta só as enviadas daquela fonte, com singular e plural', () => {
    const tracks = [sub(7, null), sub(7, 2), sub(8, null), sub(9, null), sub(9, null)];
    expect(uploadedSubtitlesNote(tracks, 7)).toBe(' A legenda enviada para este arquivo também será apagada.');
    expect(uploadedSubtitlesNote(tracks, 9)).toBe(' As 2 legendas enviadas para este arquivo também serão apagadas.');
  });
  it('sem enviada, sem frase', () => {
    expect(uploadedSubtitlesNote([sub(7, 3)], 7)).toBe('');
  });
});

describe('latestOnly', () => {
  it('duas chamadas seguidas: envia a primeira e depois só a última', async () => {
    const sent: string[] = [];
    let release!: () => void;
    const send = latestOnly(async (v: string) => {
      sent.push(v);
      if (v === 'a') await new Promise<void>((r) => (release = r));
    });
    const p1 = send('a');
    const p2 = send('b');
    const p3 = send('c');
    expect(sent).toEqual(['a']);
    release();
    await Promise.all([p1, p2, p3]);
    expect(sent).toEqual(['a', 'c']);
    await send('d');
    expect(sent).toEqual(['a', 'c', 'd']);
  });
});
