<script lang="ts">
  import { level, spanOf, sparkPoints, type Sample } from './metrics';

  type Props = { history: Sample[]; key: 'cpu' | 'mem' | 'load' | 'heap'; now: number };
  let { history, key, now }: Props = $props();

  const W = 200;
  const samples = $derived(history.map((s) => ({ at: s.at, v: s[key] })));
  // o gráfico ocupa a largura toda desde a primeira leitura; com 5 min guardados, rola
  const line = $derived(sparkPoints(samples, W, now, spanOf(history, now)));
  const first = $derived(line.split(' ')[0]?.split(',')[0] ?? '0');
  const last = $derived(line.split(' ').at(-1)?.split(',')[0] ?? '0');
  const tone = $derived(level(samples.at(-1)?.v ?? 0));
</script>

<!-- gráfico decorativo: o número e o pico ao lado dizem o mesmo em texto -->
<svg class="spark" data-level={tone} viewBox="0 0 {W} 100" preserveAspectRatio="none" aria-hidden="true">
  <line class="guide" x1="0" x2={W} y1="25" y2="25" />
  <line class="guide" x1="0" x2={W} y1="10" y2="10" />
  {#if samples.length > 1}
    <polygon class="area" points="{first},100 {line} {last},100" />
    <polyline class="stroke" points={line} />
  {/if}
</svg>

<style>
  .spark {
    display: block;
    width: 100%;
    height: 56px;
    overflow: visible;
    --tone: var(--ok);
  }
  .spark[data-level='warn'] {
    --tone: var(--warn);
  }
  .spark[data-level='bad'] {
    --tone: var(--bad);
  }
  .guide {
    stroke: var(--line);
    stroke-width: 1;
    stroke-dasharray: 3 4;
    vector-effect: non-scaling-stroke;
  }
  .area {
    fill: color-mix(in srgb, var(--tone) 16%, transparent);
  }
  .stroke {
    fill: none;
    stroke: var(--tone);
    stroke-width: 1.75;
    stroke-linejoin: round;
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
  }
</style>
