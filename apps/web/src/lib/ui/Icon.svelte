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
    pause: 'M8.5 5.5v13M15.5 5.5v13',
    volume: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4v-5ZM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
    muted: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4v-5ZM16 9.5l5 5M21 9.5l-5 5',
    expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
    audio: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v5H4v-5ZM20 14h-3v5h3v-5Z',
    subtitles: 'M4 6h16v12H4V6ZM7.5 11h3M13.5 11h3M7.5 14.5h5M15 14.5h1.5',
    quality: 'M3.5 6.5h17v11h-17v-11ZM7 9.5v5M10 9.5v5M7 12h3M13 9.5v5h1.5a2.5 2.5 0 0 0 0-5H13Z',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2 2M16 16l2 2M18 6l-2 2M8 16l-2 2',
    upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v4h16v-4',
    cast: 'M4 8V6h16v12h-6M4 12a6 6 0 0 1 6 6M4 16a2 2 0 0 1 2 2',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20c.5-3.5 3.5-5.5 7.5-5.5s7 2 7.5 5.5',
    'chevron-left': 'M14.5 6 8.5 12l6 6',
    'chevron-right': 'm9.5 6 6 6-6 6',
    grid: 'M4.5 4.5h6v6h-6v-6ZM13.5 4.5h6v6h-6v-6ZM4.5 13.5h6v6h-6v-6ZM13.5 13.5h6v6h-6v-6Z',
    lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13v-9Z',
    mail: 'M4 6.5h16v11H4v-11ZM4 7l8 6 8-6',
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
