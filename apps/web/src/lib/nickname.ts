import { writable } from 'svelte/store';

const KEY = 'friend-cine:nickname';
const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);

/** Apelido de quem usa o app; persiste no navegador (o SPA não tem SSR). */
export const nickname = writable<string>(storage()?.getItem(KEY) ?? '');
nickname.subscribe((v) => storage()?.setItem(KEY, v));
