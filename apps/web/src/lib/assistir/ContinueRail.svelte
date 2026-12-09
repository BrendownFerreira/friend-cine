<script lang="ts">
  import type { TitleListItem } from '@friend-cine/shared';
  import { onDestroy, tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import TitleRail from '../catalogo/TitleRail.svelte';
  import Notice from '../ui/Notice.svelte';
  import { showNotice } from '../ui/notice';
  import { changes } from './changes';
  import { type ContinueCard as Card, type Entry, MAX_CARDS, hideFromContinue, listContinue, markSeen, movieCard } from './continue';
  import { loadSeriesCard } from './continue-load';
  import ContinueCard from './ContinueCard.svelte';

  // a faixa só existe com o que continuar: sem registro, sem título na lista ou sem nada pronto, nem o cabeçalho aparece
  let { titles }: { titles: TitleListItem[] | null } = $props();

  // o progresso fica só neste navegador; a lista de títulos que já chegou dá nome, fundo e se há versão pronta
  type Slot = { key: string; entry: Entry; title: TitleListItem; card?: Card };
  const slots = $derived.by((): Slot[] => {
    void $changes;
    if (!titles) return [];
    const byId = new Map(titles.map((t) => [t.id, t]));
    const out: Slot[] = [];
    for (const entry of listContinue()) {
      const title = byId.get(entry.titleId);
      if (!title) continue;
      const { progress } = entry;
      const key = `${entry.titleId}:${progress.playableId}:${progress.finished}:${progress.updatedAt}`;
      if (title.kind === 'series') out.push({ key, entry, title });
      else {
        const card = movieCard(entry, title);
        if (card) out.push({ key, entry, title, card });
      }
      if (out.length === MAX_CARDS) break;
    }
    return out;
  });

  // série: o episódio vem por título, só dos que estão na faixa, todos juntos; o resultado fica por registro
  let loaded = $state<Record<string, Card | null>>({});
  const asked = new SvelteSet<string>();
  $effect(() => {
    for (const s of slots) {
      if (s.card || asked.has(s.key)) continue;
      asked.add(s.key);
      void loadSeriesCard(s.entry, s.title).then((c) => {
        loaded[s.key] = c;
      });
    }
  });

  type Row = { id: number; name: string; posterUrl: string | null; href: string; card: Card | null };
  const rows = $derived(
    slots.flatMap((s): Row[] => {
      const card = s.card ?? loaded[s.key];
      if (card === null) return []; // sem episódio pronto para seguir: o título sai
      return [{ id: s.title.id, name: s.title.name, posterUrl: null, href: card ? `/assistir/${card.playableId}` : `pendente-${s.key}`, card: card ?? null }];
    }),
  );

  let wanted: { index: number; titleId: number | null } | null = $state(null);
  const waiting = $derived(rows.some((r) => r.card === null));
  let stopWaiting: (() => void) | null = null;

  // o foco que a ação deixou sem dono (o botão sumiu) vai para o que ocupa o lugar dele; sem cartão, para o conteúdo.
  // Se a pessoa mexer em outra coisa antes disso (tecla ou toque), o foco é dela e fica onde ela pôs.
  function want(w: { index: number; titleId: number | null }) {
    stopWaiting?.();
    const cancel = () => {
      wanted = null;
      stopWaiting?.();
    };
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    stopWaiting = () => {
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
      stopWaiting = null;
    };
    wanted = w;
  }
  $effect(() => {
    if (!wanted || waiting) return;
    const { index, titleId } = untrack(() => wanted!);
    void tick().then(() => {
      const links = [...document.querySelectorAll<HTMLElement>('[data-continue] .link')];
      const own = titleId === null ? undefined : links.find((l) => l.closest('[data-continue]')?.getAttribute('data-continue') === String(titleId));
      (own ?? links[Math.min(index, links.length - 1)] ?? document.getElementById('conteudo'))?.focus({ preventScroll: true });
    });
    wanted = null;
    stopWaiting?.();
  });
  onDestroy(() => stopWaiting?.());

  const indexOf = (c: Card) => Math.max(0, rows.findIndex((r) => r.card?.titleId === c.titleId));
  const what = (c: Card) => (c.code ? `${c.name}, ${c.code}` : c.name);

  // o lugar do cartão se lê antes da ação: depois dela a lista já mudou
  function seen(c: Card) {
    const index = indexOf(c);
    const undo = markSeen(c.titleId, [c.playableId]);
    want({ index, titleId: null });
    showNotice(`${what(c)} marcado como visto`, undo, () => want({ index: 0, titleId: c.titleId }));
  }
  function hide(c: Card) {
    const index = indexOf(c);
    const undo = hideFromContinue(c.titleId);
    want({ index, titleId: null });
    showNotice(`${c.name} saiu de Continue assistindo`, undo, () => want({ index: 0, titleId: c.titleId }));
  }
</script>

{#if rows.length}
  <TitleRail id="continue-assistindo" title="Continue assistindo" items={rows} wide>
    {#snippet card(r)}
      <ContinueCard card={r.card} onseen={() => r.card && seen(r.card)} onhide={() => r.card && hide(r.card)} />
    {/snippet}
  </TitleRail>
{/if}
<!-- fora do `if`: ao tirar o último cartão a faixa some, e o aviso com o "Desfazer" fica -->
<Notice />
