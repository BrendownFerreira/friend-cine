import { IMDB_INVALID, parseImdbId, TORRENT_FILE_MAX_BYTES, type Torrent, type TorrentLookup, type TorrentState } from '@friend-cine/shared';
import type { FastifyBaseLogger } from 'fastify';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { recordActivity } from '../activity.js';
import { insertIncoming, suggestFromFilename, suggestionFromMatch } from '../catalog/incoming-store.js';
import { resolveInside } from '../catalog/paths.js';
import type { Db } from '../db/index.js';
import type { DiskGate } from '../disk/gate.js';
import { AppError } from '../errors.js';
import type { Prisma } from '../generated/mysql/client.js';
import { UNAVAILABLE as TMDB_OFF, type ImdbMatch, type TmdbClient } from '../tmdb/client.js';
import { parseTorrentFile } from './bencode.js';
import { EngineError, type Added, type EngineStatus, type FileChoice, type TorrentEngine } from './engine.js';
import { MAX_FILES, classifyFile, safeTorrentPath, uniquePath } from './files.js';
import { settleLeftovers } from './leftovers.js';
import { buildMagnet, canonicalMagnet, sanitizeMagnet } from './magnet.js';
import type { Actor } from '../actor.js';

export type TorrentEvent = 'torrents:progress' | 'torrents:changed';

export type TorrentService = {
  list(): Promise<Torrent[]>;
  addMagnet(uri: string, actor: Actor): Promise<Torrent>;
  addFile(filename: string, contentBase64: string, actor: Actor): Promise<Torrent>;
  /** `imdbId`: id do IMDb forçado (código ou endereço); resolvido no TMDB antes de iniciar, aplicado aos vídeos na entrega. */
  start(id: number, fileIds: number[], actor: Actor, imdbId?: string): Promise<Torrent>;
  control(id: number, action: 'pause' | 'resume' | 'cancel' | 'dismiss', actor: Actor): Promise<Torrent>;
  tick(): Promise<void>;
  reconcile(): Promise<void>;
  committed(): Promise<number>;
  /** Os arquivos do torrent do link sem baixar o conteúdo: pelo banco (download anterior) ou pelo motor, só os metadados. */
  lookup(magnet: string): Promise<TorrentLookup>;
  /** O resultado guardado da consulta (10 minutos) ou o do banco; nunca chama o motor. */
  lookupCached(infoHash: string): Promise<TorrentLookup | null>;
  readonly available: boolean;
};

export interface TorrentServiceOptions {
  db: Db;
  dataDir: string;
  engine: TorrentEngine;
  disk: DiskGate;
  emit: (event: TorrentEvent, payload: object) => void;
  log: FastifyBaseLogger;
  /** Sobrepõe a entrega dos arquivos de um torrent concluído (estado `delivering`); sem ela vale a entrega à Entrada. */
  deliver?: (id: number) => Promise<void>;
  /** Resolve o id do IMDb do início; sem ele, start com id responde 503. */
  tmdb?: Pick<TmdbClient, 'find'>;
  /** Prazo da consulta de um link pelo motor (padrão 60 s). */
  lookupTimeoutMs?: number;
}

type Row = Prisma.TorrentGetPayload<{ include: { files: true } }>;
type Base = Prisma.TorrentGetPayload<object>;
type Live = { rate: number; peers: number; etaSeconds: number | null };

