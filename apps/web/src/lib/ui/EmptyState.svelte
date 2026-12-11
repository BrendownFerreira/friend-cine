<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from './Icon.svelte';

  import TelaVazia from '../brand/ilustracoes/TelaVazia.svelte';
  import Busca from '../brand/ilustracoes/Busca.svelte';
  import SalaVazia from '../brand/ilustracoes/SalaVazia.svelte';
  import Processando from '../brand/ilustracoes/Processando.svelte';
  import NaoEncontrado from '../brand/ilustracoes/NaoEncontrado.svelte';
  import SemAcesso from '../brand/ilustracoes/SemAcesso.svelte';
  import EmConstrucao from '../brand/ilustracoes/EmConstrucao.svelte';
  import ListaVazia from '../brand/ilustracoes/ListaVazia.svelte';

  const illustrations = { TelaVazia, Busca, SalaVazia, Processando, NaoEncontrado, SemAcesso, EmConstrucao, ListaVazia };

  type Props = { title: string; text?: string; icon?: IconName; illustration?: keyof typeof illustrations; children?: Snippet };
  let { title, text, icon = 'search', illustration, children }: Props = $props();
  const Illustration = $derived(illustration && illustrations[illustration]);
</script>

<div class="empty">
  {#if Illustration}
    <span class="illustration"><Illustration /></span>
  {:else}
    <span class="icon"><Icon name={icon} size={28} /></span>
  {/if}
  <h2>{title}</h2>
  {#if text}<p>{text}</p>{/if}
  {#if children}<div class="action">{@render children()}</div>{/if}
</div>

<style>
  .empty {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 48px 16px;
    text-align: center;
  }
  .illustration {
    width: var(--empty-illustration-size, 10rem);
    max-width: 100%;
    line-height: 0;
  }
  .illustration :global(svg) {
    width: 100%;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    margin-bottom: 8px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--muted);
  }
  p {
    max-width: 44ch;
    color: var(--muted);
  }
  .action {
    margin-top: 16px;
  }
</style>
