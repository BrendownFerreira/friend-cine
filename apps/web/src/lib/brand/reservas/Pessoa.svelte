<script lang="ts">
  const gradient = $props.id();
</script>

<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id={gradient} x2="0" y2="1">
      <stop stop-color="#131927" />
      <stop offset="1" stop-color="#0a0e17" />
    </linearGradient>
  </defs>
  <rect width="100" height="100" fill={`url(#${gradient})`} />
  <g fill="var(--line)"><circle cx="50" cy="35" r="14"/><path d="M21 78a29 24 0 0 1 58 0Z"/></g>
  <path fill="var(--raised)" transform="translate(41 54) scale(0.18)" d="M20 18v36l30-18Zm18 12v52l42-26Z" />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
