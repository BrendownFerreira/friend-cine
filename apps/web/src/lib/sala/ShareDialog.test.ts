import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicUrl } from '../auth/actor';
import ShareDialog from './ShareDialog.svelte';

// Renderização no servidor, como LinkModal.test.ts: o link do campo é o que a pessoa copia.
const campo = (password?: string) => render(ShareDialog, { props: { open: false, roomId: 'ab12cd34', name: 'Sala', password, onclose: vi.fn() } }).body;

afterEach(() => {
  vi.unstubAllGlobals();
  publicUrl.set(null);
});

describe('ShareDialog', () => {
  it('o link da sala sai com a origem da aba; com o publicUrl da API, sai com ele; a senha segue no fragmento', () => {
    vi.stubGlobal('location', { origin: 'http://192.168.2.14:4000' });
    expect(campo('000007')).toContain('value="http://192.168.2.14:4000/sala/ab12cd34#senha=000007"');
    publicUrl.set('https://cine.exemplo.com');
    expect(campo('000007')).toContain('value="https://cine.exemplo.com/sala/ab12cd34#senha=000007"');
    expect(campo()).toContain('value="https://cine.exemplo.com/sala/ab12cd34"');
  });
});
