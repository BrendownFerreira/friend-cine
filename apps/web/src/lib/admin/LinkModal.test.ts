import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import LinkModal from './LinkModal.svelte';

// Renderização no servidor, como TorrentCard.test.ts: o comportamento (copiar, foco) é conferido no navegador pelo roteiro.
describe('LinkModal', () => {
  it('mostra o link num campo só leitura e o botão de copiar com o texto pedido', () => {
    const body = render(LinkModal, { props: { open: true, title: 'Convite criado', link: 'http://h/convite#abc', copyLabel: 'Copiar convite', onclose: vi.fn() } }).body;
    expect(body).toContain('value="http://h/convite#abc"');
    expect(body).toMatch(/<input[^>]*readonly/);
    expect(body).toContain('Copiar convite');
    expect(body).toContain('O link aparece só agora.');
  });
});
