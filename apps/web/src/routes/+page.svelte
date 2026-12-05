<script lang="ts">
  import { apiCall } from '../lib/api';

  const health = apiCall('health', {});
</script>

<h1>Friend Cine</h1>
{#await health}
  <p>Verificando a API…</p>
{:then h}
  <p>API no ar (versão {h.version}).</p>
{:catch}
  <p>API indisponível.</p>
{/await}
