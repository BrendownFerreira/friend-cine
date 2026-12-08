<script lang="ts">
  import { Slot, generatableSlots, type Job, type Version, type VersionOrigin } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import { ApiClientError, apiCall } from '../api';
  import Button from '../ui/Button.svelte';
  import { slotName, versionStateText } from '../titulo/playable-state';
  import UploadButton from './UploadButton.svelte';

  type Props = { playableId: number; versions: Version[]; activeJobs: Job[]; onversion: (v: Version) => void; onreload: () => void };
  let { playableId, versions, activeJobs, onversion, onreload }: Props = $props();

  const stateText = versionStateText;
  const originText: Record<VersionOrigin, string> = { passthrough: 'Cópia do original', generated: 'Gerada a partir do original', custom: 'Arquivo próprio' };

  let busy = $state<string | null>(null);
  let errors = $state<Record<string, string>>({});
  let root: HTMLElement | undefined = $state();

  const all = $derived(
    Slot.options.map((slot) => ({
      slot,
      version: versions.find((v) => v.slot === slot) ?? null,
      job: activeJobs.find((j) => j.targetType === 'version' && j.targetId === versions.find((v) => v.slot === slot)?.id) ?? null,
    })),
  );
  // a original entra no degrau dela: só as posições menores podem ser geradas; as iguais ou maiores só aparecem se
  // já têm arquivo próprio, e o envio para elas fica numa linha à parte. Original ainda sem análise: tudo como antes.
  const original = $derived(versions.find((v) => v.slot === 'original') ?? null);
  const generatable = $derived(original?.width && original.height ? (generatableSlots(original.width, original.height) as Slot[]) : null);
  const shown = $derived(all.filter((r) => r.slot === 'original' || !generatable || generatable.includes(r.slot) || (r.version?.state ?? 'off') !== 'off'));
  // as maiores que a original (arquivo próprio) ficam acima dela
  const rows = $derived(generatable ? [...shown.filter((r) => r.slot !== 'original' && !generatable.includes(r.slot)), ...shown.filter((r) => r.slot === 'original' || generatable.includes(r.slot))] : shown);
  const uploadOnly = $derived(all.filter((r) => !shown.includes(r)).flatMap((r) => (r.slot === 'original' ? [] : [r.slot])));

  async function toggle(slot: Exclude<Slot, 'original'>, on: boolean) {
    if (busy) return;
    busy = slot;
    errors[slot] = '';
    try {
      onversion(await apiCall(on ? 'activateVersion' : 'deactivateVersion', { params: { id: playableId, slot } }));
    } catch (e) {
      errors[slot] = e instanceof ApiClientError ? e.message : 'Não foi possível salvar.';
    } finally {
      busy = null;
    }
    await tick();
    // o botão trocou de Ativar para Desligar: leva o foco junto se ele estava aqui ou se perdeu
    const active = document.activeElement;
    if (active === document.body || root?.contains(active)) root?.querySelector<HTMLElement>(`[data-slot-row="${slot}"] [data-slot-toggle]`)?.focus({ preventScroll: true });
  }
</script>

<ul class="rows" bind:this={root}>
  {#each rows as { slot, version, job } (slot)}
    {@const state = version?.state ?? 'off'}
    <li data-slot-row={slot} aria-busy={busy === slot || undefined}>
      <div class="head">
        <h3>{slotName(slot, version)}</h3>
        <span class="badge {state}"><span class="dot" aria-hidden="true"></span>{stateText[state]}{#if job && state === 'processing'}, {Math.round(job.progress * 100)}%{/if}</span>
      </div>
      <p class="info">
        {#if state === 'off'}
          {slot === 'original' ? 'Sem arquivo original.' : 'Esta posição não está sendo gerada.'}
        {:else}
          {version?.origin ? originText[version.origin] : ''}{#if version?.width && version?.height}, {version.width}×{version.height}{/if}{#if version?.codec}, {version.codec}{/if}
        {/if}
      </p>
      {#if version?.error && state === 'failed'}<p class="err" role="alert">{version.error}</p>{/if}
      {#if errors[slot]}<p class="err" role="alert">{errors[slot]}</p>{/if}
      {#if slot !== 'original'}
        <div class="actions">
          {#if state === 'off' || state === 'failed'}
            <Button type="button" variant="primary" data-slot-toggle onclick={() => toggle(slot, true)}>{state === 'failed' ? 'Tentar de novo' : 'Gerar'}</Button>
          {:else if version?.origin !== 'custom'}
            <Button type="button" data-slot-toggle onclick={() => toggle(slot, false)}>Desligar</Button>
          {/if}
          <!-- arquivo próprio sai em "Arquivos de origem" (Apagar); a API recusa desligar a posição dele -->
          <UploadButton label="Enviar arquivo próprio" {playableId} {slot} onfinished={onreload} />
        </div>
      {/if}
    </li>
  {/each}
  {#if uploadOnly.length}
    <li class="extra">
      <p class="info">Só dá para gerar versões menores que a original. Se você tem um arquivo próprio numa resolução igual ou maior, envie-o.</p>
      <div class="actions">
        {#each uploadOnly as slot (slot)}<UploadButton label={`Enviar arquivo ${slot}`} {playableId} {slot} onfinished={onreload} />{/each}
      </div>
    </li>
  {/if}
</ul>

<style>
  .rows {
    display: grid;
    gap: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 6px;
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 12px;
  }
  h3 {
    font-size: var(--text-md);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-ui);
    font-weight: 600;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--muted);
  }
  .ready .dot {
    background: var(--ok);
  }
  .queued .dot {
    background: var(--warn);
  }
  .processing .dot {
    background: var(--info);
  }
  .failed .dot {
    background: var(--bad);
  }
  .off {
    color: var(--muted);
  }
  .info {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .err {
    color: var(--bad);
    font-size: var(--text-ui);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px 16px;
    margin-top: 4px;
  }
</style>
