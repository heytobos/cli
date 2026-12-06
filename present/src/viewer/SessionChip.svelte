<!--
  Which session the room's answers go into, in the presenter's header: a new one, or one carried on
  from before, since Present decides by itself (activities.ts, carriesOn) and a second talk soon
  after the first may go on in the first's session. Both say so, neither as a fault: green, New
  session and its start; blue, Continuing and the start of the session carried on. Tinted until the
  room's first answer here, when what Present did has been seen; then the dot alone says it.

  Hovered, focused or clicked, its menu offers the other way from the one Present went: a new
  session, which asks once more, as the answers so far stay behind; or, before the new session's
  first answer, the session before to continue, as after a break, which moves nothing. With neither
  to offer, the chip is no button.
-->
<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import { tooltip } from '@tobos/site/tooltip';

  let {
    started,
    carried,
    settled,
    answers,
    previous,
    busy = false,
    onnew,
    oncontinue,
  }: {
    /** When the session started, on the clock: 14:05. */
    started: string;
    /** Present carried on a session from before this talk. */
    carried: boolean;
    /** The room has answered here since: the chip quietens. */
    settled: boolean;
    /** Answers in the session, to every poll. */
    answers: number;
    /** The session before, while this one may continue it instead. */
    previous: { started: string; answers: number } | null;
    /** A change asked for and not yet made. */
    busy?: boolean;
    onnew: () => void;
    oncontinue: () => void;
  } = $props();

  const canNew = $derived(carried || answers > 0);
  const canContinue = $derived(!carried && previous !== null);
  const menu = $derived(canNew || canContinue);
  /** Opened by a click (it stays when the pointer leaves), or asking whether to start a new one. */
  let step = $state<'menu' | 'confirm' | null>(null);
  /** Closed by Esc: the pointer still over it doesn't open it again until it leaves. */
  let shut = $state(false);
  let root = $state<HTMLElement>();
  let chip = $state<HTMLElement>();
  let list = $state<HTMLElement>();

  /**
   * The menu under the chip, fixed to the window: the header's left side clips what overflows it,
   * so a menu inside it would be cut off. Placed each time it may open.
   */
  function place() {
    if (!chip || !list) return;
    const box = chip.getBoundingClientRect();
    list.style.top = `${box.bottom + 6}px`;
    list.style.left = `${box.left}px`;
  }

  // Open, a click elsewhere closes it, as Esc does.
  $effect(() => {
    if (!step) return;
    const away = (event: PointerEvent) => {
      if (!root?.contains(event.target as Node)) step = null;
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  });
  // Nothing left to offer, as after the first answer of a new session: nothing stays open.
  $effect(() => {
    if (!menu) step = null;
  });

  const label = $derived(
    carried ? `Continuing the ${started} session` : `New session, since ${started}`,
  );
  const answered = (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'}`;
  /**
   * In a new session, another new one is starting over, as after a rehearsal: said so, with its
   * own mark, not the chip's dot and words once more. Carried on, it is the new session the chip
   * isn't, in green.
   */
  const fresh = $derived(carried ? 'Start a new session' : 'Start over');
</script>

<!-- Esc closes the menu here, and goes no further: in the presenter's view it ends the talk. -->
<span
  class="session"
  class:open={step !== null}
  class:shut
  bind:this={root}
  role="presentation"
  onpointerenter={place}
  onpointerleave={() => (shut = false)}
  onfocusin={place}
  onkeydown={(event) => {
    // Open by focus too, which leaves `step` unset: Esc closes it there as well, and lets go of it.
    if (event.key !== 'Escape' || !menu) return;
    event.stopPropagation();
    step = null;
    shut = true;
    (document.activeElement as HTMLElement | null)?.blur();
  }}
>
  {#if menu}
    <button
      bind:this={chip}
      class="chip"
      class:carried
      class:settled
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={step !== null}
      onclick={() => {
        place();
        shut = false;
        step = step ? null : 'menu';
      }}
    >
      <span class="dot" aria-hidden="true"></span>
      <span aria-hidden="true">{carried ? 'Continuing' : 'New session'}</span>
      <span class="at" aria-hidden="true">{started}</span>
      <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
    </button>
  {:else}
    <span class="chip" class:carried class:settled role="status" aria-label={label}>
      <span class="dot" aria-hidden="true"></span>
      <span aria-hidden="true">{carried ? 'Continuing' : 'New session'}</span>
      <span class="at" aria-hidden="true">{started}</span>
    </span>
  {/if}
  {#if menu}
    <span class="menu" role="menu" bind:this={list}>
      {#if step === 'confirm'}
        <span class="head">{fresh}?</span>
        <span class="text"
          >{#if answers}This session keeps its {answered(answers)}.{' '}{/if}Phones in the room tap
          Join once more.</span
        >
        <span class="acts">
          <button
            class="btn btn-primary"
            disabled={busy}
            onclick={() => {
              step = null;
              onnew();
            }}>{carried ? 'Start it' : 'Start over'}</button
          >
          <button class="btn btn-ghost" onclick={() => (step = null)}>Cancel</button>
        </span>
      {:else}
        <span class="sub">{answers ? answered(answers) : 'No answers yet'} in this session</span>
        {#if canContinue && previous}
          <button
            class="row"
            role="menuitem"
            disabled={busy}
            {@attach tooltip({
              text: `Goes back to the ${previous.started} session and its ${answered(previous.answers)}. Phones that joined this one tap Join once more.`,
              placement: 'right',
              outside: '.menu',
            })}
            onclick={() => {
              step = null;
              oncontinue();
            }}
            ><span class="dot carried" aria-hidden="true"></span>Continue the {previous.started}
            session</button
          >
        {/if}
        {#if canNew}
          <button
            class="row"
            role="menuitem"
            disabled={busy}
            {@attach tooltip({
              text: `Answers from here on go into a session of their own. This one keeps its ${answered(answers)}.`,
              placement: 'right',
              outside: '.menu',
            })}
            onclick={() => (step = 'confirm')}
            >{#if carried}<span class="dot" aria-hidden="true"></span>{:else}<RotateCcw
                size={14}
                strokeWidth={1.75}
                aria-hidden="true"
              />{/if}{fresh}</button
          >
        {/if}
      {/if}
    </span>
  {/if}
</span>

<style>
  /* Green new, blue continuing: neither the red of a fault, and neither in the palette, which has
     no colour for a state that is fine either way (look-allow.ts). */
  .session {
    --new: #4ade80;
    --carried: #60a5fa;
    position: relative;
    flex: none;
  }
  .chip,
  .row {
    --hue: var(--new);
  }
  .chip.carried,
  .dot.carried {
    --hue: var(--carried);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 26px;
    padding: 0 10px;
    border: 1px solid color-mix(in srgb, var(--hue) 60%, transparent);
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--hue) 14%, transparent);
    color: var(--ink);
    font: 500 var(--text-label) / 1 var(--sans);
    white-space: nowrap;
    transition:
      background-color 600ms ease,
      border-color 600ms ease;
  }
  .chip.settled {
    border-color: var(--edge);
    background: transparent;
  }
  button.chip {
    cursor: pointer;
  }
  .session:hover button.chip.settled,
  .open button.chip.settled {
    background: var(--line);
  }
  .chip :global(svg) {
    margin: 0 -2px 0 -3px;
    color: var(--ink-2);
  }
  .at {
    margin-left: -1px;
    color: var(--ink-2);
    font-weight: 400;
  }
  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--hue);
  }
  /* The menu, as the keys' popover: under the chip (place), the gap to it bridged so the pointer
     can move into it without it closing. */
  .menu {
    position: fixed;
    z-index: 10;
    display: none;
    flex-direction: column;
    gap: var(--s2);
    box-sizing: border-box;
    width: 288px;
    padding: var(--s3);
    border: 1px solid var(--line);
    border-radius: var(--radius-card);
    background: var(--ground);
    box-shadow: var(--shadow-float);
    color: var(--ink);
    font: 400 var(--text-ui) / 1.4 var(--sans);
    white-space: normal;
  }
  .menu::before {
    content: '';
    position: absolute;
    inset: -8px 0 auto;
    height: 8px;
  }
  .session:not(.shut):hover .menu,
  .session:not(.shut):focus-within .menu,
  .open .menu {
    display: flex;
  }
  .sub {
    color: var(--ink-2);
    font-size: var(--text-label);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    /* Out into the menu's padding on both sides: a button doesn't stretch past its margins. */
    box-sizing: border-box;
    width: calc(100% + 2 * var(--s2));
    margin: 0 calc(-1 * var(--s2));
    padding: 6px var(--s2);
    border: 0;
    border-radius: var(--radius-key);
    background: transparent;
    color: var(--ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row .dot {
    margin: 0 2px;
  }
  .row :global(svg) {
    flex: none;
    margin: 0 -1px 0 -2px;
    color: var(--ink-2);
  }
  .row:hover,
  .row:focus-visible {
    background: var(--line);
  }
  .row:disabled {
    cursor: default;
    opacity: 0.5;
  }
  .head {
    font: 600 var(--text-cta) / 1.3 var(--sans);
  }
  .text {
    color: var(--ink-2);
  }
  .acts {
    display: flex;
    gap: var(--s2);
    margin-top: var(--s1);
  }
</style>
