import { EngineError, type Added, type EngineState, type EngineStatus, type FileChoice, type TorrentEngine } from './engine.js';

export interface TransmissionOptions {
  url: string;
  user?: string;
  password?: string;
  /** só para teste; o padrão é o fetch global */
  fetch?: typeof fetch;
  /** prazo de cada chamada (padrão 15 s) */
  timeoutMs?: number;
}

const SESSION_HEADER = 'x-transmission-session-id';
const DOWN = 'Transmission indisponível';
const MAX_BODY = 16 * 1024 * 1024;
const FIELDS = [
  'hashString', 'name', 'status', 'error', 'errorString', 'leftUntilDone', 'sizeWhenDone', 'metadataPercentComplete',
  'rateDownload', 'peersConnected', 'eta', 'files', 'fileStats', 'downloadDir',
];

type RawFile = { name: string; length: number; bytesCompleted: number };
type RawTorrent = {
  hashString: string; name?: string; status: number; error: number; errorString?: string; leftUntilDone: number;
  /** bytes dos arquivos marcados; 0 quando nada está marcado */
  sizeWhenDone?: number; metadataPercentComplete: number; rateDownload?: number; peersConnected?: number; eta?: number;
  files?: RawFile[]; fileStats?: { wanted: boolean }[]; downloadDir?: string;
};
type Args = { 'torrent-added'?: { hashString?: string }; 'torrent-duplicate'?: { hashString?: string }; torrents?: RawTorrent[] };
type Rpc = { result?: unknown; arguments?: Args };

