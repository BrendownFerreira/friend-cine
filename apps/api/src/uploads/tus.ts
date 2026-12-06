import { ACTOR_HEADER, decodeActor, UPLOAD_PATH, UploadMetadataSchema, type UploadMetadata } from '@friend-cine/shared';
import { FileStore } from '@tus/file-store';
import { Server, type Upload } from '@tus/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { recordActivity } from '../activity.js';
import { originalDestination } from '../catalog/originals.js';
import { insertIncoming, returnSourceToIncoming, suggestFromFilename } from '../catalog/incoming-store.js';
import { resolveInside } from '../catalog/paths.js';
import { VIDEO_EXT } from '../catalog/scanner.js';
import type { CatalogContext } from '../catalog/plugin.js';
import { AppError } from '../errors.js';

/** Aborta o tus com o mesmo formato de erro da API. */
const abort = (status: number, code: string, message: string): never => {
  throw { status_code: status, body: JSON.stringify({ error: { code, message } }) };
};
const fromApp = (err: AppError): never => abort(err.status, err.code, err.message);

const CODE_BY_STATUS: Record<number, string> = {
  400: 'VALIDATION', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA',
};

type SourceCreated = Parameters<NonNullable<CatalogContext['hooks']['onSourceCreated']>>[0];

interface SourceRow { id: number; playable_id: number; path: string; size: number }

/** A pasta já foi criada (mkdirSync) em uploadRoutes; o mkdir assíncrono do construtor lançaria ENOENT fora de qualquer try se DATA_DIR sumisse logo depois. */
// @ts-expect-error o método é private no tipo, mas o construtor o chama pelo protótipo
class SyncDirFileStore extends FileStore {
  checkOrCreateDirectory(): void {}
}

