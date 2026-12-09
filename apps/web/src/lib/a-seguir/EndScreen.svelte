<script lang="ts">
  import type { OpenSuggestion, TitleListItem } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import Button from '../ui/Button.svelte';
  import { nextNotice, type UpNextData } from './up-next';

  type Props = {
    data: UpNextData;
    secondsLeft: number | null; // null: sem contagem
    suggestions?: OpenSuggestion[]; // só na sala
    pickLabel: string; // "Começar", "Sugerir" (sala) ou "Assistir" (sozinho)
    canStart?: boolean; // false: quem não controla não repete a sugestão dos outros
    onpick: (playableId: number) => void;
    onpicktitle: (title: TitleListItem) => void; // item de coleção ou parecido: quem usa resolve filme ou série
    onreplay?: () => void;
    oncancel?: () => void;
    onstartnow?: () => void;
    onbrowse: () => void;
    onclose: () => void;
  };
  let { data, secondsLeft, suggestions = [], pickLabel, canStart = true, onpick, onpicktitle, onreplay, oncancel, onstartnow, onbrowse, onclose }: Props = $props();

  let root = $state<HTMLElement>();
  // "Cancelar" some do DOM quando a contagem para: o foco volta para a ação do próximo ou para o título, nunca para trás da camada
  let refocus = false;
  const cancel = () => {
    refocus = true;
    oncancel?.();
  };
  const focusMain = () => (root?.querySelector<HTMLElement>('.acts .primary') ?? root?.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true });
  $effect(() => {
    if (secondsLeft !== null || !refocus) return;
    refocus = false;
    void tick().then(focusMain);
  });

  const notice = $derived(nextNotice(data.next));

  // Escape/Voltar: a navegação global manda "nav:close" para esta camada
  $effect(() => {
    root?.addEventListener('nav:close', onclose);
    return () => root?.removeEventListener('nav:close', onclose);
  });
  // ao abrir, o foco vai para a ação principal do próximo episódio ("Começar agora" na contagem, nunca "Cancelar"), ou para o título, se não há; só se a pessoa estava
  // assistindo: quem digita no chat fica onde está, e nunca cai num item de lista
  $effect(() => {
    const at = document.activeElement;
    if (at && at !== document.body && !at.closest('[data-nav-trap]')) return;
    focusMain();
  });
</script>

{#snippet titleList(items: TitleListItem[])}
  <ul class="list">
    {#each items as t (t.id)}
      <li class="row">
        <span class="info">
          <b>{t.name}</b>
          <span class="sub">{[t.year, t.kind === 'series' ? 'Série' : null].filter(Boolean).join(', ')}</span>
        </span>
        <Button aria-label={`${t.kind === 'series' ? 'Ver episódios de' : pickLabel} ${t.name}`} onclick={() => onpicktitle(t)}>{t.kind === 'series' ? 'Ver episódios' : pickLabel}</Button>
      </li>
    {/each}
  </ul>
{/snippet}

<section class="end" data-nav-layer data-nav-inline bind:this={root} aria-labelledby="end-title">
  <div class="inner">
    <h2 id="end-title" tabindex="-1">O que vem a seguir</h2>

    {#if data.next}
      {@const n = data.next}
      <div class="next">
        <span class="info">
          <b>{n.label}{n.name ? ` · ${n.name}` : ''}</b>
          {#if secondsLeft !== null}
            <span class="count">Começa em {secondsLeft} s</span>
          {:else if notice}
            <span class="sub">{notice}</span>
          {/if}
        </span>
        <span class="acts">
          {#if secondsLeft !== null}
            {#if oncancel}<Button onclick={cancel}>Cancelar</Button>{/if}
            {#if onstartnow}<Button variant="primary" icon="play" onclick={onstartnow}>Começar agora</Button>{/if}
          {:else if n.ready && n.playableId !== null}
            {@const id = n.playableId}
            <Button variant="primary" icon="play" onclick={() => onpick(id)}>{pickLabel}</Button>
          {/if}
        </span>
      </div>
    {/if}

    {#if suggestions.length}
      <section aria-labelledby="end-sug">
        <h3 id="end-sug">Sugestões</h3>
        <ul class="list">
          {#each suggestions as s (s.playableId)}
            {@const name = `${s.titleName}${s.episodeLabel ? `, ${s.episodeLabel}` : ''}`}
            <li class="row">
              <span class="info">
                <b>{name}</b>
                <span class="sub">Sugerido por {s.nickname}</span>
              </span>
              {#if canStart}<Button aria-label={`${pickLabel} ${name}`} onclick={() => onpick(s.playableId)}>{pickLabel}</Button>{/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if data.sequel}
      <section aria-labelledby="end-seq">
        <h3 id="end-seq">Continua em</h3>
        {@render titleList([data.sequel])}
      </section>
    {/if}
    {#if data.others.length}
      <section aria-labelledby="end-col">
        <h3 id="end-col">Da coleção</h3>
        {@render titleList(data.others)}
      </section>
    {/if}
    {#if data.similar.length}
      <section aria-labelledby="end-sim">
        <h3 id="end-sim">Parecidos</h3>
        {@render titleList(data.similar)}
      </section>
    {/if}

    <div class="foot">
      {#if onreplay}<Button icon="refresh" onclick={onreplay}>Assistir de novo</Button>{/if}
      <Button icon="search" onclick={onbrowse}>Procurar no catálogo</Button>
      <Button variant="ghost" onclick={onclose}>Fechar</Button>
    </div>
  </div>
</section>

<style>
  .end {
    position: absolute;
    inset: 0;
    z-index: var(--z-raised);
    overflow-y: auto;
    overscroll-behavior: contain;
    background: color-mix(in srgb, var(--bg) 98%, transparent);
    color: var(--text);
    user-select: text;
    cursor: default;
  }
  .inner {
    display: grid;
    gap: 16px;
    width: min(100%, 560px);
    margin-inline: auto;
    padding: 16px;
  }
  h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 700;
    outline: none; /* só recebe o foco por script; a camada já está à vista */
  }
  h3 {
    margin: 0 0 8px;
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 600;
  }
  .list {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row,
  .next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px;
    border-radius: var(--radius-md);
    background: var(--raised);
  }
  .next {
    padding: 12px;
    border: 1px solid var(--line);
  }
  .info {
    display: grid;
    flex: 1 1 10ch;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .sub {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .count {
    color: var(--text);
    font-size: var(--text-md);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .acts:empty {
    display: none;
  }
  .end :global(.btn) {
    flex: none;
    padding: 0 14px;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 4px;
  }
</style>
