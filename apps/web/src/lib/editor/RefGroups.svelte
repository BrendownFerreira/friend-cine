<script lang="ts">
  import type { TitleTorrentRefs, TorrentRef, TorrentRefLink } from '@friend-cine/shared';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import { formatBytes } from '../ui/format';
  import { fileName, filesText, shortCode, sortLinks, sourceLabel, sourceRole } from './torrent-refs';

  /** Só a lista: quem carrega, copia e abre os diálogos é o `TorrentRefs`. `copiedId`: a referência cujo link acabou de ser copiado. */
  type Props = {
    data: TitleTorrentRefs;
    copiedId: number | null;
    oncopy: (ref: TorrentRef) => void;
    onedit: (ref: TorrentRef) => void;
    onswap: (link: TorrentRefLink) => void;
    onunlink: (ref: TorrentRef, link: TorrentRefLink) => void;
    onlink: () => void;
  };
  let { data, copiedId, oncopy, onedit, onswap, onunlink, onlink }: Props = $props();
  const uid = $props.id();
</script>

{#if !data.available}
  <p class="note">A consulta de um link novo precisa do torrent ligado neste servidor, e ele não está. Dá para ver, copiar e editar os links e desligar arquivos.</p>
{/if}

{#if data.refs.length === 0 && data.unlinked.length === 0}
  <p class="empty">Este título ainda não tem arquivos de origem.</p>
{/if}

{#each data.refs as ref (ref.id)}
  <article class="group" aria-labelledby="{uid}-r{ref.id}">
    <header>
      <div class="id">
        <h3 id="{uid}-r{ref.id}" title={ref.name}>{ref.name}</h3>
        <p class="meta"><span>código {shortCode(ref.infoHash)}</span><span>{filesText(ref.links.length)}</span></p>
      </div>
      <div class="acts">
        <Button type="button" variant="ghost" aria-label={`Copiar link de ${ref.name}`} onclick={() => oncopy(ref)}>Copiar link</Button>
        <Button type="button" variant="ghost" aria-label={`Editar link de ${ref.name}`} onclick={() => onedit(ref)}>Editar link</Button>
      </div>
    </header>
    <p class="copied" role="status">{copiedId === ref.id ? 'Link copiado' : ''}</p>
    {#if !ref.hasTrackers}
      <p class="warn">
        <Icon name="alert" size={18} />
        <span>O link guardado tem só o código do torrent, sem rastreadores, e a busca pode não achar ninguém.</span>
        <Button type="button" variant="ghost" aria-label={`Editar link de ${ref.name}, que não tem rastreadores`} onclick={() => onedit(ref)}>Editar link</Button>
      </p>
    {/if}
    <ul>
      {#each sortLinks(ref.links) as l (l.sourceId)}
        {@const label = sourceLabel(l)}
        <li data-link={l.sourceId}>
          <span class="pos">{label}</span>
          <span class="file" title={l.filePath}>{fileName(l.filePath)}</span>
          <span class="size" title={l.sourceSize === l.fileSize ? undefined : `No torrent: ${formatBytes(l.fileSize)}. No servidor: ${formatBytes(l.sourceSize)}.`}>{formatBytes(l.sourceSize)}</span>
          {#if l.verified}
            <span class="badge ok"><Icon name="check" size={16} />conferido</span>
          {:else}
            <span class="badge"><Icon name="alert" size={16} />não conferido</span>
          {/if}
          <span class="acts">
            {#if data.available}
              <Button type="button" variant="ghost" aria-label={`Trocar o arquivo de ${label}`} onclick={() => onswap(l)}>Trocar</Button>
            {/if}
            <Button type="button" variant="ghost" aria-label={`Desligar ${label} de ${ref.name}`} onclick={() => onunlink(ref, l)}>Desligar</Button>
          </span>
        </li>
      {/each}
    </ul>
  </article>
{/each}

{#if data.unlinked.length > 0}
  <article class="group" aria-labelledby="{uid}-sem">
    <header>
      <h3 id="{uid}-sem">Sem referência</h3>
      {#if data.available}
        <div class="acts"><Button type="button" variant="primary" onclick={onlink}>Informar link</Button></div>
      {/if}
    </header>
    <ul>
      {#each data.unlinked as u (u.sourceId)}
        <li class="plain" data-unlinked={u.sourceId}>
          <span class="pos">{sourceLabel(u)}</span>
          <span class="file">{sourceRole(u)}</span>
          <span class="size">{formatBytes(u.size)}</span>
        </li>
      {/each}
    </ul>
  </article>
{/if}

<style>
  .note,
  .empty {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .group {
    display: grid;
    gap: 8px;
    padding: 14px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
  }
  .id {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  h3 {
    font-size: var(--text-md);
    overflow-wrap: anywhere;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    color: var(--muted);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-left: auto;
  }
  .copied {
    min-height: 0;
    color: var(--ok);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .copied:empty {
    display: none;
  }
  .warn {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    color: var(--warn);
    font-size: var(--text-ui);
  }
  .warn span {
    flex: 1 1 240px;
    color: var(--text);
  }
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
    /* a seção mora numa coluna estreita mesmo em tela larga: a quebra olha a largura da lista, não a da janela */
    container-type: inline-size;
  }
  li {
    display: grid;
    grid-template-columns: 5.5rem minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 4px 12px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
  }
  li.plain {
    grid-template-columns: 5.5rem minmax(0, 1fr) auto;
    min-height: var(--tap);
  }
  .pos {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .file {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plain .file {
    color: var(--muted);
  }
  .size {
    color: var(--muted);
    font-size: var(--text-ui);
    font-variant-numeric: tabular-nums;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--warn);
    font-size: var(--text-sm);
    font-weight: 600;
    white-space: nowrap;
  }
  .badge.ok {
    color: var(--ok);
  }
  /* lista estreita: posição e arquivo em cima, tamanho e selo no meio, ações embaixo */
  @container (max-width: 559px) {
    li {
      grid-template-columns: auto minmax(0, 1fr);
    }
    li .size,
    li .badge {
      grid-row: 2;
    }
    li .badge {
      grid-column: 2;
      justify-self: end;
    }
    li > .acts {
      grid-column: 1 / -1;
      margin-left: 0;
    }
    li.plain {
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    li.plain .size {
      grid-row: auto;
    }
  }
</style>
