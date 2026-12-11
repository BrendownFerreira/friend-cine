<script lang="ts">
  const gradient = $props.id();
</script>

<svg viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id={gradient} x2="0" y2="1">
      <stop stop-color="#131927" />
      <stop offset="1" stop-color="#0a0e17" />
    </linearGradient>
  </defs>
  <rect width="160" height="90" fill={`url(#${gradient})`} />
  <path fill="var(--line)" transform="translate(61 26) scale(0.38)" d="M20 18v36l30-18Zm18 12v52l42-26Z" />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
