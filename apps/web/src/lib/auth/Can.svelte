<script lang="ts">
  import type { Permission } from '@friend-cine/shared';
  import type { Snippet } from 'svelte';
  import { account, hasPermission } from './actor';

  /** Mostra o conteúdo só para quem tem a permissão. Sem sessão (ou ainda carregando) não mostra nada, nem o `fallback`. */
  type Props = { permission: Permission; fallback?: Snippet; children: Snippet };
  let { permission, fallback, children }: Props = $props();
</script>

{#if hasPermission($account, permission)}
  {@render children()}
{:else if $account && fallback}
  {@render fallback()}
{/if}
