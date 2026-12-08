<script lang="ts">
  import type { Slot } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import Button from '../ui/Button.svelte';
  import { formatBytes } from '../ui/format';
  import Confirm from './Confirm.svelte';
  import { startUpload } from './upload';

  // Botão de "enviar arquivo": escolhe o arquivo, envia por tus com progresso e "Cancelar".
  // Com `confirm`, o clique abre antes uma confirmação e só então o seletor de arquivos.
  type Props = {
    label: string;
    playableId: number;
    slot?: Exclude<Slot, 'original'>;
    replaceOriginal?: boolean;
    confirm?: { title: string; text: string; confirmLabel: string };
    onfinished: () => void;
  };
  let { label, playableId, slot, replaceOriginal, confirm, onfinished }: Props = $props();

  let phase = $state<'idle' | 'sending' | 'done' | 'error'>('idle');
  let sent = $state(0);
  let total = $state(0);
  let message = $state('');
  let asking = $state(false);
  let root: HTMLElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let stopUpload: { cancel: () => void; discard: () => void } | null = null;

  const percent = $derived(total ? Math.min(100, Math.round((sent / total) * 100)) : 0);

  // o foco só volta ao botão se continua aqui dentro ou se se perdeu para o body (o botão sumiu durante o envio)
  async function refocus() {
    await tick();
    const active = document.activeElement;
    if (root?.contains(active) || active === document.body) root?.querySelector<HTMLElement>('[data-upload-trigger]')?.focus({ preventScroll: true });
  }

  function pick() {
    asking = false;
    input?.click();
  }
  function onfile() {
    const file = input?.files?.[0];
    if (!file) return;
    phase = 'sending';
    sent = 0;
    total = file.size;
    message = '';
    const end = (next: 'idle' | 'done' | 'error', text: string) => {
      stopUpload = null;
      phase = next;
      message = text;
      void refocus();
    };
    try {
      stopUpload = startUpload(
        file,
        { filename: file.name, playableId, ...(slot ? { slot } : {}), ...(replaceOriginal ? { replaceOriginal: true } : {}) },
        {
          onProgress: (s, t) => ((sent = s), (total = t)),
          onSuccess: () => (end('done', 'Enviado. O processamento entra na fila.'), onfinished()),
          onError: (m) => end('error', m),
        },
      );
    } catch {
      end('error', 'Não foi possível iniciar o envio deste arquivo.');
    }
    if (input) input.value = '';
  }
  function cancel() {
    stopUpload?.discard(); // "Cancelar" descarta o parcial no servidor
    stopUpload = null;
    phase = 'idle';
    message = 'Envio cancelado.';
    void refocus();
  }
  $effect(() => () => stopUpload?.cancel()); // sair da tela só interrompe
</script>

<div class="upload" bind:this={root}>
  <input bind:this={input} class="visually-hidden" type="file" accept="video/*,.mkv" tabindex="-1" aria-hidden="true" onchange={onfile} />
  {#if phase === 'sending'}
    <div class="sending">
      <progress max="100" value={percent} aria-label={`Enviando, ${percent}%`}></progress>
      <span class="pct">{percent}%</span>
      <span class="size">{formatBytes(sent)} de {formatBytes(total)}</span>
      <Button type="button" variant="ghost" onclick={cancel}>Cancelar</Button>
    </div>
  {:else}
    <Button type="button" icon="upload" data-upload-trigger onclick={() => (confirm ? (asking = true) : pick())}>{label}</Button>
  {/if}
  {#if message}
    <p class="msg" class:bad={phase === 'error'} role={phase === 'error' ? 'alert' : 'status'}>{message}</p>
  {/if}
  {#if confirm}
    <Confirm open={asking} {...confirm} onconfirm={pick} oncancel={() => (asking = false)} />
  {/if}
</div>

<style>
  .upload {
    display: grid;
    gap: 6px;
    justify-items: start;
  }
  .sending {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    min-height: var(--tap);
  }
  progress {
    width: min(220px, 50vw);
    height: 8px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--raised);
    accent-color: var(--accent);
    appearance: none;
  }
  progress::-webkit-progress-bar {
    border-radius: var(--radius-pill);
    background: var(--raised);
  }
  progress::-webkit-progress-value {
    border-radius: var(--radius-pill);
    background: var(--accent);
  }
  .pct {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .size {
    color: var(--muted);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }
  .msg {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .msg.bad {
    color: var(--bad);
  }
</style>
