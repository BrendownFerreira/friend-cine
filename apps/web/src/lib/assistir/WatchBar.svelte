<script lang="ts">
  // barra fina no pé da imagem do card, como nos streamings: onde parou, ou cheia quando visto
  let { ratio }: { ratio: number | null } = $props();
</script>

{#if ratio !== null}
  <span class="watch" aria-hidden="true"><span style:width="{Math.max(ratio * 100, 4)}%"></span></span>
{/if}

<style>
  .watch {
    position: absolute;
    inset: auto 0 0;
    height: 4px;
    background: color-mix(in srgb, #fff 30%, transparent);
    pointer-events: none;
  }
  .watch > span {
    display: block;
    height: 100%;
    background: var(--accent);
  }
</style>
