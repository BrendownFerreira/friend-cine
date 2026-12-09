<script lang="ts">
  import { onMount } from 'svelte';
  import { apiCall } from '../api';
  import DiskStrip from '../fila/DiskStrip.svelte';
  import { createMetricsPoll } from '../fila/metrics-poll.svelte';
  import ServerMetrics from '../fila/ServerMetrics.svelte';

  // o painel "Saúde do servidor" é o mesmo da Fila (por enquanto a Fila também o mostra); a faixa de disco baixo é aviso, então falha de leitura não mostra nada
  const metrics = createMetricsPoll();
  onMount(metrics.start);

  let disk = $state<{ free: number | null; reserve: number } | null>(null);
  async function readDisk() {
    try {
      disk = await apiCall('getDisk', {});
    } catch {
      disk = null;
    }
  }
  onMount(() => {
    void readDisk();
    const timer = setInterval(() => document.hidden || void readDisk(), 30_000);
    return () => clearInterval(timer);
  });
</script>

<DiskStrip free={disk?.free ?? null} reserve={disk?.reserve ?? 0} />
<ServerMetrics poll={metrics.state} />

<style>
  /* no painel o título da seção fica abaixo do h1 da página, mais denso que na Fila */
  :global(#m-saude) {
    font-size: var(--text-lg);
  }
</style>
