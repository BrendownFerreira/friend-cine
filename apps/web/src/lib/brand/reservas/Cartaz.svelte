<script lang="ts">
  const gradient = $props.id();
</script>

<svg viewBox="0 0 120 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id={gradient} x2="0" y2="1">
      <stop stop-color="#131927" />
      <stop offset="1" stop-color="#0a0e17" />
    </linearGradient>
  </defs>
  <rect width="120" height="180" fill={`url(#${gradient})`} />
  <path fill="var(--line)" transform="translate(39 69) scale(0.42)" d="M20 18v36l30-18Zm18 12v52l42-26Z" />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
