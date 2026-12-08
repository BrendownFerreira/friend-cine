<script lang="ts">
  import type { ChatMessage } from '@friend-cine/shared';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  type Props = { messages: ChatMessage[]; meId: string | undefined; onsend: (text: string) => void; disabled?: boolean; canStart?: boolean; onstart?: (playableId: number) => void };
  let { messages, meId, onsend, disabled = false, canStart = false, onstart }: Props = $props();

  const broken = new SvelteSet<string>(); // cartazes que não carregaram: ficam no ícone, sem tentar de novo

  let list = $state<HTMLElement>();
  let text = $state('');
  let stuck = true; // a lista gruda no fim enquanto a pessoa não rolou para cima

  const time = (at: number) => new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const onscroll = () => list && (stuck = list.scrollHeight - list.scrollTop - list.clientHeight < 48);

  // a biblioteca guarda só as últimas mensagens: o tamanho da lista para de crescer, o id da última não
  $effect(() => {
    void messages.at(-1)?.id;
    if (stuck) tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || disabled) return;
    onsend(t.slice(0, 500));
    text = '';
    stuck = true;
  }
</script>

<div class="chat">
  <div class="list" role="log" aria-label="Mensagens do chat" bind:this={list} {onscroll}>
    {#each messages as m (m.id)}
      {#if m.suggestion}
        {@const s = m.suggestion}
        <div class="msg card" class:mine={m.memberId === meId}>
          <span class="head"><span><b>{m.nickname}</b> sugeriu</span><time>{time(m.at)}</time></span>
          <span class="what">
            <span class="poster" aria-hidden="true">
              {#if s.posterUrl && !broken.has(s.posterUrl)}
                <img src={s.posterUrl} alt="" loading="lazy" draggable="false" onerror={() => broken.add(s.posterUrl!)} />
              {:else}
                <Icon name="play" size={20} />
              {/if}
            </span>
            <span class="info">
              <b>{s.titleName}</b>
              {#if s.episodeLabel}<span class="ep">{s.episodeLabel}</span>{/if}
            </span>
          </span>
          {#if canStart}
            <Button variant="primary" icon="play" aria-label={`Começar ${s.titleName}${s.episodeLabel ? `, ${s.episodeLabel}` : ''}`} onclick={() => onstart?.(s.playableId)}>Começar</Button>
          {/if}
        </div>
      {:else}
        <p class="msg" class:mine={m.memberId === meId}>
          <span class="head"><b>{m.nickname}</b><time>{time(m.at)}</time></span>
          <span class="text">{m.text}</span>
        </p>
      {/if}
    {:else}
      <p class="none">Ninguém falou ainda. Mande a primeira mensagem.</p>
    {/each}
  </div>
  <form onsubmit={submit}>
    <input bind:value={text} {disabled} maxlength="500" placeholder={disabled ? 'Você ainda não entrou na sala' : 'Escreva uma mensagem'} aria-label="Mensagem do chat" autocomplete="off" enterkeyhint="send" />
    <button type="submit" disabled={disabled || !text.trim()}>Enviar</button>
  </form>
</div>

<style>
  .chat {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    height: 100%;
    min-height: 0;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 4px 12px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .msg {
    display: grid;
    gap: 2px;
    max-width: 92%;
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--radius-md);
    background: var(--raised);
    overflow-wrap: anywhere;
  }
  .msg.mine {
    align-self: flex-end;
    background: color-mix(in srgb, var(--text) 10%, var(--raised));
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--text-sm);
  }
  .card {
    gap: 8px;
    width: 92%;
  }
  .card .head {
    justify-content: space-between;
    color: var(--muted);
  }
  .card .head b {
    color: var(--text);
  }
  .what {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .poster {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--radius-xs);
    background: var(--surface);
    color: var(--muted);
  }
  .poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .info {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .ep {
    color: var(--muted);
    font-size: var(--text-sm);
  }
  time {
    color: var(--muted);
  }
  .none {
    margin: auto;
    padding: 24px 8px;
    color: var(--muted);
    text-align: center;
  }
  form {
    display: flex;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  input {
    flex: 1;
    min-width: 0;
    min-height: var(--tap);
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
    color: var(--text);
  }
  button {
    flex: none;
    min-height: var(--tap);
    padding: 0 18px;
    border: 0;
    font-weight: 700;
    border-radius: var(--radius);
    background: var(--accent);
    color: var(--on-accent);
    cursor: pointer;
  }
  button:disabled {
    background: var(--raised);
    color: var(--muted);
    opacity: 1;
    cursor: not-allowed;
  }
</style>
