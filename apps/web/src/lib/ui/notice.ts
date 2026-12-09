import { writable } from 'svelte/store';

/** Aviso curto depois de uma ação, com "Desfazer" quando a ação tem volta. `afterUndo` devolve o foco ao lugar certo. */
export type NoticeData = { id: number; text: string; undo?: () => void; afterUndo?: () => void };

export const notice = writable<NoticeData | null>(null);
let last = 0;

export function showNotice(text: string, undo?: () => void, afterUndo?: () => void) {
  notice.set({ id: ++last, text, undo, afterUndo });
}
export const clearNotice = () => notice.set(null);
