<script lang="ts">
  let { size = 24, label }: { size?: number; label?: string } = $props();
</script>

<svg class="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
  <circle cx="12" cy="12" r="9" stroke="var(--line)" stroke-width="3" />
  <path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
</svg>

<style>
  .spin {
    animation: spin 0.8s linear infinite;
    color: var(--accent);
    flex: none;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
