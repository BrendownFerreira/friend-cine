import { UPLOAD_PATH, UploadMetadataSchema, type Permission, type UploadMetadata } from '@friend-cine/shared';
import { FileStore } from '@tus/file-store';
import { Server, type Upload } from '@tus/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { recordActivity } from '../activity.js';
import type { Actor } from '../actor.js';
import { readSessionCookie, requirePermission } from '../auth/guard.js';
import { readSession } from '../auth/sessions.js';
import { originalDestination } from '../catalog/originals.js';
import { insertIncoming, returnSourceToIncoming, suggestFromFilename } from '../catalog/incoming-store.js';
import { lockPlayable, NOT_CUSTOM, type Tx } from '../catalog/mappers.js';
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

/** A pasta já foi criada (mkdirSync) em uploadRoutes; o mkdir assíncrono do construtor lançaria ENOENT fora de qualquer try se DATA_DIR sumisse logo depois. */
// @ts-expect-error o método é private no tipo, mas o construtor o chama pelo protótipo
class SyncDirFileStore extends FileStore {
  checkOrCreateDirectory(): void {}
}

export function uploadRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir, hooks } = ctx;

  const select = { id: true } as const;
  const playableExists = async (id: number) => !!(await db.playable.findUnique({ where: { id }, select }));
  const originalOf = (tx: Tx, playableId: number) =>
    tx.source.findFirst({ where: { playableId, role: 'original' }, select: { id: true, playableId: true, path: true, size: true } });
  const customAt = async (tx: Tx, playableId: number, slot: string) =>
    !!(await tx.source.findFirst({ where: { playableId, role: 'custom', slot }, select }));
  // posição gerada ativa: o job da mídia gravaria `ready` na linha que viraria custom
  const slotBusy = async (tx: Tx, playableId: number, slot: string) =>
    !!(await tx.version.findFirst({ where: { playableId, slot, state: { not: 'off' }, ...NOT_CUSTOM }, select }));
  const BUSY = 'Essa posição está ativa com versão gerada; desative-a antes de enviar um arquivo próprio';

  /** Valida o que dá para validar já na criação; no fim o estado é conferido de novo. */
  async function check(m: UploadMetadata) {
    if (m.playableId === undefined) return;
    if (m.slot === undefined && m.replaceOriginal !== true)
      throw new AppError('VALIDATION', 'Informe a posição ou a troca da original', 400);
    if (!(await playableExists(m.playableId))) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
    if (m.slot !== undefined && (await customAt(db, m.playableId, m.slot)))
      throw new AppError('CONFLICT', 'Essa posição já tem um arquivo próprio; apague-o antes', 409);
    if (m.slot !== undefined && (await slotBusy(db, m.playableId, m.slot))) throw new AppError('CONFLICT', BUSY, 409);
    if (m.replaceOriginal === true && !(await originalOf(db, m.playableId)))
      throw new AppError('CONFLICT', 'Esse item não tem original para trocar', 409);
  }

  // arquivo novo vai para a Entrada; arquivo próprio ou troca da original (com playableId) é da mídia
  const permissionFor = (hasPlayable: boolean): Permission => (hasPlayable ? 'media.manage' : 'incoming.manage');
  /** Conta da sessão do pedido do tus, para conferir a permissão pelos metadados lidos e gravar quem enviou. */
  const sessionAccount = async (req: Request) => {
    const token = readSessionCookie(req.headers.get('cookie') ?? undefined);
    const account = token ? await readSession(db, token) : null;
    return account ?? abort(401, 'UNAUTHORIZED', 'Entre com a sua conta');
  };
  const parseMeta = (raw: Upload['metadata']): UploadMetadata => {
    const r = UploadMetadataSchema.safeParse(raw ?? {});
    return r.success ? r.data : abort(400, 'VALIDATION', 'Metadados do envio inválidos');
  };

  const incomingDir = path.join(dataDir, 'incoming');
  mkdirSync(incomingDir, { recursive: true });

  const addIncoming = (actor: Actor, filename: string, rel: string, size: number) =>
    db.$transaction(async (tx) => {
      const id = await insertIncoming(tx, { path: rel, originalName: filename, size, ...suggestFromFilename(filename) });
      await recordActivity(tx, {
        actor, entity: 'incoming', entityId: id, action: 'upload', before: null, after: { filename, size },
        summary: `Arquivo "${filename}" enviado para a entrada`,
      });
    });

  /** Rename como último passo da transação: se falhar, o banco volta. */
  const moveIn = (fromRel: string, toRel: string) => {
    const to = resolveInside(dataDir, toRel);
    mkdirSync(path.dirname(to), { recursive: true });
    renameSync(resolveInside(dataDir, fromRel), to);
  };

  const insertSource = async (tx: Tx, playableId: number, role: 'original' | 'custom', slot: string | null, size: number) => {
    const now = new Date();
    return (await tx.source.create({
      data: { playableId, role, slot, path: '', size: BigInt(size), createdAt: now, updatedAt: now }, select,
    })).id;
  };
  // mesma regra do classify: só extensão de vídeo, senão .mkv
  const extOf = (filename: string) => {
    const e = /\.[A-Za-z0-9]+$/.exec(filename)?.[0].toLowerCase();
    return e && VIDEO_EXT.has(e) ? e : '.mkv';
  };

  async function addCustom(actor: Actor, m: UploadMetadata, rel: string, size: number): Promise<SourceCreated> {
    const playableId = m.playableId!;
    const slot = m.slot!;
    const sourceId = await db.$transaction(async (tx) => {
      // trava o playable antes de conferir: no MariaDB outro envio, a ativação da posição ou a troca esperam aqui
      if (!(await lockPlayable(tx, playableId))) throw new AppError('NOT_FOUND', 'Item não encontrado', 404);
      if (await customAt(tx, playableId, slot)) throw new AppError('CONFLICT', 'Essa posição já tem um arquivo próprio', 409);
      if (await slotBusy(tx, playableId, slot)) throw new AppError('CONFLICT', BUSY, 409);
      const id = await insertSource(tx, playableId, 'custom', slot, size);
      const dest = originalDestination(dataDir, playableId, id, extOf(m.filename));
      await tx.source.update({ where: { id }, data: { path: dest } });
      const now = new Date();
      await tx.version.upsert({
        where: { playableId_slot: { playableId, slot } },
        create: { playableId, slot, state: 'queued', origin: 'custom', sourceId: id, createdAt: now, updatedAt: now },
        update: { state: 'queued', origin: 'custom', sourceId: id, hlsDir: null, error: null, updatedAt: now },
      });
      await recordActivity(tx, {
        actor, entity: 'source', entityId: id, action: 'upload', before: null, after: { playableId, slot, filename: m.filename, size },
        summary: `Arquivo próprio "${m.filename}" enviado para ${slot}`,
      });
      moveIn(rel, dest);
      return id;
    });
    return { id: sourceId, playableId, role: 'custom', slot };
  }

  async function replaceOriginal(actor: Actor, m: UploadMetadata, rel: string, size: number): Promise<SourceCreated> {
    const playableId = m.playableId!;
    const old = await originalOf(db, playableId);
    if (!old) throw new AppError('CONFLICT', 'Esse item não tem original para trocar', 409);
    // lê antes do gancho: cancelar o job de uma posição gerada a desliga, e ela sairia da lista
    const slots = (await db.version.findMany({
      where: { playableId, origin: 'generated', slot: { not: 'original' }, state: { not: 'off' } }, select: { slot: true }, orderBy: { id: 'asc' },
    })).map((r) => r.slot);
    // só a fonte trocada: as posições custom das outras fontes seguem
    await hooks.beforeDeleteMedia?.({ playableIds: [], sourceIds: [old.id] });
    const changed = new AppError('CONFLICT', 'A original mudou durante a troca', 409);
    const newId = await db.$transaction(async (tx) => {
      // trava o playable e relê: durante o gancho outra troca pode ter vencido (confere id e path)
      if (!(await lockPlayable(tx, playableId))) throw changed;
      const current = await originalOf(tx, playableId);
      if (!current || current.id !== old.id || current.path !== old.path) throw changed;
      // as posições geradas ativas seguem para a nova; o gatilho do DELETE as desliga
      if (await returnSourceToIncoming(tx, dataDir, current) === null)
        app.log.warn({ playableId, sourceId: current.id, path: current.path }, 'Arquivo da original antiga não está no disco; nada voltou à entrada');
      // as legendas enviadas (sem stream) morrem em cascata com a fonte: lê antes e recria na nova
      const uploadedSubs = await tx.subtitleTrack.findMany({ where: { sourceId: old.id, streamIndex: null } });
      await tx.source.delete({ where: { id: old.id } });
      const id = await insertSource(tx, playableId, 'original', null, size);
      const dest = originalDestination(dataDir, playableId, id, extOf(m.filename));
      await tx.source.update({ where: { id }, data: { path: dest } });
      if (uploadedSubs.length)
        await tx.subtitleTrack.createMany({ data: uploadedSubs.map((s) => ({ ...s, id: undefined, sourceId: id })) });
      const now = new Date();
      for (const slot of ['original', ...slots])
        await tx.version.updateMany({
          where: { playableId, slot, ...NOT_CUSTOM },
          data: { state: 'queued', sourceId: id, origin: null, hlsDir: null, error: null, updatedAt: now },
        });
      await recordActivity(tx, {
        actor, entity: 'source', entityId: id, action: 'replace',
        before: { sourceId: old.id }, after: { sourceId: id, filename: m.filename, slots },
        summary: `Original trocada por "${m.filename}"`,
      });
      moveIn(rel, dest);
      return id;
    });
    try {
      await rm(resolveInside(dataDir, `media/${playableId}/${old.id}`), { recursive: true, force: true });
    } catch (err) {
      app.log.warn({ err, playableId, sourceId: old.id }, 'Não foi possível remover a mídia da original antiga');
    }
    return { id: newId, playableId, role: 'original', slot: null, reactivate: slots };
  }

  const store = new SyncDirFileStore({ directory: incomingDir, expirationPeriodInMilliseconds: 24 * 3600_000 });
  /** O que falta dos envios em andamento (tamanho declarado menos o recebido); entra na conta da reserva de disco. */
  const uploadsCommitted = async () => {
    const ids = (await store.configstore.list?.()) ?? [];
    const left = await Promise.all(ids.map((id) =>
      store.getUpload(id).then((u) => Math.max(0, (u.size ?? 0) - u.offset), () => 0))); // sumiu entre a listagem e a leitura
    return left.reduce((a, b) => a + b, 0);
  };
  app.disk.addCommitment(uploadsCommitted);

  const server = new Server({
    path: UPLOAD_PATH,
    datastore: store,
    // remux 4K passa de 80 GB
    maxSize: 200 * 1024 ** 3,
    // o arquivo concluído é gerenciado pelo catálogo; DELETE do cliente não pode apagá-lo
    disableTerminationForFinishedUploads: true,
    relativeLocation: true,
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
      const account = await sessionAccount(req);
      const meta = parseMeta(upload.metadata);
      try {
        // de novo pelos metadados já lidos pelo tus: a guarda de `handle` olhou só as chaves do cabeçalho
        requirePermission({ account }, permissionFor(meta.playableId !== undefined));
        await check(meta);
        if (upload.size === undefined) abort(400, 'VALIDATION', 'Informe o tamanho do arquivo no envio');
        await app.disk.check(upload.size!);
      } catch (err) {
        if (err instanceof AppError) fromApp(err);
        throw err;
      }
      return { metadata: { ...upload.metadata, actor: account.displayName, accountId: String(account.id) } };
    },
    async onUploadFinish(_req, upload) {
      const meta = parseMeta(upload.metadata);
      const actor: Actor = { name: upload.metadata?.actor ?? 'desconhecido', accountId: Number(upload.metadata?.accountId) || null };
      const rel = `incoming/${upload.id}`;
      const size = upload.size ?? upload.offset;
      let created: SourceCreated | undefined;
      try {
        if (meta.playableId === undefined) await addIncoming(actor, meta.filename, rel, size);
        else {
          try {
            created = meta.slot !== undefined ? await addCustom(actor, meta, rel, size) : await replaceOriginal(actor, meta, rel, size);
          } catch (err) {
            // qualquer falha: se o arquivo ainda está no disco, ele não se perde, vai para a entrada
            if (!existsSync(resolveInside(dataDir, rel))) throw err;
            app.log.warn({ err, uploadId: upload.id }, 'Envio concluído, mas não coube no destino; arquivo foi para a entrada');
            await addIncoming(actor, meta.filename, rel, size);
          }
        }
      } catch (err) {
        app.log.error({ err, uploadId: upload.id }, 'Falha ao registrar o envio concluído');
        return abort(500, 'INTERNAL', 'Erro interno');
      }
      // o commit já aconteceu: falha de gancho não desfaz nem muda a resposta
      if (created) {
        try {
          await hooks.onSourceCreated?.(created);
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
  /** Guarda antes do hijack (com o erro no formato da API): na criação pelos metadados enviados, depois pelos guardados. */
  async function guard(req: FastifyRequest) {
    if (req.method === 'OPTIONS') return;
    if (req.method === 'POST') {
      const keys = String(req.headers['upload-metadata'] ?? '').split(',').map((pair) => pair.trim().split(' ')[0]);
      requirePermission(req, permissionFor(keys.includes('playableId')));
      return;
    }
    const id = (req.params as { '*'?: string })['*'];
    // o id é um segmento só e sem query: o tus tira o id da URL crua, e não pode ler outro envio que não o conferido aqui
    if (!id || id.includes('/') || id.includes('%') || /[?#]/.test(req.raw.url ?? '')) throw new AppError('NOT_FOUND', 'Envio não encontrado', 404);
    const stored = await store.getUpload(id).catch(() => null);
    // envio que não se consegue ler cobra a permissão mais restrita, nunca a mais frouxa
    requirePermission(req, permissionFor(!stored || stored.metadata?.playableId != null));
  }
  const handle = async (req: FastifyRequest, reply: FastifyReply) => {
    await guard(req);
    reply.hijack();
    await server.handle(req.raw, reply.raw);
  };
  // aberta para a guarda global (o Origin é conferido lá); a permissão depende dos metadados e sai de `guard`
  app.all(UPLOAD_PATH, { config: { open: true } }, handle);
  app.all(`${UPLOAD_PATH}/*`, { config: { open: true } }, handle);

  // envios parados expiram em 24 h; sem varrer, ficariam ocupando disco
  const sweep = setInterval(() => {
    server.cleanUpExpiredUploads().catch((err) => app.log.warn({ err }, 'Falha ao limpar envios expirados'));
  }, 3600_000).unref();
  app.addHook('onClose', async () => clearInterval(sweep));
}
