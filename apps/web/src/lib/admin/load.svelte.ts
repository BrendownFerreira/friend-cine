import { ApiClientError } from '../api';

/** Uma leitura com os três estados do painel (carregando, erro, dados); `reload` repete sem apagar o que já está na tela. */
export function createLoad<T>(read: () => Promise<T>) {
  const state = $state<{ data: T | null; loading: boolean; error: string }>({ data: null, loading: true, error: '' });
  let seq = 0;
  async function reload() {
    const mine = ++seq;
    state.error = '';
    if (!state.data) state.loading = true;
    try {
      const data = await read();
      if (mine === seq) state.data = data;
    } catch (e) {
      if (mine === seq) state.error = e instanceof ApiClientError ? e.message : 'Não foi possível carregar.';
    } finally {
      if (mine === seq) state.loading = false;
    }
  }
  void reload();
  return { state, reload };
}
