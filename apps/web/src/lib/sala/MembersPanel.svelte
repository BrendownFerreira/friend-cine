<script lang="ts">
  import type { Member } from '@friend-cine/shared';
  import Spinner from '../ui/Spinner.svelte';

  let { members, meId }: { members: Member[]; meId: string | undefined } = $props();
</script>

<ul class="members" aria-label="Quem está aqui">
  {#each members as m (m.id)}
    <li>
      <span class="avatar" aria-hidden="true">{(m.nickname.trim()[0] ?? '?').toLocaleUpperCase('pt-BR')}</span>
      <span class="nick">{m.nickname}</span>
      {#if m.owner}<span class="tag">dono</span>{/if}
      {#if m.id === meId}<span class="tag">você</span>{/if}
      {#if m.buffering}<span class="buf"><Spinner size={16} />Carregando</span>{/if}
    </li>
  {:else}
    <li class="none">Ninguém na sala ainda.</li>
  {/each}
</ul>

<style>
  .members {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--tap);
    padding: 0 4px;
  }
  .avatar {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: var(--raised);
    border: 1px solid var(--line);
    font-size: var(--text-sm);
    font-weight: 700;
  }
  .nick {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .tag {
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: var(--raised);
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .buf {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .none {
    color: var(--muted);
  }
</style>
