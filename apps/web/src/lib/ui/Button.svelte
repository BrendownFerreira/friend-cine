<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
  import Icon, { type IconName } from './Icon.svelte';
  import Spinner from './Spinner.svelte';

  type Props = {
    variant?: 'primary' | 'secondary' | 'ghost';
    icon?: IconName;
    loading?: boolean;
    href?: string;
    children: Snippet;
  } & Omit<HTMLButtonAttributes, 'children'> &
    Omit<HTMLAnchorAttributes, 'children' | 'type'>;

  let { variant = 'secondary', icon, loading = false, href, children, class: klass = '', disabled, ...rest }: Props = $props();
</script>

{#if href && !disabled}
  <a {href} class="btn {variant} {klass}" {...rest as HTMLAnchorAttributes}>
    {#if icon}<Icon name={icon} />{/if}
    <span class="label">{@render children()}</span>
  </a>
{:else}
  <button class="btn {variant} {klass}" disabled={disabled || loading} aria-busy={loading || undefined} {...rest as HTMLButtonAttributes}>
    {#if loading}<Spinner size={18} />{:else if icon}<Icon name={icon} />{/if}
    <span class="label">{@render children()}</span>
  </button>
{/if}

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: var(--tap);
    padding: 0 20px;
    border: 1px solid transparent;
    border-radius: var(--radius);
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    transition:
      background-color 0.15s var(--ease),
      border-color 0.15s var(--ease),
      transform 0.15s var(--ease);
  }
  /* texto longo quebra em bloco alinhado à esquerda, ao lado do ícone, em vez de centrar cada linha */
  .label {
    min-width: 0;
    text-align: start;
    text-wrap: balance;
  }
  .btn > :global(svg) {
    flex: none;
  }
  .btn {
    padding-block: 8px;
  }
  .btn:active:not(:disabled) {
    transform: scale(0.98);
  }
  .primary {
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 700;
  }
  .primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 88%, white);
  }
  .secondary {
    background: var(--raised);
    border-color: var(--line);
  }
  .secondary:hover:not(:disabled) {
    border-color: var(--muted);
  }
  .ghost {
    background: transparent;
    color: var(--muted);
  }
  .ghost:hover:not(:disabled) {
    background: var(--raised);
    color: var(--text);
  }
  .primary:disabled,
  .primary[aria-disabled='true'] {
    background: var(--raised);
    color: var(--muted);
    opacity: 1;
    cursor: not-allowed;
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
