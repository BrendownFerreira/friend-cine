<script lang="ts">
  import { MAGNET_MAX, type TitleTorrentRefs, type TorrentLookup } from '@friend-cine/shared';
  import { tick, untrack } from 'svelte';
  import Modal from '../admin/Modal.svelte';
  import SelectField from '../admin/SelectField.svelte';
  import { ApiClientError, apiCall } from '../api';
  import Field from '../auth/Field.svelte';
  import Spinner from '../ui/Spinner.svelte';
  import { formatBytes } from '../ui/format';
  import { assign, fileName, linksOf, pairBySize, videoFiles, type Assignment, type Candidate } from './torrent-refs';

  /**
   * Informar o link de um torrent e ligar as origens `sources` aos arquivos dele: um passo para colar e consultar, outro para conferir os pares.
   * Enter no campo do link só consulta; ligar é o botão do segundo passo.
   */
  type Props = { open: boolean; titleId: number; sources: Candidate[]; onlinked: (data: TitleTorrentRefs) => void; onclose: () => void };
  let { open, titleId, sources, onlinked, onclose }: Props = $props();

  let step = $state<'link' | 'pick'>('link');
  let magnet = $state('');
  let consulted = '';
  let lookup = $state<TorrentLookup | null>(null);
  let picked = $state<Assignment>({});
  let error = $state('');
  let busy = $state(false);
  let input: HTMLInputElement | undefined = $state();

  const videos = $derived(lookup ? videoFiles(lookup) : []);
  const options = $derived([{ value: '', label: 'Não ligar' }, ...videos.map((f) => ({ value: f.index, label: `${fileName(f.path)} (${formatBytes(f.size)})` }))]);
  const message = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.message : fallback);

  $effect(() => {
    if (!open) return;
    untrack(() => {
      step = 'link';
      magnet = consulted = error = '';
      lookup = null;
      picked = {};
      busy = false;
    });
  });

  async function consult() {
    const m = magnet.trim();
    if (!m) return void ((error = 'Cole o link magnético do torrent.'), input?.focus());
    busy = true;
    error = '';
    try {
      const r = await apiCall('lookupTorrentRef', { body: { magnet: m } });
      consulted = m;
      lookup = r;
      picked = pairBySize(videoFiles(r), sources);
      step = 'pick';
      // o campo do link saiu da tela com o foco: ele passa para o primeiro par
      void tick().then(() => document.getElementById(`refmodal-${sources[0]?.sourceId}`)?.focus());
    } catch (e) {
      error = message(e, 'Não foi possível consultar o torrent.');
      // o botão desabilitado pelo pedido tirou o foco: volta para o campo
      if (document.activeElement === document.body) input?.focus({ preventScroll: true });
    } finally {
      busy = false;
    }
  }

  async function link() {
    const links = linksOf(sources, picked);
    if (links.length === 0) return void (error = 'Escolha ao menos um arquivo do torrent para ligar.');
    busy = true;
    error = '';
    try {
      onlinked(await apiCall('linkTorrentRef', { params: { id: titleId }, body: { magnet: consulted, links } }));
    } catch (e) {
      error = message(e, 'Não foi possível ligar os arquivos.');
    } finally {
      busy = false;
    }
  }

  const back = () => {
    step = 'link';
    error = '';
    void tick().then(() => input?.focus());
  };
</script>

<Modal
  {open}
  title={sources.length === 1 ? `Origem de ${sources[0]!.label}` : 'Informar link do torrent'}
  submitLabel={step === 'link' ? 'Consultar' : 'Ligar'}
  {busy}
  {error}
  errorId="refmodal-erro"
  onsubmit={step === 'link' ? consult : link}
  {onclose}
>
  {#if step === 'link'}
    <p>Cole o link magnético do torrent de onde vieram os arquivos. O servidor consulta a lista de arquivos dele, o que pode levar até 1 minuto.</p>
    <Field id="refmodal-link" label="Link magnético" bind:value={magnet} bind:input autocomplete="off" maxlength={MAGNET_MAX} hint="Começa com magnet:?xt=urn:btih:" sharedError={error ? 'refmodal-erro' : ''} />
    {#if busy}<p class="wait" role="status"><Spinner size={18} />Consultando o torrent…</p>{/if}
  {:else if lookup}
    <p>
      <strong>{lookup.name}</strong>: {videos.length === 1 ? '1 arquivo de vídeo' : `${videos.length} arquivos de vídeo`}.
      {#if videos.length === 0}Este torrent não tem vídeo para ligar.{:else}Confira o par de cada origem; tamanhos iguais já vêm ligados.{/if}
    </p>
    {#each sources as s (s.sourceId)}
      {@const f = videos.find((x) => x.index === picked[s.sourceId])}
      <div class="pair">
        <SelectField
          id="refmodal-{s.sourceId}"
          label={`${s.label} (${formatBytes(s.size)})`}
          bind:value={() => picked[s.sourceId] ?? '', (v) => (picked = assign(picked, s.sourceId, v === '' ? null : Number(v)))}
          {options}
        />
        {#if f}
          <p class="size" class:diff={f.size !== s.size}>{f.size === s.size ? 'Mesmo tamanho declarado; o servidor confere com o arquivo ao ligar.' : `Tamanho diferente (${formatBytes(f.size)}): ficará não conferido.`}</p>
        {/if}
      </div>
    {/each}
    <button type="button" class="again" onclick={back}>Trocar o link</button>
  {/if}
</Modal>

<style>
  .wait {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pair {
    display: grid;
    gap: 4px;
  }
  .size {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .size.diff {
    color: var(--warn);
  }
  .again {
    justify-self: start;
    min-height: var(--tap);
    padding: 0 4px;
    border: 0;
    background: none;
    color: var(--muted);
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }
  .again:hover {
    color: var(--text);
  }
</style>
