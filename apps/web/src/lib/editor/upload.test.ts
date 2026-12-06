import { beforeEach, describe, expect, it, vi } from 'vitest';

const created = vi.hoisted(() => ({ options: [] as Record<string, unknown>[], starts: 0, aborts: 0 }));
vi.mock('tus-js-client', () => ({
  Upload: class {
    constructor(_file: unknown, options: Record<string, unknown>) {
      created.options.push(options);
    }
    start() {
      created.starts++;
    }
    abort() {
      created.aborts++;
    }
  },
}));

import { nickname } from '../nickname';
import { buildUploadMetadata, startUpload } from './upload';

const file = new File(['x'], 'a.mkv');

beforeEach(() => Object.assign(created, { options: [], starts: 0, aborts: 0 }));

describe('buildUploadMetadata', () => {
  it('aceita arquivo para uma posição de um playable', () => {
    expect(buildUploadMetadata({ filename: 'a.mkv', playableId: 3, slot: '720p' })).toEqual({ filename: 'a.mkv', playableId: 3, slot: '720p' });
  });
  it('recusa posição e troca do original juntas', () => {
    expect(() => buildUploadMetadata({ filename: 'a.mkv', playableId: 3, slot: '720p', replaceOriginal: true })).toThrow();
  });
  it('recusa a posição original', () => {
    expect(() => buildUploadMetadata({ filename: 'a.mkv', playableId: 3, slot: 'original' as never })).toThrow();
  });
  it('recusa posição sem playable', () => {
    expect(() => buildUploadMetadata({ filename: 'a.mkv', slot: '720p' })).toThrow();
  });
});

describe('startUpload', () => {
  it('não abre conexão com metadados inválidos', () => {
    expect(() => startUpload(file, { filename: 'a.mkv', playableId: 3, slot: '720p', replaceOriginal: true }, {})).toThrow();
    expect(created.options).toHaveLength(0);
    expect(created.starts).toBe(0);
  });
  it('envia ao endpoint tus com os metadados em texto', () => {
    startUpload(file, { filename: 'a.mkv', playableId: 3, replaceOriginal: true }, {});
    expect(created.options[0]).toMatchObject({ endpoint: '/uploads', metadata: { filename: 'a.mkv', playableId: '3', replaceOriginal: 'true' } });
    expect(created.starts).toBe(1);
  });
  it('envia o apelido no cabeçalho x-actor', () => {
    nickname.set('Ana Lúcia');
    startUpload(file, { filename: 'a.mkv' }, {});
    expect(created.options[0]).toMatchObject({ headers: { 'x-actor': encodeURIComponent('Ana Lúcia') } });
  });
  it('mostra a mensagem do servidor quando o envio é recusado', () => {
    const onError = vi.fn();
    startUpload(file, { filename: 'a.mkv' }, { onError });
    const fail = created.options[0]!.onError as (e: unknown) => void;
    fail({ originalResponse: { getBody: () => JSON.stringify({ error: { code: 'VALIDATION', message: 'Arquivo grande demais' } }) } });
    fail(new Error('rede'));
    expect(onError.mock.calls.map((c) => c[0])).toEqual(['Arquivo grande demais', expect.stringContaining('O envio falhou')]);
  });
  it('cancelar aborta o envio', () => {
    const { cancel } = startUpload(file, { filename: 'a.mkv' }, {});
    cancel();
    expect(created.aborts).toBe(1);
  });
});
