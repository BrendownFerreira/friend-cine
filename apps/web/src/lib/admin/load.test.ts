import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api';
import { createLoad } from './load.svelte';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('createLoad', () => {
  it('carrega, e a nova leitura com erro mantém os dados antigos', async () => {
    let n = 0;
    const l = createLoad(async () => {
      if (++n === 2) throw new ApiClientError('INTERNAL', 'Sem conexão com o servidor', 0);
      return n;
    });
    expect(l.state.loading).toBe(true);
    await tick();
    expect(l.state).toMatchObject({ data: 1, loading: false, error: '' });
    await l.reload();
    expect(l.state).toMatchObject({ data: 1, loading: false, error: 'Sem conexão com o servidor' });
    await l.reload();
    expect(l.state).toMatchObject({ data: 3, error: '' });
  });
  it('erro na primeira leitura deixa sem dados e com a mensagem', async () => {
    const l = createLoad<number>(async () => {
      throw new Error('x');
    });
    await tick();
    expect(l.state).toMatchObject({ data: null, loading: false, error: 'Não foi possível carregar.' });
  });
});
