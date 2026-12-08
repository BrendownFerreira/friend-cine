import { describe, expect, it } from 'vitest';
import { isWriteConflict, orConflict, retryOnConflict } from '../../src/catalog/conflict.js';

// o que o Prisma 7 com o adaptador do MariaDB devolve quando o retrato da transação ficou velho (innodb_snapshot_isolation, padrão no 11.6+)
const retratoVelho = () =>
  Object.assign(new Error("Record has changed since last read in table 'titles'"), {
    code: 'P2039',
    meta: { modelName: 'Title', driverAdapterError: { cause: { originalCode: '1020', kind: 'mysql', code: 1020 } } },
  });

describe('conflito de escrita', () => {
  it('o 1020 do MariaDB (retrato velho) é conflito de escrita, como o P2034', () => {
    expect(isWriteConflict(retratoVelho())).toBe(true);
    expect(isWriteConflict({ code: 'P2034' })).toBe(true);
    expect(isWriteConflict({ code: 'P2039', meta: { driverAdapterError: { cause: { code: 1146 } } } })).toBe(false);
    expect(isWriteConflict(null)).toBe(false);
  });

  it('retryOnConflict repete o 1020 e orConflict o devolve como 409', async () => {
    let n = 0;
    expect(await retryOnConflict(async () => (++n < 2 ? Promise.reject(retratoVelho()) : 'ok'))).toBe('ok');
    const err = await orConflict('x', () => Promise.reject(retratoVelho())).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 409, code: 'CONFLICT' });
  });
});
