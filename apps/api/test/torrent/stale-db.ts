import type { Db } from '../../src/db/index.js';

type Method = 'findUnique' | 'findMany';

const bound = (target: object, prop: string | symbol): unknown => {
  const v = Reflect.get(target, prop);
  return typeof v === 'function' ? v.bind(target) : v;
};

/**
 * Embrulha o `db` do teste para simular uma leitura velha: depois que a `nth` chamada de `torrent.<method>` devolve, o gancho roda
 * (muda o banco por fora) ANTES de a leitura chegar ao serviço. Assim o serviço decide com o retrato antigo, como numa corrida de verdade,
 * sem relógio. O gancho vale uma vez.
 */
export function staleReads(db: Db) {
  let hook: { method: Method; left: number; fn: () => Promise<void> } | null = null;
  const wrap = (method: Method) => async (...args: unknown[]) => {
    const out = await (bound(db.torrent, method) as (...a: unknown[]) => Promise<unknown>)(...args);
    if (hook?.method === method && --hook.left === 0) {
      const { fn } = hook;
      hook = null;
      await fn();
    }
    return out;
  };
  const torrent = new Proxy(db.torrent, {
    get: (t, p) => (p === 'findUnique' || p === 'findMany' ? wrap(p) : bound(t, p)),
  });
  const proxy = new Proxy(db, { get: (t, p) => (p === 'torrent' ? torrent : bound(t, p)) });
  return {
    db: proxy as Db,
    /** Depois da `nth` (1 por padrão) leitura `method` a partir de agora, roda `fn` e só então devolve a leitura. */
    after(method: Method, fn: () => Promise<void>, nth = 1) {
      hook = { method, left: nth, fn };
    },
  };
}