export function uploadRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir, hooks } = ctx;

  const playableExists = (id: number) => !!db.prepare('SELECT 1 FROM playables WHERE id = ?').get(id);
  const originalOf = (playableId: number) =>
    db.prepare(`SELECT id, playable_id, path, size FROM sources WHERE playable_id = ? AND role = 'original'`).get(playableId) as SourceRow | undefined;
  const customAt = (playableId: number, slot: string) =>
    !!db.prepare(`SELECT 1 FROM sources WHERE playable_id = ? AND role = 'custom' AND slot = ?`).get(playableId, slot);
  // posição gerada ativa: o job da mídia gravaria `ready` na linha que viraria custom
  const slotBusy = (playableId: number, slot: string) =>
    !!db.prepare(`SELECT 1 FROM versions WHERE playable_id = ? AND slot = ? AND state <> 'off' AND origin IS NOT 'custom'`).get(playableId, slot);
  const BUSY = 'Essa posição está ativa com versão gerada; desative-a antes de enviar um arquivo próprio';

  /** Valida o que dá para validar já na criação; no fim o estado é conferido de novo. */
  function check(m: UploadMetadata) {
    if (m.playableId === undefined) return;
    if (m.slot === undefined && m.replaceOriginal !== true)
      throw new AppError('VALIDATION', 'Informe a posição ou a troca da original', 400);
    if (!playableExists(m.playableId)) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
    if (m.slot !== undefined && customAt(m.playableId, m.slot))
      throw new AppError('CONFLICT', 'Essa posição já tem um arquivo próprio; apague-o antes', 409);
    if (m.slot !== undefined && slotBusy(m.playableId, m.slot)) throw new AppError('CONFLICT', BUSY, 409);
    if (m.replaceOriginal === true && !originalOf(m.playableId))
      throw new AppError('CONFLICT', 'Esse item não tem original para trocar', 409);
  }

  const actorOf = (req: Request): string => {
    const actor = decodeActor(req.headers.get(ACTOR_HEADER) ?? undefined);
    return actor ?? abort(400, 'VALIDATION', 'Informe seu apelido');
  };
  const parseMeta = (raw: Upload['metadata']): UploadMetadata => {
    const r = UploadMetadataSchema.safeParse(raw ?? {});
    return r.success ? r.data : abort(400, 'VALIDATION', 'Metadados do envio inválidos');
  };

  const incomingDir = path.join(dataDir, 'incoming');
  mkdirSync(incomingDir, { recursive: true });

  const addIncoming = (actor: string, filename: string, rel: string, size: number) =>
    db.transaction(() => {
      const id = insertIncoming(db, { path: rel, originalName: filename, size, ...suggestFromFilename(filename) });
      recordActivity(db, {
        actor, entity: 'incoming', entityId: id, action: 'upload', before: null, after: { filename, size },
        summary: `Arquivo "${filename}" enviado para a entrada`,
      });
    })();

  /** Rename como último passo da transação: se falhar, o banco volta. */
  const moveIn = (fromRel: string, toRel: string) => {
    const to = resolveInside(dataDir, toRel);
    mkdirSync(path.dirname(to), { recursive: true });
    renameSync(resolveInside(dataDir, fromRel), to);
  };

  const insertSource = (playableId: number, role: 'original' | 'custom', slot: string | null, size: number) => {
    const now = new Date().toISOString();
    return Number(db.prepare(
      `INSERT INTO sources (playable_id, role, slot, path, size, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?, ?)`,
    ).run(playableId, role, slot, size, now, now).lastInsertRowid);
  };
  // mesma regra do classify: só extensão de vídeo, senão .mkv
  const extOf = (filename: string) => {
    const e = /\.[A-Za-z0-9]+$/.exec(filename)?.[0].toLowerCase();
    return e && VIDEO_EXT.has(e) ? e : '.mkv';
  };

  function addCustom(actor: string, m: UploadMetadata, rel: string, size: number): SourceCreated {
    const playableId = m.playableId!;
    const slot = m.slot!;
    const sourceId = db.transaction(() => {
      if (!playableExists(playableId)) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
      if (customAt(playableId, slot)) throw new AppError('CONFLICT', 'Essa posição já tem um arquivo próprio', 409);
      if (slotBusy(playableId, slot)) throw new AppError('CONFLICT', BUSY, 409);
      const id = insertSource(playableId, 'custom', slot, size);
      const dest = originalDestination(dataDir, playableId, id, extOf(m.filename));
      db.prepare('UPDATE sources SET path = ? WHERE id = ?').run(dest, id);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO versions (playable_id, slot, state, origin, source_id, created_at, updated_at) VALUES (?, ?, 'queued', 'custom', ?, ?, ?)
         ON CONFLICT(playable_id, slot) DO UPDATE SET state = 'queued', origin = 'custom', source_id = excluded.source_id,
           hls_dir = NULL, error = NULL, updated_at = excluded.updated_at`,
      ).run(playableId, slot, id, now, now);
      recordActivity(db, {
        actor, entity: 'source', entityId: id, action: 'upload', before: null, after: { playableId, slot, filename: m.filename, size },
        summary: `Arquivo próprio "${m.filename}" enviado para ${slot}`,
      });
      moveIn(rel, dest);
      return id;
    })();
    return { id: sourceId, playableId, role: 'custom', slot };
  }

  async function replaceOriginal(actor: string, m: UploadMetadata, rel: string, size: number): Promise<SourceCreated> {
    const playableId = m.playableId!;
    const old = originalOf(playableId);
    if (!old) throw new AppError('CONFLICT', 'Esse item não tem original para trocar', 409);
    // lê antes do gancho: cancelar o job de uma posição gerada a desliga, e ela sairia da lista
    const slots = (db.prepare(
      `SELECT slot FROM versions WHERE playable_id = ? AND origin = 'generated' AND slot <> 'original' AND state <> 'off'`,
    ).all(playableId) as { slot: string }[]).map((r) => r.slot);
    // só a fonte trocada: as posições custom das outras fontes seguem
    await hooks.beforeDeleteMedia?.({ playableIds: [], sourceIds: [old.id] });
    const newId = db.transaction(() => {
      // relê dentro da transação: durante o gancho outra troca pode ter vencido, e o SQLite reaproveita ids (por isso confere o path)
      const current = originalOf(playableId);
      if (!current || current.id !== old.id || current.path !== old.path)
        throw new AppError('CONFLICT', 'A original mudou durante a troca', 409);
      // as posições geradas ativas seguem para a nova; o gatilho do DELETE as desliga
      if (returnSourceToIncoming(db, dataDir, current) === null)
        app.log.warn({ playableId, sourceId: current.id, path: current.path }, 'Arquivo da original antiga não está no disco; nada voltou à entrada');
      db.prepare('DELETE FROM sources WHERE id = ?').run(old.id);
      const id = insertSource(playableId, 'original', null, size);
      const dest = originalDestination(dataDir, playableId, id, extOf(m.filename));
      db.prepare('UPDATE sources SET path = ? WHERE id = ?').run(dest, id);
      const now = new Date().toISOString();
      const up = db.prepare(
        `UPDATE versions SET state = 'queued', source_id = ?, origin = NULL, hls_dir = NULL, error = NULL, updated_at = ?
          WHERE playable_id = ? AND slot = ? AND origin IS NOT 'custom'`,
      );
      for (const slot of ['original', ...slots]) up.run(id, now, playableId, slot);
      recordActivity(db, {
        actor, entity: 'source', entityId: id, action: 'replace',
        before: { sourceId: old.id }, after: { sourceId: id, filename: m.filename, slots },
        summary: `Original trocada por "${m.filename}"`,
      });
      moveIn(rel, dest);
      return id;
    })();
    try {
      await rm(resolveInside(dataDir, `media/${playableId}/${old.id}`), { recursive: true, force: true });
    } catch (err) {
      app.log.warn({ err, playableId, sourceId: old.id }, 'Não foi possível remover a mídia da original antiga');
    }
    return { id: newId, playableId, role: 'original', slot: null, reactivate: slots };
  }

  const server = new Server({
    path: UPLOAD_PATH,
    datastore: new SyncDirFileStore({ directory: incomingDir, expirationPeriodInMilliseconds: 24 * 3600_000 }),
    // remux 4K passa de 80 GB
    maxSize: 200 * 1024 ** 3,
    // o arquivo concluído é gerenciado pelo catálogo; DELETE do cliente não pode apagá-lo
    disableTerminationForFinishedUploads: true,
    relativeLocation: true,
    async onIncomingRequest(req) {
      actorOf(req);
    },
    onResponseError(_req, err) {
      const e = err as { status_code?: number; body?: string; message?: string };
      const status = e.status_code ?? 500;
      // erros nossos já saem em JSON no formato da API
      if (e.body?.startsWith('{"error"')) return { status_code: status, body: e.body };
      const code = status >= 500 ? 'INTERNAL' : (CODE_BY_STATUS[status] ?? 'VALIDATION');
      const message = status >= 500 ? 'Erro interno' : (e.body ?? e.message ?? 'Requisição inválida').trim();
      return { status_code: status, body: JSON.stringify({ error: { code, message } }) };
    },
    async onUploadCreate(req, upload) {
      const actor = actorOf(req);
      const meta = parseMeta(upload.metadata);
      try {
        check(meta);
      } catch (err) {
        if (err instanceof AppError) fromApp(err);
        throw err;
      }
      return { metadata: { ...upload.metadata, actor } };
    },
    async onUploadFinish(_req, upload) {
      const meta = parseMeta(upload.metadata);
      const actor = upload.metadata?.actor ?? 'desconhecido';
      const rel = `incoming/${upload.id}`;
      const size = upload.size ?? upload.offset;
      let created: SourceCreated | undefined;
      try {
        if (meta.playableId === undefined) addIncoming(actor, meta.filename, rel, size);
        else {
          try {
            created = meta.slot !== undefined ? addCustom(actor, meta, rel, size) : await replaceOriginal(actor, meta, rel, size);
          } catch (err) {
            // qualquer falha: se o arquivo ainda está no disco, ele não se perde, vai para a entrada
            if (!existsSync(resolveInside(dataDir, rel))) throw err;
            app.log.warn({ err, uploadId: upload.id }, 'Envio concluído, mas não coube no destino; arquivo foi para a entrada');
            addIncoming(actor, meta.filename, rel, size);
          }
        }
      } catch (err) {
        app.log.error({ err, uploadId: upload.id }, 'Falha ao registrar o envio concluído');
        return abort(500, 'INTERNAL', 'Erro interno');
      }
      // o commit já aconteceu: falha de gancho não desfaz nem muda a resposta
      if (created) {
        try {
          hooks.onSourceCreated?.(created);
        } catch (err) {
          app.log.warn({ err, uploadId: upload.id }, 'Gancho onSourceCreated falhou');
        }
      }
      await rm(`${resolveInside(incomingDir, upload.id)}.json`, { force: true }).catch(() => undefined);
      return {};
    },
  });

  // o Fastify não deve consumir o corpo: o tus lê direto do stream
  app.addContentTypeParser('application/offset+octet-stream', (_req, _payload, done) => done(null));
  const handle = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.hijack();
    await server.handle(req.raw, reply.raw);
  };
  app.all(UPLOAD_PATH, handle);
  app.all(`${UPLOAD_PATH}/*`, handle);

  // envios parados expiram em 24 h; sem varrer, ficariam ocupando disco
  const sweep = setInterval(() => {
    server.cleanUpExpiredUploads().catch((err) => app.log.warn({ err }, 'Falha ao limpar envios expirados'));
  }, 3600_000).unref();
  app.addHook('onClose', async () => clearInterval(sweep));
}