const ACTIVE = ['metadata', 'choosing', 'queued', 'downloading', 'paused', 'delivering'];
const WATCHED = ['metadata', 'queued', 'downloading', 'paused'];
const COMMITTED = ['queued', 'downloading', 'paused'];
const LOST = 'O Transmission perdeu este torrent; adicione de novo';
const NO_FILE = 'O arquivo .torrent deste torrent sumiu; adicione de novo';
const STUCK = 'O Transmission ainda guarda este torrent de um card antigo e não o soltou; tente de novo';
const PROBING = 'Este torrent está sendo consultado agora; tente de novo em um minuto';
const IN_USE = 'Este torrent está em uso neste servidor; espere terminar e tente de novo';
const STALE = 'O Transmission ainda guarda um torrent antigo deste código e não o soltou; reinicie a API ou adicione-o pela Entrada';
const PROBE_BUSY = 'Já há uma consulta em andamento; tente de novo em um minuto';
const LOOKUP_TTL = 10 * 60_000;
const PROBE_DIR = /^consulta-([0-9a-f]{40})$/;
// 9 colunas × 1000 linhas = 9000 variáveis, abaixo do limite do SQLite (32766) e do MariaDB (65535)
const BATCH = 1000;
// a transação que grava a lista de arquivos: 20000 linhas num disco lento passam do prazo padrão de 15 s
const FILES_TX = { timeout: 120_000 };
const unavailable = (message: string) => new AppError('TORRENT_UNAVAILABLE', message, 503);
const int = (n: number) => Math.max(0, Math.round(n));
const sizeText = (n: number) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(1).replace('.', ',')} ${u[i]}`;
};
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
class Gone extends Error {}

type EngineFile = { index: number; path: string; size: number };
/** A lista de arquivos do motor com o mesmo tratamento do bencode.ts: repetido fica travado, e cada um é classificado como na Entrada. */
const classified = (list: EngineFile[]) => {
  const seen = new Set<string>();
  return list.map((f) => {
    const p = uniquePath(seen, f.path, f.index);
    return { index: f.index, path: p, size: f.size, ...classifyFile(p, f.size) };
  });
};

export function createTorrentService(opts: TorrentServiceOptions): TorrentService {
  const { db, dataDir, engine, disk, emit, log } = opts;
  const live = new Map<number, Live>();
  // info hashes entre a gravação do estado e o fim da chamada ao motor: o motor ainda não tem o hash e o `poll` não pode tomá-lo por
  // perdido. A chave é o hash (não o id) porque no addMagnet ela entra ANTES do `create`: no MariaDB uma leitura em outra conexão
  // já vê a linha antes de o `create` resolver
  const inFlight = new Set<string>();

  const dirOf = (id: number) => resolveInside(dataDir, `torrents/${id}`);
  const fileOf = (id: number) => resolveInside(dataDir, `torrents/${id}.torrent`);
  // a pasta da consulta é também a anotação em disco do código em consulta: a subida remove do motor o que achar (queda no meio)
  const probeDirOf = (infoHash: string) => resolveInside(dataDir, `torrents/consulta-${infoHash}`);
  // códigos em consulta pelo motor: adicionar e iniciar download do mesmo código dão 409 até o fim, senão o fim da consulta o apagaria
  const probing = new Set<string>();
  const looked = new Map<string, { at: number; value: TorrentLookup }>();
  const lookupMs = opts.lookupTimeoutMs ?? 60_000;
  const notProbing = (infoHash: string) => {
    if (probing.has(infoHash)) throw new AppError('CONFLICT', PROBING, 409);
  };

  // tudo que muda estado e fala com o motor (add, start, control) passa por esta fila: duas adições do mesmo hash, um cancel com um
  // start em voo e a checagem de disco do start não se atropelam. Uma API por banco, então a fila vive aqui. O `tick` fica de fora.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };

  /** Chamada ao motor: falha vira 503 com a mensagem do motor (fixa); erro que não é do motor não vaza texto. */
  const viaEngine = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw unavailable(err instanceof EngineError ? err.message : 'Falha ao falar com o Transmission');
    }
  };
  const needEngine = () => {
    if (!engine.available) throw unavailable('O torrent não está disponível neste servidor');
  };

  /** Quantas OUTRAS linhas ativas têm este info hash. */
  const twinsOf = (id: number, infoHash: string) => db.torrent.count({ where: { infoHash, id: { not: id }, state: { in: ACTIVE } } });

  /**
   * Adiciona ao motor e devolve o hash em minúsculas. Um hash que o motor ainda guarda (card velho com erro, start que estourou o prazo,
   * parada que falhou) volta como duplicado, com a pasta e a escolha do card velho: sem outra linha ativa dele, o torrent velho sai do
   * motor (sem os dados, que são do card velho) e entra de novo, na pasta e com a escolha deste card.
   */
  const addFresh = async (id: number, add: () => Promise<Added>): Promise<string> => {
    const first = await viaEngine(add);
    if (!first.duplicate) return first.hash.toLowerCase();
    if ((await twinsOf(id, first.hash.toLowerCase())) > 0) throw new AppError('CONFLICT', 'Este torrent já está baixando em outro card', 409);
    await engine.remove(first.hash, false).catch(() => {
      throw unavailable(STUCK);
    });
    const again = await viaEngine(add);
    if (again.duplicate) throw unavailable(STUCK);
    return again.hash.toLowerCase();
  };

  const toTorrent = (r: Row): Torrent => {
    const v = live.get(r.id);
    return {
      id: r.id, infoHash: r.infoHash, name: r.name, origin: r.origin as Torrent['origin'], state: r.state as TorrentState,
      totalSize: Number(r.totalSize), chosenSize: Number(r.chosenSize), downloaded: Number(r.downloaded),
      rate: v?.rate ?? 0, peers: v?.peers ?? 0, etaSeconds: v?.etaSeconds ?? null, error: r.error,
      videosInIncoming: r.files.filter((f) => f.incomingId !== null).length, addedBy: r.addedBy,
      files: [...r.files].sort((a, b) => a.fileIndex - b.fileIndex).map((f) => ({
        id: f.id, index: f.fileIndex, path: f.path, size: Number(f.size), kind: f.kind as Torrent['files'][number]['kind'],
        chosen: f.chosen !== 0, lockedReason: f.lockedReason,
      })),
      createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    };
  };

  const load = async (id: number): Promise<Row> => {
    const r = await db.torrent.findUnique({ where: { id }, include: { files: true } });
    if (!r) throw new AppError('NOT_FOUND', 'Torrent não encontrado', 404);
    return r;
  };
  const get = async (id: number) => toTorrent(await load(id));
  const changed = (torrentId: number) => emit('torrents:changed', { torrentId });

  const activeByHash = async (infoHash: string) => {
    const r = await db.torrent.findFirst({ where: { infoHash, state: { in: ACTIVE } }, include: { files: true } });
    return r ? toTorrent(r) : null;
  };

  const logged = (id: number, name: string, infoHash: string, origin: string, actor: Actor, tx: Prisma.TransactionClient | Db = db) =>
    recordActivity(tx, {
      actor, entity: 'torrent', entityId: id, action: 'create', before: null, after: { infoHash, origin, name },
      summary: `Torrent adicionado: ${name} (${infoHash})`,
    });

  /** Falha o torrent só se ele ainda está em `from` (nunca sobrescreve `canceled`); devolve se mudou. */
  const fail = async (id: number, message: string, from: string, announce = true): Promise<boolean> => {
    const r = await db.torrent.updateMany({ where: { id, state: from }, data: { state: 'failed', error: message, updatedAt: new Date() } });
    if (r.count === 0) return false;
    live.delete(id);
    if (announce) changed(id);
    return true;
  };

  async function insertFiles(tx: Prisma.TransactionClient, data: Prisma.TorrentFileCreateManyInput[]) {
    for (let i = 0; i < data.length; i += BATCH) await tx.torrentFile.createMany({ data: data.slice(i, i + BATCH) });
  }

  async function addMagnet(uri: string, actor: Actor): Promise<Torrent> {
    const { infoHash, name: dn, magnet } = canonicalMagnet(uri);
    needEngine();
    return serial(async () => {
      const dup = await activeByHash(infoHash);
      if (dup) return dup;
      notProbing(infoHash);
      const now = new Date();
      const name = dn ?? infoHash;
      const held = [infoHash];
      inFlight.add(infoHash);
      let id: number;
      try {
        ({ id } = await db.torrent.create({
          data: { infoHash, name, magnet, origin: 'magnet', state: 'metadata', addedBy: actor.name, createdAt: now, updatedAt: now },
        }));
        try {
          const hash = await addFresh(id, () => engine.fetchMetadata(sanitizeMagnet(uri), dirOf(id)));
          if (hash !== infoHash) {
            inFlight.add(hash); // a linha passa a ter o hash do motor: ele também fica protegido até o fim
            held.push(hash);
            await db.torrent.update({ where: { id }, data: { infoHash: hash } });
          }
        } catch (err) {
          await db.torrent.delete({ where: { id } });
          // o `torrent-add` pode ter estourado o prazo depois de o motor já ter o torrent: sem isto ele ficaria lá, sem o limite de 1 KB/s.
          // Sem os dados: o hash pode ser de um torrent já entregue cuja parada falhou, e o motor apagaria a pasta dele; sai só a pasta desta linha.
          await removeOrphan(id, infoHash).catch(() => {});
          throw err;
        }
      } finally {
        for (const h of held) inFlight.delete(h);
      }
      await logged(id, name, infoHash, 'magnet', actor);
      changed(id);
      return get(id);
    });
  }

  async function addFile(_filename: string, contentBase64: string, actor: Actor): Promise<Torrent> {
    if (contentBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64))
      throw new AppError('VALIDATION', 'O conteúdo do .torrent não está em base64 válido', 400);
    const buf = Buffer.from(contentBase64, 'base64');
    if (buf.length > TORRENT_FILE_MAX_BYTES) throw new AppError('VALIDATION', 'O arquivo .torrent passa de 10 MB', 400);
    const parsed = parseTorrentFile(buf);
    needEngine();
    return serial(async () => {
      const dup = await activeByHash(parsed.infoHash);
      if (dup) return dup;
      notProbing(parsed.infoHash);
      const now = new Date();
      const { id } = await db.$transaction(async (tx) => {
        const row = await tx.torrent.create({
          data: {
            infoHash: parsed.infoHash, name: parsed.name, magnet: buildMagnet(parsed.infoHash, parsed.name, parsed.trackers), origin: 'file',
            state: 'choosing', totalSize: BigInt(parsed.totalSize), addedBy: actor.name, createdAt: now, updatedAt: now,
          },
        });
        await insertFiles(
          tx,
          parsed.files.map((f) => {
            const c = classifyFile(f.path, f.size);
            return { torrentId: row.id, fileIndex: f.index, path: f.path, size: BigInt(f.size), kind: c.kind, chosen: c.chosen ? 1 : 0, lockedReason: c.lockedReason, createdAt: now };
          }),
        );
        return row;
      }, FILES_TX);
      try {
        await mkdir(path.dirname(fileOf(id)), { recursive: true });
        await writeFile(fileOf(id), buf, { mode: 0o600 });
      } catch (err) {
        await db.torrent.delete({ where: { id } });
        throw err;
      }
      await logged(id, parsed.name, parsed.infoHash, 'file', actor);
      changed(id);
      return get(id);
    });
  }

  /** O id do início resolvido: id de episódio vale pela série e pela temporada (um torrent tem vários episódios). */
  async function identityOf(imdbId: string | undefined): Promise<ImdbMatch | null> {
    if (imdbId === undefined) return null;
    const code = parseImdbId(imdbId);
    if (!code) throw new AppError('VALIDATION', IMDB_INVALID, 400);
    if (!opts.tmdb) throw new AppError('TMDB_UNAVAILABLE', TMDB_OFF, 503);
    return { ...(await opts.tmdb.find(code)), episode: null, episodeName: null };
  }

  async function startNow(id: number, fileIds: number[], imdbId?: string): Promise<Torrent> {
    needEngine();
    const row = await load(id);
    if (row.state !== 'choosing') throw new AppError('CONFLICT', 'Este torrent não está esperando a escolha', 409);
    notProbing(row.infoHash);
    const ids = new Set(fileIds);
    const chosen = row.files.filter((f) => ids.has(f.id));
    if (chosen.length === 0 || chosen.length !== ids.size || chosen.some((f) => f.lockedReason !== null))
      throw new AppError('VALIDATION', 'Escolha só vídeos e legendas liberados', 400);
    const identity = await identityOf(imdbId); // antes de mudar o estado: id que não resolve não deixa rastro
    const chosenSize = chosen.reduce((a, f) => a + Number(f.size), 0);
    await disk.check(chosenSize); // dentro da fila: o compromisso do start anterior já está gravado

    let metainfo: Buffer | null = null;
    if (row.origin === 'file') {
      try {
        metainfo = await readFile(fileOf(id));
      } catch {
        await fail(id, NO_FILE, 'choosing');
        throw new AppError('CONFLICT', NO_FILE, 409);
      }
    }

    const held = [row.infoHash];
    inFlight.add(row.infoHash);
    try {
      await db.$transaction(async (tx) => {
        const r = await tx.torrent.updateMany({
          where: { id, state: 'choosing' },
          data: { chosenSize: BigInt(chosenSize), state: 'queued', updatedAt: new Date(), ...(identity ? { identity: identity as unknown as Prisma.InputJsonValue } : {}) },
        });
        if (r.count === 0) throw new AppError('CONFLICT', 'Este torrent não está esperando a escolha', 409);
        await tx.torrentFile.updateMany({ where: { torrentId: id }, data: { chosen: 0 } });
        await tx.torrentFile.updateMany({ where: { torrentId: id, id: { in: [...ids] } }, data: { chosen: 1 } });
      });

      const choice: FileChoice = {
        wanted: chosen.map((f) => f.fileIndex),
        unwanted: row.files.filter((f) => !ids.has(f.id)).map((f) => f.fileIndex),
      };
      try {
        if (metainfo) {
          const mi = metainfo;
          const hash = await addFresh(id, () => engine.addAndStart(mi, dirOf(id), choice));
          if (hash !== row.infoHash) {
            inFlight.add(hash);
            held.push(hash);
            await db.torrent.update({ where: { id }, data: { infoHash: hash } });
          }
        } else await viaEngine(() => engine.startWanted(row.infoHash, choice));
      } catch (err) {
        await fail(id, err instanceof AppError ? err.message : 'Falha ao falar com o Transmission', 'queued');
        throw err;
      }
    } finally {
      for (const h of held) inFlight.delete(h);
    }
    changed(id);
    return get(id);
  }

  /**
   * Tira o torrent do motor com os dados (melhor esforço: falha só avisa), exceto se OUTRA linha ativa tem o mesmo info hash
   * (o torrent foi adicionado de novo depois de falhar): o motor guarda um torrent por hash e o `remove` apagaria o novo.
   */
  const removeFromEngine = async (id: number, infoHash: string) => {
    // em consulta, o motor guarda o torrent da consulta, não o deste card: o fim da consulta é quem o tira
    if (probing.has(infoHash) || (await twinsOf(id, infoHash)) > 0) return;
    // o motor só apaga os dados se nenhuma outra linha, mesmo encerrada, tem este hash: a pasta dela pode ser a que o motor guarda
    const others = await db.torrent.count({ where: { infoHash, id: { not: id } } });
    await engine.remove(infoHash, others === 0).catch(() => log.warn('Falha ao remover o torrent do motor'));
  };

  /** O torrent que o add deixou no motor sai sem os dados (salvo se outra linha ativa tem o hash); a pasta da linha nova sai à mão. */
  const removeOrphan = async (id: number, infoHash: string) => {
    if ((await twinsOf(id, infoHash)) === 0) await engine.remove(infoHash, false).catch(() => log.warn('Falha ao remover o torrent do motor'));
    await rm(dirOf(id), { recursive: true, force: true });
  };

  /**
   * A pasta deste card é onde o motor grava o torrent de outra linha ativa do mesmo hash? Acontece com linha readicionada antes de o
   * duplicado ser tratado no add. Sem resposta do motor, na dúvida é.
   */
  const dirInUse = async (id: number, infoHash: string): Promise<boolean> => {
    if ((await twinsOf(id, infoHash)) === 0) return false;
    const st = await engine.status([infoHash]).catch(() => null);
    return !st || st.some((s) => s.downloadDir === null || path.resolve(s.downloadDir) === dirOf(id));
  };

  /** O que um torrent encerrado deixa: o motor (se `fromEngine`), a pasta `torrents/<id>` (salvo se outro card ativo grava nela) e o `.torrent`. Qualquer falha do motor é só aviso. */
  const cleanup = async (id: number, infoHash: string, fromEngine: boolean) => {
    live.delete(id);
    if (fromEngine) await removeFromEngine(id, infoHash);
    if (await dirInUse(id, infoHash)) log.warn({ torrentId: id }, 'A pasta do torrent fica: outro card do mesmo hash grava nela');
    else await rm(dirOf(id), { recursive: true, force: true });
    await rm(fileOf(id), { force: true });
  };

  const MOVE = {
    pause: { from: ['queued', 'downloading'], to: 'paused', settled: ['paused'] },
    // o `tick` pode já ter levado o torrent retomado adiante (paused -> downloading, ou concluído -> delivering)
    resume: { from: ['paused'], to: 'queued', settled: ['queued', 'downloading', 'delivering'] },
  } as const;
  const CANCELABLE = ['metadata', 'choosing', 'queued', 'downloading', 'paused', 'failed'];
  const DISMISSABLE = ['done', 'canceled', 'failed'];

  async function controlNow(id: number, action: 'pause' | 'resume' | 'cancel' | 'dismiss', actor: Actor): Promise<Torrent> {
    const row = await load(id);
    const conflict = (m = 'Este torrent não admite esta ação agora') => new AppError('CONFLICT', m, 409);

    if (action === 'pause' || action === 'resume') {
      const { from, to, settled } = MOVE[action];
      if (!(from as readonly string[]).includes(row.state)) throw conflict();
      needEngine();
      await viaEngine(() => (action === 'pause' ? engine.pause(row.infoHash) : engine.resume(row.infoHash)));
      // o `tick` pode ter mudado o estado (queued -> downloading) durante a chamada ao motor: vale qualquer estado de origem
      const r = await db.torrent.updateMany({ where: { id, state: { in: [...from] } }, data: { state: to, updatedAt: new Date() } });
      if (r.count === 0 && !(settled as readonly string[]).includes((await load(id)).state)) throw conflict();
    } else if (action === 'dismiss') {
      if (!DISMISSABLE.includes(row.state)) throw conflict('Só dá para dispensar um torrent concluído, cancelado ou com erro');
      const now = new Date();
      const r = await db.torrent.updateMany({ where: { id, state: row.state, dismissedAt: null }, data: { dismissedAt: now, updatedAt: now } });
      if (r.count === 0) throw conflict();
      // o card some para todos: o que sobrou do download sai junto (`done` já entregou os arquivos; a pasta sai pelo `settleLeftovers`).
      // `canceled` já saiu do motor no cancel
      if (row.state === 'failed') await cleanup(id, row.infoHash, true);
      else if (row.state === 'canceled') await cleanup(id, row.infoHash, false);
    } else {
      if (!CANCELABLE.includes(row.state)) throw conflict();
      await db.$transaction(async (tx) => {
        const r = await tx.torrent.updateMany({ where: { id, state: row.state }, data: { state: 'canceled', updatedAt: new Date() } });
        if (r.count === 0) throw conflict();
        await recordActivity(tx, {
          actor, entity: 'torrent', entityId: id, action: 'cancel', before: { state: row.state }, after: { state: 'canceled' },
          summary: `Torrent cancelado: ${row.name} (${row.infoHash})`,
        });
      });
      await cleanup(id, row.infoHash, true);
    }
    changed(id);
    return get(id);
  }

  /**
   * Entrega à Entrada os vídeos escolhidos de um torrent em `delivering`. Idempotente (reinício da API no meio): só age em
   * `delivering`, pula vídeo já ligado a uma linha da Entrada, e entrega, `incoming_id`, atividades e o estado `done` valem juntos
   * numa transação. Nunca lança: falha vira `failed` (com a guarda de estado).
   */
  async function deliverNow(id: number): Promise<void> {
    try {
      const row = await db.torrent.findUnique({ where: { id }, include: { files: true } });
      if (!row || row.state !== 'delivering') return;
      // o motor para de semear e mantém os arquivos; falha dele é só aviso
      await engine.remove(row.infoHash, false).catch(() => log.warn('Falha ao parar o torrent no motor'));

      const dir = dirOf(id);
      const videos = row.files.filter((f) => f.kind === 'video' && f.chosen !== 0 && f.incomingId === null).sort((a, b) => a.fileIndex - b.fileIndex);
      for (const f of videos) {
        let ok = false;
        try {
          ok = safeTorrentPath(f.path) && existsSync(resolveInside(dir, f.path)); // estritamente dentro de torrents/<id>
        } catch {
          // caminho recusado: ok continua falso
        }
        if (!ok) {
          await fail(id, `Arquivo ausente: ${baseName(f.path)}`, 'delivering');
          return;
        }
      }

      await db.$transaction(async (tx) => {
        const now = new Date();
        // trava o estado primeiro: duas entregas simultâneas, a segunda desfaz tudo
        const r = await tx.torrent.updateMany({ where: { id, state: 'delivering' }, data: { state: 'done', error: null, updatedAt: now } });
        if (r.count === 0) throw new Gone();
        const identity = row.identity as unknown as ImdbMatch | null;
        for (const f of videos) {
          const name = baseName(f.path);
          // com id forçado, a temporada pode estar no nome do torrent ou da pasta do arquivo
          const suggested = identity
            ? suggestionFromMatch(identity, name, { texts: [path.posix.basename(path.posix.dirname(f.path)), row.name], season: identity.season })
            : suggestFromFilename(name);
          const incomingId = await insertIncoming(tx, { path: `torrents/${id}/${f.path}`, originalName: name, size: Number(f.size), ...suggested });
          await tx.torrentFile.update({ where: { id: f.id }, data: { incomingId } });
          await recordActivity(tx, {
            actor: { name: row.addedBy, accountId: null }, entity: 'incoming', entityId: incomingId, action: 'upload', before: null, after: { filename: name, size: Number(f.size) },
            summary: `Arquivo "${name}" baixado do torrent para a entrada`,
          });
        }
        await recordActivity(tx, {
          actor: { name: row.addedBy, accountId: null }, entity: 'torrent', entityId: id, action: 'download', before: { state: 'delivering' }, after: { state: 'done' },
          summary: `Torrent baixado: ${row.name} (${sizeText(Number(row.chosenSize))})`,
        });
      });
      changed(id);
      await settleLeftovers(db, dataDir, id, log);
    } catch (err) {
      if (err instanceof Gone) return;
      log.error({ torrentId: id }, 'Falha ao entregar os arquivos do torrent');
      await fail(id, 'Falha ao entregar os arquivos', 'delivering').catch(() => {});
    }
  }
  const deliver = opts.deliver ?? deliverNow;

  /** Lê o motor dos torrents em andamento e põe o banco em dia. */
  async function poll(announce: boolean): Promise<void> {
    const rows = await db.torrent.findMany({ where: { state: { in: WATCHED } } });
    if (rows.length === 0) return;
    // quem estava a caminho do motor quando a leitura começou: o retrato dele não tem esse hash, mesmo que a entrega termine antes do laço
    const flying = new Set(inFlight);
    let statuses: EngineStatus[];
    try {
      statuses = await engine.status(rows.map((r) => r.infoHash));
    } catch {
      log.warn('Falha ao ler o estado do torrent no motor'); // nunca o erro: pode trazer endereço
      return;
    }
    const byHash = new Map(statuses.map((s) => [s.hash.toLowerCase(), s]));
    for (const row of rows) {
      if (flying.has(row.infoHash) || inFlight.has(row.infoHash)) continue; // o motor ainda não tem (ou acabou de receber) este hash
      const st = byHash.get(row.infoHash);
      const was = row.state;
      if (!st) {
        await fail(row.id, LOST, was, announce);
        continue;
      }
      if (st.state === 'error') {
        await fail(row.id, st.error ?? 'Erro no Transmission', was, announce);
        continue;
      }
      const progress = (state: string, downloaded: number) => {
        if (announce) emit('torrents:progress', { torrentId: row.id, state, downloaded, rate: int(st.rate), peers: int(st.peers), etaSeconds: st.etaSeconds });
      };
      const keepLive = () => live.set(row.id, { rate: int(st.rate), peers: int(st.peers), etaSeconds: st.etaSeconds });

      if (was === 'metadata') {
        if (!st.files) {
          keepLive();
          progress('metadata', 0);
        } else if (st.files.length > MAX_FILES) {
          if (await fail(row.id, 'Torrent com arquivos demais', was, announce))
            await engine.remove(row.infoHash, true).catch(() => log.warn('Falha ao remover o torrent do motor'));
        } else if (await promoteToChoosing(row, st.files, st.name)) {
          keepLive();
          progress('choosing', 0);
          if (announce) changed(row.id);
        }
        continue;
      }

      const next = st.state === 'complete' ? 'delivering' : st.state === 'metadata' ? was : st.state;
      const downloaded = int(st.downloaded);
      const r = await db.torrent.updateMany({ where: { id: row.id, state: was }, data: { state: next, downloaded: BigInt(downloaded), updatedAt: new Date() } });
      if (r.count === 0) continue; // mudou no meio da leitura (cancelado, pausado…): vale o que está no banco
      if (next === 'delivering') live.delete(row.id);
      else {
        keepLive();
        progress(next, downloaded);
      }
      if (announce && next !== was) changed(row.id);
      if (next === 'delivering')
        void deliver(row.id).catch(() => {
          log.error({ torrentId: row.id }, 'Falha ao entregar os arquivos do torrent');
          return fail(row.id, 'Falha ao entregar os arquivos', 'delivering').catch(() => {});
        });
    }
  }

  /** Metadados de um magnet chegaram: grava os arquivos com as mesmas travas da leitura do .torrent e pausa o motor. */
  async function promoteToChoosing(row: Base, list: EngineFile[], name: string | null): Promise<boolean> {
    const now = new Date();
    const files = classified(list).map((f) => (
      { torrentId: row.id, fileIndex: f.index, path: f.path, size: BigInt(f.size), kind: f.kind, chosen: f.chosen ? 1 : 0, lockedReason: f.lockedReason, createdAt: now }
    ));
    const moved = await db.$transaction(async (tx) => {
      const r = await tx.torrent.updateMany({
        where: { id: row.id, state: 'metadata' },
        data: { state: 'choosing', name: name ?? row.name, totalSize: files.reduce((a, f) => a + f.size, 0n), updatedAt: now },
      });
      if (r.count === 0) return false;
      if ((await tx.torrentFile.count({ where: { torrentId: row.id } })) === 0) await insertFiles(tx, files);
      return true;
    }, FILES_TX);
    // melhor esforço: sem pausa o motor só gasta o 1 KB/s do limite; o "Baixar" escolhe os arquivos de qualquer forma
    if (moved) await engine.pause(row.infoHash).catch(() => {});
    return moved;
  }

  /** Os arquivos de um download anterior deste código (`torrent_files`), do card mais novo que os tem. */
  async function fromDb(infoHash: string): Promise<TorrentLookup | null> {
    const r = await db.torrent.findFirst({ where: { infoHash, files: { some: {} } }, include: { files: true }, orderBy: { id: 'desc' } });
    if (!r) return null;
    const files = [...r.files].sort((a, b) => a.fileIndex - b.fileIndex);
    return { infoHash, name: r.name, files: files.map((f) => ({ index: f.fileIndex, path: f.path, size: Number(f.size), kind: f.kind as TorrentLookup['files'][number]['kind'] })) };
  }

  async function lookupCached(infoHash: string): Promise<TorrentLookup | null> {
    const hit = looked.get(infoHash);
    if (hit && Date.now() - hit.at < LOOKUP_TTL) return hit.value;
    return fromDb(infoHash);
  }

  /** Tira do motor o torrent da consulta e apaga a pasta dela; se o motor falhar, a pasta (a anotação) fica e a subida tenta de novo. */
  const endProbe = async (infoHash: string, deleteData: boolean) => {
    try {
      await engine.remove(infoHash, deleteData);
      await rm(probeDirOf(infoHash), { recursive: true, force: true });
    } catch {
      log.warn('Falha ao tirar do motor o torrent da consulta; ele sai na próxima subida');
    } finally {
      probing.delete(infoHash);
    }
  };

  /** Espera os metadados da consulta (fora da fila) e pausa o torrent assim que chegam, como o `promoteToChoosing`. */
  async function waitFiles(infoHash: string): Promise<{ name: string | null; files: EngineFile[] }> {
    const until = Date.now() + lookupMs;
    for (;;) {
      const st = (await viaEngine(() => engine.status([infoHash])))[0];
      if (st?.files) {
        await engine.pause(infoHash).catch(() => {}); // melhor esforço: o torrent sai logo em seguida
        return { name: st.name, files: st.files };
      }
      if (st?.state === 'error') throw unavailable(st.error ?? 'Erro no Transmission');
      if (Date.now() >= until) throw new AppError('TORRENT_UNAVAILABLE', 'O torrent não respondeu a tempo; tente de novo', 504);
      await new Promise((r) => setTimeout(r, Math.min(1000, lookupMs / 20)));
    }
  }

  /**
   * Consulta pelo motor: adicionar e remover passam pela fila, a espera fica fora dela. O torrent entra a 1 KB/s na pasta própria da
   * consulta e sai com os dados no fim, com resultado ou sem. Um código que o motor já tinha (`duplicate`) não é tocado.
   */
  async function probe(infoHash: string, magnet: string, name: string | null): Promise<TorrentLookup> {
    const dir = probeDirOf(infoHash);
    const known = await serial(async () => {
      const k = await fromDb(infoHash);
      if (k) return k;
      if ((await db.torrent.count({ where: { infoHash, state: { in: ACTIVE } } })) > 0) throw new AppError('CONFLICT', IN_USE, 409);
      const made = await mkdir(dir, { recursive: true }); // undefined: a pasta já estava lá (anotação de uma consulta que não saiu)
      probing.add(infoHash);
      let added: Added;
      try {
        added = await viaEngine(() => engine.fetchMetadata(magnet, dir));
      } catch (err) {
        // o add pode ter estourado o prazo depois de o motor já ter o torrent; sem os dados, como o removeOrphan
        await endProbe(infoHash, false);
        throw err;
      }
      if (added.duplicate) {
        probing.delete(infoHash);
        if (made) await rm(dir, { recursive: true, force: true });
        // linha ativa do código já deu IN_USE acima (dentro da fila nada a cria no meio): o que o motor guarda é de um card encerrado
        throw new AppError('CONFLICT', STALE, 409);
      }
      return null;
    });
    if (known) return known;
    try {
      const st = await waitFiles(infoHash);
      if (st.files.length > MAX_FILES) throw new AppError('VALIDATION', 'Torrent com arquivos demais', 400);
      const value: TorrentLookup = {
        infoHash, name: st.name ?? name ?? infoHash, files: classified(st.files).map((f) => ({ index: f.index, path: f.path, size: f.size, kind: f.kind })),
      };
      const now = Date.now();
      for (const [k, v] of looked) if (now - v.at >= LOOKUP_TTL) looked.delete(k);
      looked.set(infoHash, { at: now, value });
      return value;
    } finally {
      await serial(() => endProbe(infoHash, true));
    }
  }

  // uma consulta pelo motor por vez, sem fila: o mesmo código reaproveita a que está em curso, outro código recebe 409
  let current: { infoHash: string; p: Promise<TorrentLookup> } | null = null;
  async function lookup(uri: string): Promise<TorrentLookup> {
    const { infoHash, name, magnet } = canonicalMagnet(uri);
    const cached = await lookupCached(infoHash);
    if (cached) return cached;
    needEngine();
    if (current) {
      if (current.infoHash === infoHash) return current.p;
      throw new AppError('CONFLICT', PROBE_BUSY, 409);
    }
    const run = { infoHash, p: probe(infoHash, magnet, name) };
    current = run;
    try {
      return await run.p;
    } finally {
      if (current === run) current = null;
    }
  }

  /** Consultas que uma queda da API deixou no meio: o torrent sai do motor se ainda grava na pasta da consulta, e a pasta sai. */
  async function sweepProbes(): Promise<void> {
    const names = await readdir(resolveInside(dataDir, 'torrents')).catch(() => [] as string[]);
    for (const n of names) {
      const hash = PROBE_DIR.exec(n)?.[1];
      if (!hash) continue;
      const dir = probeDirOf(hash);
      try {
        const st = (await engine.status([hash]))[0];
        if (st?.downloadDir && path.resolve(st.downloadDir) === dir) await engine.remove(hash, true);
        await rm(dir, { recursive: true, force: true });
      } catch {
        log.warn('Falha ao tirar do motor o torrent de uma consulta interrompida; fica para a próxima subida');
      }
    }
  }

  return {
    available: engine.available,
    async list() {
      const rows = await db.torrent.findMany({ where: { dismissedAt: null }, include: { files: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      return rows.map(toTorrent);
    },
    addMagnet,
    addFile,
    start: (id, fileIds, _actor, imdbId) => serial(() => startNow(id, fileIds, imdbId)),
    control: (id, action, actor) => serial(() => controlNow(id, action, actor)),
    tick: () => poll(true),
    lookup,
    lookupCached,
    async reconcile() {
      await sweepProbes();
      await poll(false);
      // a API caiu no meio de uma entrega: o `poll` não lê `delivering`, então retoma daqui
      const rows = await db.torrent.findMany({ where: { state: 'delivering' }, select: { id: true } });
      for (const r of rows) await deliver(r.id).catch(() => fail(r.id, 'Falha ao entregar os arquivos', 'delivering').catch(() => {}));
    },
    async committed() {
      const rows = await db.torrent.findMany({ where: { state: { in: COMMITTED } }, select: { chosenSize: true, downloaded: true } });
      return rows.reduce((a, r) => a + Math.max(0, Number(r.chosenSize) - Number(r.downloaded)), 0);
    },
  };
}
