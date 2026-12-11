<script lang="ts">
  import Fundo from '../brand/reservas/Fundo.svelte';
  import type { Title } from '@friend-cine/shared';
  import { changes } from '../assistir/changes';
  import { readProgress } from '../assistir/progress';
  import { NO_READY_VERSION } from '../titulo/playable-state';
  import TitleName from '../titulo/TitleName.svelte';
  import Button from '../ui/Button.svelte';

  type Props = { title: Title; ready: boolean };
  let { title, ready }: Props = $props();

  const kinds = { movie: 'Filme', series: 'Série', other: 'Outros' } as const;
  // título parado no meio: o destaque diz "Continuar", como o botão da página dele
  const started = $derived.by(() => {
    void $changes;
    const p = readProgress(title.id);
    return !!p && !p.finished;
  });
  let loaded = $state(false);
  let broken = $state(false);
</script>

<section class="hero" aria-labelledby="destaque">
  {#if title.backdropUrl && !broken}
    <img class:loaded src={title.backdropUrl} alt="" fetchpriority="high" onload={() => (loaded = true)} onerror={() => (broken = true)} />
  {:else}
    <div class="backdrop-reserve"><Fundo /></div>
  {/if}
  <div class="shade" aria-hidden="true"></div>
  <div class="text page-x">
    <h2 id="destaque"><TitleName name={title.name} logoUrl={title.logoUrl} /></h2>
    <p class="meta">
      {#if title.year}<span>{title.year}</span>{/if}
      <span class="kind">{kinds[title.kind]}</span>
    </p>
    {#if title.overview}<p class="overview">{title.overview}</p>{/if}
    <div class="actions">
      {#if ready}
        <Button variant="primary" icon="play" href={`/titulo/${title.id}`}>{started ? 'Continuar' : 'Assistir'}</Button>
      {:else}
        <Button variant="primary" icon="play" class="off" aria-disabled="true" aria-describedby="hero-why" onclick={(e) => e.preventDefault()}>{started ? 'Continuar' : 'Assistir'}</Button>
      {/if}
      <Button href={`/titulo/${title.id}`}>Detalhes</Button>
    </div>
    {#if !ready}<p class="why" id="hero-why">{NO_READY_VERSION}</p>{/if}
  </div>
</section>

<style>
  .hero {
    position: relative;
    display: flex;
    align-items: flex-end;
    height: clamp(420px, 110vw, 560px);
    overflow: hidden;
    background: var(--surface);
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 20%;
    opacity: 0;
    transition: opacity 0.6s var(--ease);
  }
  img.loaded {
    opacity: 1;
  }
  .backdrop-reserve {
    position: absolute;
    inset: 0;
  }
  .shade {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(to top, var(--bg) 0%, rgb(10 14 23 / 0.75) 32%, transparent 68%),
      linear-gradient(to right, rgb(10 14 23 / 0.8) 0%, rgb(10 14 23 / 0.35) 45%, transparent 75%);
  }
  .text {
    position: relative;
    display: grid;
    justify-items: start;
    gap: 12px;
    width: 100%;
    max-width: 760px;
    padding-bottom: 32px;
  }
  h2 {
    --logo-h: 100px;
    font-size: clamp(var(--text-2xl), 9vw, var(--text-3xl));
    font-weight: 800;
    letter-spacing: -0.035em;
    line-height: 1.05;
    text-shadow: 0 2px 24px rgb(0 0 0 / 0.5);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 12px;
    font-weight: 600;
  }
  .kind {
    padding: 2px 10px;
    border: 1px solid color-mix(in srgb, var(--text) 45%, transparent);
    border-radius: var(--radius-xs);
    font-size: var(--text-sm);
  }
  .overview {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    max-width: 60ch;
    font-size: 1.0625rem;
    line-height: 1.45;
    text-shadow: 0 1px 12px rgb(0 0 0 / 0.6);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    margin-top: 8px;
  }
  .hero :global(.off) {
    cursor: not-allowed;
  }
  .why {
    color: var(--muted);
    font-size: var(--text-ui);
  }

  @media (min-width: 720px) {
    .hero {
      height: min(68vh, 44vw);
      min-height: 440px;
    }
    .text {
      padding-bottom: clamp(36px, 4.5vw, 64px);
    }
    h2 {
      --logo-w: 520px;
      --logo-h: clamp(110px, 12vw, 170px);
      font-size: clamp(var(--text-3xl), 4.4vw, var(--text-5xl));
    }
  }
  :global(:root[data-tv]) .text {
    max-width: 1200px;
    gap: 18px;
  }
  :global(:root[data-tv]) .overview {
    max-width: 90ch;
    font-size: 1.5rem;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
  :global(:root[data-tv]) .meta {
    font-size: var(--text-lg);
  }
</style>
