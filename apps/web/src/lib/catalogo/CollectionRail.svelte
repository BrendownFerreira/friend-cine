<script lang="ts">
  import type { Collection } from '@friend-cine/shared';
  import TitleRail from './TitleRail.svelte';

  // Trilho de capas de coleção: mesmo trilho dos títulos, com os cartazes apontando para /colecao/<id>.
  type Props = { id: string; title: string; collections: Pick<Collection, 'id' | 'name' | 'posterUrl'>[]; more?: string };
  let { id, title, collections, more }: Props = $props();
</script>

<TitleRail {id} {title} items={collections} {more} base="/colecao" />
