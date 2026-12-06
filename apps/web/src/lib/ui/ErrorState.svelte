<script lang="ts">
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  type Props = { title?: string; message: string; onretry?: () => void };
  let { title = 'Não foi possível carregar', message, onretry }: Props = $props();
</script>

<div class="error" role="alert">
  <span class="icon"><Icon name="alert" size={28} /></span>
  <h2>{title}</h2>
  <p>{message}</p>
  {#if onretry}
    <div class="action"><Button icon="refresh" onclick={onretry}>Tentar de novo</Button></div>
  {/if}
</div>

<style>
  .error {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 48px 16px;
    text-align: center;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    margin-bottom: 8px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--bad) 14%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--bad) 40%, var(--line));
    color: var(--bad);
  }
  p {
    max-width: 44ch;
    color: var(--muted);
  }
  .action {
    margin-top: 16px;
  }
</style>
