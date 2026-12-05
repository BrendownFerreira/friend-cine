import { ACTOR_HEADER, decodeActor, UPLOAD_PATH, UploadMetadataSchema, type UploadMetadata } from '@friend-cine/shared';
import { FileStore } from '@tus/file-store';
import { Server, type Upload } from '@tus/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { recordActivity } from '../activity.js';
import { originalDestination } from '../catalog/originals.js';
import { insertIncoming, returnSourceToIncoming, suggestFromFilename } from '../catalog/incoming-store.js';
import { resolveInside } from '../catalog/paths.js';
import type { CatalogContext } from '../catalog/plugin.js';
import { AppError } from '../errors.js';

/** Aborta o tus com o mesmo formato de erro da API. */
const abort = (status: number, code: string, message: string): never => {
  throw { status_code: status, body: JSON.stringify({ error: { code, message } }) };
};
const fromApp = (err: AppError): never => abort(err.status, err.code, err.message);

interface SourceRow { id: number; playable_id: number; path: string; size: number }

export function uploadRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir, hooks } = ctx;

  const playableExists = (id: number) => !!db.prepare('SELECT 1 FROM playables WHERE id = ?').get(id);
  const originalOf = (playableId: number) =>
    db.prepare(`SELECT id, playable_id, path, size FROM sources WHERE playable_id = ? AND role = 'original'`).get(playableId) as SourceRow | undefined;
  const customAt = (playableId: number, slot: string) =>
    !!db.prepare(`SELECT 1 FROM sources WHERE playable_id = ? AND role = 'custom' AND slot = ?`).get(playableId, slot);

  /** Valida o que dá para validar já na criação; no fim o estado é conferido de novo. */
  function check(m: UploadMetadata) {
    if (m.playableId === undefined) return;
    if (!playableExists(m.playableId)) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
    if (m.slot !== undefined && customAt(m.playableId, m.slot))
      throw new AppError('CONFLICT', 'Essa posição já tem um arquivo próprio; apague-o antes', 409);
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
  const extOf = (filename: string) => /\.[A-Za-z0-9]+$/.exec(filename)?.[0].toLowerCase() ?? '.mkv';

  function addCustom(actor: string, m: UploadMetadata, rel: string, size: number) {
    const playableId = m.playableId!;
    const slot = m.slot!;
    const sourceId = db.transaction(() => {
      if (!playableExists(playableId)) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
      if (customAt(playableId, slot)) throw new AppError('CONFLICT', 'Essa posição já tem um arquivo próprio', 409);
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
    hooks.onSourceCreated?.({ id: sourceId, playableId, role: 'custom', slot });
  }

  async function replaceOriginal(actor: string, m: UploadMetadata, rel: string, size: number) {
    const playableId = m.playableId!;
    const old = originalOf(playableId);
    if (!old) throw new AppError('CONFLICT', 'Esse item não tem original para trocar', 409);
    await hooks.beforeDeleteMedia?.({ playableIds: [playableId], sourceIds: [old.id] });
    const newId = db.transaction(() => {
      // relê dentro da transação: a original pode ter mudado durante o gancho
      const current = originalOf(playableId);
      if (current?.id !== old.id) throw new AppError('CONFLICT', 'A original mudou durante a troca', 409);
      // as posições ativas ligadas à antiga seguem para a nova; o gatilho do DELETE as desliga
      const slots = (db.prepare(
        `SELECT slot FROM versions WHERE playable_id = ? AND source_id = ? AND state <> 'off' AND slot <> 'original'`,
      ).all(playableId, old.id) as { slot: string }[]).map((r) => r.slot);
      returnSourceToIncoming(db, dataDir, old);
      db.prepare('DELETE FROM sources WHERE id = ?').run(old.id);
      const id = insertSource(playableId, 'original', null, size);
      const dest = originalDestination(dataDir, playableId, id, extOf(m.filename));
      db.prepare('UPDATE sources SET path = ? WHERE id = ?').run(dest, id);
      const now = new Date().toISOString();
      const up = db.prepare(
        `UPDATE versions SET state = 'queued', source_id = ?, origin = NULL, hls_dir = NULL, error = NULL, updated_at = ?
          WHERE playable_id = ? AND slot = ?`,
      );
      for (const slot of ['original', ...slots]) up.run(id, now, playableId, slot);
      recordActivity(db, {
        actor, entity: 'source', entityId: id, action: 'replace',
        before: { sourceId: old.id, path: old.path }, after: { sourceId: id, path: dest, slots },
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
    hooks.onSourceCreated?.({ id: newId, playableId, role: 'original', slot: null });
  }

  const server = new Server({
    path: UPLOAD_PATH,
    datastore: new FileStore({ directory: incomingDir }),
    relativeLocation: true,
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
      try {
        if (meta.playableId === undefined) addIncoming(actor, meta.filename, rel, size);
        else {
          try {
            if (meta.slot !== undefined) addCustom(actor, meta, rel, size);
            else await replaceOriginal(actor, meta, rel, size);
          } catch (err) {
            if (!(err instanceof AppError)) throw err;
            // o estado mudou desde a criação: o arquivo não se perde, vai para a entrada
            app.log.warn({ err, uploadId: upload.id }, 'Envio concluído, mas o destino mudou; arquivo foi para a entrada');
            addIncoming(actor, meta.filename, rel, size);
          }
        }
      } catch (err) {
        app.log.error({ err, uploadId: upload.id }, 'Falha ao registrar o envio concluído');
        return abort(500, 'INTERNAL', 'Erro interno');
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
}
