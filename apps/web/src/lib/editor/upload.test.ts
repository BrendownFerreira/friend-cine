import { beforeEach, describe, expect, it, vi } from 'vitest';

const created = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[], starts: 0, aborts: [] as (boolean | undefined)[],
  calls: [] as string[], previous: [] as { uploadUrl: string }[],
}));
vi.mock('tus-js-client', () => ({
  Upload: class {
    constructor(_file: unknown, options: Record<string, unknown>) {
      created.options.push(options);
    }
    findPreviousUploads() {
      created.calls.push('find');
      return Promise.resolve(created.previous);
    }
    resumeFromPreviousUpload(prev: unknown) {
      created.calls.push(`resume:${(prev as { uploadUrl: string }).uploadUrl}`);
    }
    start() {
      created.starts++;
      created.calls.push('start');
    }
    abort(shouldTerminate?: boolean) {
      created.aborts.push(shouldTerminate);
      return Promise.resolve();
    }
  },
}));

import { nickname } from '../nickname';
import { buildUploadMetadata, startUpload } from './upload';

const file = new File(['x'], 'a.mkv');

beforeEach(() => Object.assign(created, { options: [], starts: 0, aborts: [], calls: [], previous: [] }));
/** `start()` sai depois de procurar envios anteriores (assíncrono). */
const started = () => vi.waitFor(() => expect(created.starts).toBe(1));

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
  it('envia ao endpoint tus com os metadados em texto', async () => {
    startUpload(file, { filename: 'a.mkv', playableId: 3, replaceOriginal: true }, {});
    await started();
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
  it('envia em pedaços de 50 MB, abaixo do limite de corpo do Cloudflare', () => {
    startUpload(file, { filename: 'a.mkv' }, {});
    expect(created.options[0]).toMatchObject({ chunkSize: 50 * 1024 ** 2 });
  });
  it('guarda a URL do envio para retomar e a esquece quando termina', () => {
    startUpload(file, { filename: 'a.mkv' }, {});
    expect(created.options[0]).toMatchObject({ storeFingerprintForResuming: true, removeFingerprintOnSuccess: true });
  });
  it('retomar continua o envio anterior do mesmo arquivo, antes do start', async () => {
    created.previous = [{ uploadUrl: '/uploads/abc' }, { uploadUrl: '/uploads/velho' }];
    startUpload(file, { filename: 'a.mkv' }, {});
    await started();
    expect(created.calls).toEqual(['find', 'resume:/uploads/abc', 'start']);
  });
  it('sem envio anterior começa do zero', async () => {
    startUpload(file, { filename: 'a.mkv' }, {});
    await started();
    expect(created.calls).toEqual(['find', 'start']);
  });
  it('cancel pausa: aborta sem terminar no servidor, para o parcial poder ser retomado', async () => {
    const { cancel } = startUpload(file, { filename: 'a.mkv' }, {});
    await started();
    cancel();
    expect(created.aborts).toEqual([undefined]);
  });
  it('discard descarta o envio: aborta e termina no servidor', async () => {
    const { discard } = startUpload(file, { filename: 'a.mkv' }, {});
    await started();
    discard();
    expect(created.aborts).toEqual([true]);
  });
  it('parar antes de a busca terminar não deixa o envio começar', async () => {
    const { cancel } = startUpload(file, { filename: 'a.mkv' }, {});
    cancel();
    await vi.waitFor(() => expect(created.calls).toContain('find'));
    await Promise.resolve();
    expect(created.starts).toBe(0);
  });
});
