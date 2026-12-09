import { routes, type ProgressState } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireSession } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { isUniqueViolation, orConflict, retryOnConflict } from '../catalog/conflict.js';

/**
 * O progresso de quem assiste, da conta da sessão: o `account` do pedido (a conta de que a aba acha que é) só faz a rota recusar com 409
 * quando difere da sessão, e nada aqui grava atividade nem registra o conteúdo do lote. Todas pedem sessão (sem `public`, sem permissão própria).
 */
export function progressRoutes(app: FastifyInstance): void {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  /** As linhas da conta (só as dos vídeos e títulos de `so`, se vier), em ordem crescente de vídeo e de título. */
  const ler = async (accountId: number, so?: { videos: number[]; titles: number[] }): Promise<ProgressState> => {
    const [items, hidden] = await Promise.all([
      db.watchProgress.findMany({ where: { accountId, ...(so && { playableId: { in: so.videos } }) }, orderBy: { playableId: 'asc' } }),
      db.watchHidden.findMany({ where: { accountId, ...(so && { titleId: { in: so.titles } }) }, orderBy: { titleId: 'asc' } }),
    ]);
    return {
      items: items.map((r) => ({
        playableId: r.playableId, titleId: r.titleId, position: r.position, duration: r.duration, finished: r.finished,
        watchedAt: r.watchedAt.toISOString(), changedAt: r.changedAt.toISOString(),
      })),
      hidden: hidden.map((r) => ({ titleId: r.titleId, hiddenAt: r.hiddenAt?.toISOString() ?? null, changedAt: r.changedAt.toISOString() })),
      now: new Date().toISOString(),
    };
  };

  /** A conta da sessão, depois de conferir que é a que a aba diz: o cookie é do navegador todo e outra aba pode ter trocado de conta. */
  const daSessao = (req: Parameters<typeof requireSession>[0], account: number): number => {
    const { id } = requireSession(req);
    if (id !== account) throw new AppError('ACCOUNT_MISMATCH', 'A conta desta aba não é a da sessão. Recarregando a sessão.', 409);
    return id;
  };

  typed.get(routes.getProgress.path, { schema: { querystring: routes.getProgress.query, response: { 200: routes.getProgress.response } } }, async (req) =>
    ler(daSessao(req, req.query.account)),
  );

  typed.put(routes.syncProgress.path, { schema: { querystring: routes.syncProgress.query, body: routes.syncProgress.body, response: { 200: routes.syncProgress.response } } }, async (req) => {
    const accountId = daSessao(req, req.query.account);
    const { items, hidden } = req.body;
    // data no futuro vale a hora do servidor, lida uma vez para o lote todo
    const agora = Date.now();
    const corta = (iso: string) => new Date(Math.min(Date.parse(iso), agora));
    // o que não existe mais se ignora; o título de cada vídeo vem daqui, nunca do pedido
    const videos = new Map(
      (await db.playable.findMany({ where: { id: { in: items.map((i) => i.playableId) } }, select: { id: true, titleId: true } })).map((p) => [p.id, p.titleId]),
    );
    const titulos = new Set((await db.title.findMany({ where: { id: { in: hidden.map((h) => h.titleId) } }, select: { id: true } })).map((t) => t.id));

    await orConflict('Outro pedido mexeu no mesmo progresso; tente de novo', () =>
      retryOnConflict(() =>
        db.$transaction(async (tx) => {
          // grava se não há linha ou se o changedAt (já cortado) é maior que o guardado; igual ou menor é ignorado
          for (const i of items) {
            const titleId = videos.get(i.playableId);
            if (titleId === undefined) continue;
            const dados = { position: i.position, duration: i.duration, finished: i.finished, watchedAt: corta(i.watchedAt), changedAt: corta(i.changedAt) };
            const chave = { accountId, playableId: i.playableId };
            const atualizar = () => tx.watchProgress.updateMany({ where: { ...chave, changedAt: { lt: dados.changedAt } }, data: dados });
            if ((await atualizar()).count > 0 || (await tx.watchProgress.findUnique({ where: { accountId_playableId: chave } }))) continue;
            try {
              await tx.watchProgress.create({ data: { ...chave, titleId, ...dados } });
            } catch (err) {
              if (!isUniqueViolation(err)) throw err;
              await atualizar(); // outro pedido gravou no meio: vale o mais recente dos dois
            }
          }
          for (const h of hidden) {
            if (!titulos.has(h.titleId)) continue;
            const dados = { hiddenAt: h.hiddenAt === null ? null : corta(h.hiddenAt), changedAt: corta(h.changedAt) };
            const chave = { accountId, titleId: h.titleId };
            const atualizar = () => tx.watchHidden.updateMany({ where: { ...chave, changedAt: { lt: dados.changedAt } }, data: dados });
            if ((await atualizar()).count > 0 || (await tx.watchHidden.findUnique({ where: { accountId_titleId: chave } }))) continue;
            try {
              await tx.watchHidden.create({ data: { ...chave, ...dados } });
            } catch (err) {
              if (!isUniqueViolation(err)) throw err;
              await atualizar();
            }
          }
        }),
      ),
    );
    return ler(accountId, { videos: [...videos.keys()], titles: [...titulos] });
  });
}
