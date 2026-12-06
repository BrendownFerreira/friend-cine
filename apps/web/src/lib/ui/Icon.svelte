<script lang="ts" module>
  // Ícones desenhados à mão, um traço só (1.75) em grade de 24.
  const paths = {
    home: 'M4 11.5 12 5l8 6.5M6.5 10v9h11v-9',
    rooms: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.5 19c.4-3 2.5-4.5 5.5-4.5s5.1 1.5 5.5 4.5M16 6.2a3 3 0 0 1 0 5.6M17.5 14.8c1.7.5 2.8 1.9 3 4.2',
    manage: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
    inbox: 'M4 13.5 6.5 6h11l2.5 7.5M4 13.5V18h16v-4.5M4 13.5h4.5a3.5 3.5 0 0 0 7 0H20',
    queue: 'M5 7h14M5 12h14M5 17h8',
    activity: 'M12 7.5V12l3 2M20 12a8 8 0 1 1-2.5-5.8M20 4v4h-4',
    play: 'M8 5.5v13l10-6.5-10-6.5Z',
    check: 'm5 12.5 4.5 4.5L19 7.5',
    alert: 'M12 8v5M12 16.5v.01M10.3 4.6 3.6 16.5A2 2 0 0 0 5.3 19.5h13.4a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0Z',
    close: 'm6 6 12 12M18 6 6 18',
    search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM20 20l-4.8-4.8',
    refresh: 'M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 4.5v4h-4',
  } as const;

  export type IconName = keyof typeof paths;
</script>

<script lang="ts">
  type Props = { name: IconName; size?: number };
  let { name, size = 20 }: Props = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d={paths[name]} />
</svg>
