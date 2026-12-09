<script lang="ts" generics="T extends { id: number; language: string; label: string | null; enabled: boolean; isDefault: boolean }">
  import type { Snippet } from 'svelte';
  import { ApiClientError } from '../api';
  import LanguageSelect from './LanguageSelect.svelte';
  import { languageChanger, languageName } from './tracks';

  // Uma faixa (áudio ou legenda): rótulo editável, ligar e padrão (e forçada nas legendas). `save` chama a API e devolve a faixa.
  type Props = {
    track: T;
    meta: string;
    chip?: string;
    forced?: boolean;
    unsupported?: string;
    save: (patch: Record<string, unknown>) => Promise<T>;
    onupdate: (t: T) => void;
    actions?: Snippet;
  };
  let { track, meta, chip, forced, unsupported, save, onupdate, actions }: Props = $props();

  const uid = $props.id();
  let draft = $state<string | null>(null); // null: sem edição, vale o rótulo da faixa
  let busy = $state(false);
  let error = $state('');
  let saved = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));

  const label = $derived(draft ?? track.label ?? '');

  async function run(patch: Record<string, unknown>): Promise<void> {
    if (busy) return;
    busy = true;
    error = '';
    saved = false;
    const sent = draft;
    try {
      onupdate(await save(patch));
      if ('label' in patch && draft === sent) draft = null; // o que o dono digitou durante o voo não se perde
      saved = true;
      clearTimeout(timer);
      timer = setTimeout(() => (saved = false), 2500);
    } catch (e) {
      error = e instanceof ApiClientError ? e.message : 'Não foi possível salvar.';
    } finally {
      busy = false;
    }
  }
  // troca rápida de idioma: um PATCH por vez, só a última escolha vai depois, e "rótulo vazio?" vale o do começo da rajada
  const changeLanguage = languageChanger(() => ({ language: track.language, label: draft ?? track.label }), run);
  function commitLabel() {
    if (draft === null) return;
    const next = draft.trim() || null;
    if (next === track.label) return void (draft = null);
    void run({ label: next });
  }
  // desligar a faixa padrão tira o padrão junto
  const toggleEnabled = () => run(track.enabled ? { enabled: false, isDefault: false } : { enabled: true });
</script>

<li class="row" class:off={!track.enabled && !unsupported} aria-busy={busy || undefined}>
  <div class="id">
    <span class="lang">{languageName(track.language)}</span>
    {#if chip}<span class="chip">{chip}</span>{/if}
    <span class="meta">{meta}</span>
  </div>
  {#if unsupported}
    <p class="why">{unsupported}</p>
  {:else}
    <div class="lang-field">
      <label for="{uid}-g" class="visually-hidden">Idioma da faixa</label>
      <LanguageSelect id="{uid}-g" value={track.language} onchange={changeLanguage} />
    </div>
    <div class="label">
      <label for="{uid}-l" class="visually-hidden">Rótulo da faixa em {languageName(track.language)}</label>
      <input
        id="{uid}-l"
        value={label}
        placeholder="Rótulo (ex.: {languageName(track.language)})"
        maxlength="60"
        autocomplete="off"
        oninput={(e) => (draft = e.currentTarget.value)}
        onblur={commitLabel}
        onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), commitLabel())}
      />
    </div>
    <div class="toggles">
      <button type="button" role="switch" aria-checked={track.enabled} onclick={toggleEnabled}>Ligada</button>
      <button type="button" aria-pressed={track.isDefault} disabled={!track.enabled} aria-describedby={track.enabled ? undefined : `${uid}-h`} onclick={() => run({ isDefault: !track.isDefault })}>Padrão</button>
      {#if forced !== undefined}
        <button type="button" aria-pressed={forced} disabled={!track.enabled} aria-describedby={track.enabled ? undefined : `${uid}-h`} onclick={() => run({ forced: !forced })}>Forçada</button>
      {/if}
      {@render actions?.()}
    </div>
    {#if !track.enabled}<p id="{uid}-h" class="hint">Ligue a faixa para torná-la padrão{forced !== undefined ? ' ou forçada' : ''}.</p>{/if}
    <p class="state" role={error ? 'alert' : 'status'} class:bad={!!error}>{error || (busy ? 'Salvando…' : saved ? 'Salvo' : '')}</p>
  {/if}
</li>

<style>
  .row {
    display: grid;
    gap: 8px;
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }
  .id {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .lang {
    font-weight: 700;
  }
  .chip {
    padding: 1px 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    color: var(--muted);
    font-size: var(--text-sm);
  }
  .meta {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .off .lang {
    color: var(--muted);
  }
  input {
    width: 100%;
    min-height: var(--tap);
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  input:focus-visible {
    outline-offset: 0;
    border-color: var(--accent);
  }
  .toggles {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .toggles button {
    min-height: var(--tap);
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-weight: 600;
    cursor: pointer;
  }
  .toggles button:hover:not(:disabled) {
    color: var(--text);
    border-color: var(--muted);
  }
  .toggles button[aria-checked='true'],
  .toggles button[aria-pressed='true'] {
    background: var(--text);
    border-color: var(--text);
    color: var(--bg);
  }
  .toggles button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .hint,
  .why {
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .state {
    min-height: 1.4em;
    color: var(--muted);
    font-size: var(--text-ui);
  }
  .state.bad {
    color: var(--bad);
  }
  /* a coluna do editor é mais estreita que a janela (lateral do /admin), então a medida é a dela */
  @container editor (min-width: 620px) {
    .row {
      grid-template-columns: 1fr minmax(160px, 200px) minmax(180px, 240px) auto;
      align-items: center;
    }
    .hint,
    .state {
      grid-column: 1 / -1;
    }
    .state {
      min-height: 0;
    }
  }
</style>
