import { writable } from 'svelte/store';

const KEY = 'friend-cine:nickname';

// Sem armazenamento (modo privado, política do navegador, SSR), o apelido vale só na memória.
function load(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

/** Apelido de quem usa o app; persiste no navegador (o SPA não tem SSR). */
export const nickname = writable<string>(load());

let first = true;
nickname.subscribe((v) => {
  if (first) {
    first = false; // o valor da carga acabou de vir do armazenamento: não regravar
    return;
  }
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* sem armazenamento: fica só em memória */
  }
});