export function createTransmissionEngine(opts: TransmissionOptions): TorrentEngine {
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  let sessionId = '';

  // O texto do motor entra na mensagem só depois de trocar URL, usuário e senha por ***.
  const redact = (text: string) => {
    let out = text;
    // da mais longa para a mais curta: uma senha que contém o usuário não pode sobrar pela metade
    const secrets = [opts.url, opts.user, opts.password].filter((s): s is string => !!s).sort((a, b) => b.length - a.length);
    for (const secret of secrets) out = out.split(secret).join('***');
    return out;
  };
  const scrub = (text: string) => redact(text).slice(0, 200);

  // errorString do erro local vai a `torrents.error` e a `GET /torrents` (aberta a todos): sem caminho do servidor e com teto.
  // Caminho absoluto: POSIX com ao menos uma barra interna ou letra de unidade; entre aspas vai inteiro, mesmo com espaço.
  // shortcut: caminho com espaço fora de aspas deixa o resto do nome, e o Transmission quase sempre cita o caminho; revisar se o texto real mostrar outro formato
  // O fecho (aspa, parêntese) é opcional: um caminho sem fecho vai até o fim do texto, e cada regex segue linear (sem retrocesso nem repasse).
  const QUOTED_PATH = /"(?:[A-Za-z]:[\\/]|\/[^"\s/]+\/)[^"]*"?|'(?:[A-Za-z]:[\\/]|\/[^'\s/]+\/)[^']*'?/g;
  const PAREN_PATH = /\((?:[A-Za-z]:[\\/]|\/[^)\s/]+\/)[^)]*\)?/g; // formato do Transmission: `strerror (caminho)`
  const BARE_PATH = /(?:(?<![A-Za-z])[A-Za-z]:[\\/][^\s'"]*|\/[^\s'"/]+\/[^\s'"]*)/g;
  const localError = (text: unknown): string =>
    redact(typeof text === 'string' ? text : '')
      .replace(QUOTED_PATH, '…')
      .replace(PAREN_PATH, '(…)')
      .replace(BARE_PATH, '…')
      .slice(0, 200) || 'Erro no Transmission';

  const readBody = async (res: Response): Promise<string> => {
    const reader = res.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel().catch(() => undefined);
        throw new EngineError(DOWN);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  };

  async function rpc(method: string, args: Record<string, unknown>): Promise<Args> {
    const body = JSON.stringify({ method, arguments: args });
    let sid = sessionId;
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (sid) headers['X-Transmission-Session-Id'] = sid;
      if (opts.user) headers.Authorization = `Basic ${Buffer.from(`${opts.user}:${opts.password ?? ''}`).toString('base64')}`;
      let status: number;
      let text = '';
      try {
        // redirect: 'error' — um 30x nunca leva o Authorization a outro host
        const res = await doFetch(opts.url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        status = res.status;
        if (status === 409) {
          sid = res.headers.get(SESSION_HEADER) ?? '';
          await res.body?.cancel().catch(() => undefined);
        } else if (status === 200) text = await readBody(res);
        else await res.body?.cancel().catch(() => undefined);
      } catch {
        // sem `cause`: o erro do fetch traz a URL
        throw new EngineError(DOWN);
      }
      if (status === 409) {
        if (!sid || attempt === 1) throw new EngineError(DOWN);
        sessionId = sid;
        continue;
      }
      if (status === 401) throw new EngineError('O Transmission recusou o usuário e a senha');
      if (status === 403) throw new EngineError('O Transmission recusou o acesso deste servidor');
      if (status !== 200) throw new EngineError(DOWN);
      let json: Rpc;
      try {
        json = JSON.parse(text) as Rpc;
      } catch {
        throw new EngineError(DOWN);
      }
      if (typeof json?.result !== 'string') throw new EngineError(DOWN);
      if (json.result !== 'success') throw new EngineError(`O Transmission recusou o pedido: ${scrub(json.result)}`);
      return json.arguments ?? {};
    }
    throw new EngineError(DOWN);
  }

  const addedOf = (r: Args): Added => {
    const h = (r['torrent-added'] ?? r['torrent-duplicate'])?.hashString;
    if (typeof h !== 'string' || !h) throw new EngineError(DOWN);
    return { hash: h.toLowerCase(), duplicate: !r['torrent-added'] };
  };

  const mapState = (t: RawTorrent): EngineState => {
    if (t.metadataPercentComplete < 1) return 'metadata';
    // error 1 e 2 são aviso/erro do rastreador (o torrent segue baixando); só 3 é erro local
    if (t.error === 3) return 'error';
    // com ratio-limit 0 o Transmission PARA o torrent ao concluir: status 0 sem nada a baixar é concluído, não pausado.
    // Sem `sizeWhenDone` (nada marcado) o `leftUntilDone` também é 0, e isso não é concluído
    if (t.status === 0) return t.leftUntilDone === 0 && Number(t.sizeWhenDone) > 0 ? 'complete' : 'paused';
    if (t.status === 4) return 'downloading';
    if (t.status === 5 || t.status === 6) return t.leftUntilDone === 0 ? 'complete' : 'downloading';
    return 'queued';
  };

  // O daemon é de fora: resposta torta vira valor neutro em vez de derrubar a passada dos torrents seguintes
  const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  const bytes = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

  const toStatus = (t: RawTorrent): EngineStatus => {
    const state = mapState(t);
    const raw: Partial<RawFile>[] = Array.isArray(t.files) ? t.files : [];
    const stats: ({ wanted?: boolean } | null)[] = Array.isArray(t.fileStats) ? t.fileStats : [];
    return {
      hash: String(t.hashString).toLowerCase(),
      name: typeof t.name === 'string' ? t.name : null,
      state,
      files: state === 'metadata' ? null : raw.map((f, index) => ({ index, path: typeof f?.name === 'string' ? f.name : '', size: bytes(f?.length) })),
      downloaded: Math.min(Number.MAX_SAFE_INTEGER, Math.round(raw.reduce((sum, f, i) => (stats[i]?.wanted ? sum + count(f?.bytesCompleted) : sum), 0))),
      rate: count(t.rateDownload),
      peers: count(t.peersConnected),
      etaSeconds: typeof t.eta === 'number' && t.eta >= 0 ? t.eta : null,
      error: state === 'error' ? localError(t.errorString) : null,
      downloadDir: typeof t.downloadDir === 'string' ? t.downloadDir : null,
    };
  };

  return {
    available: true,
    async fetchMetadata(magnet, downloadDir) {
      const added = addedOf(await rpc('torrent-add', { filename: magnet, 'download-dir': downloadDir, paused: false }));
      // o duplicado é o torrent que já estava no motor: fica como está, e quem chamou decide
      if (added.duplicate) return added;
      try {
        // 1 KB/s até a escolha dos arquivos
        await rpc('torrent-set', { ids: [added.hash], downloadLimited: true, downloadLimit: 1 });
      } catch (e) {
        // sem o limite o torrent baixaria tudo sem ninguém vigiar: o que acabamos de adicionar sai
        // se o próprio torrent-add estourar o prazo depois de o Transmission já ter adicionado, o cliente não limpa: a API remove pelo btih no catch do addMagnet (service.ts, removeOrphan)
        await rpc('torrent-remove', { ids: [added.hash], 'delete-local-data': true }).catch(() => undefined);
        throw e;
      }
      return added;
    },
    async addAndStart(metainfo, downloadDir, choice: FileChoice) {
      return addedOf(
        await rpc('torrent-add', {
          metainfo: metainfo.toString('base64'),
          'download-dir': downloadDir,
          paused: false,
          'files-wanted': choice.wanted,
          'files-unwanted': choice.unwanted,
        }),
      );
    },
    async startWanted(hash, choice) {
      await rpc('torrent-set', { ids: [hash], 'files-wanted': choice.wanted, 'files-unwanted': choice.unwanted, downloadLimited: false });
      await rpc('torrent-start', { ids: [hash] });
    },
    async pause(hash) {
      await rpc('torrent-stop', { ids: [hash] });
    },
    async resume(hash) {
      await rpc('torrent-start', { ids: [hash] });
    },
    async remove(hash, deleteData) {
      await rpc('torrent-remove', { ids: [hash], 'delete-local-data': deleteData });
    },
    async status(hashes) {
      const r = await rpc('torrent-get', { ids: hashes, fields: FIELDS });
      return (r.torrents ?? []).map(toStatus);
    },
  };
}
