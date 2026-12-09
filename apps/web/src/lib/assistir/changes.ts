import { writable } from 'svelte/store';

/** Sobe a cada mudança no progresso feita pelas telas (marcar visto, tirar da lista, desfazer); quem lê o progresso escuta e relê. */
export const changes = writable(0);
export const notifyChange = () => changes.update((n) => n + 1);
