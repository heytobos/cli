<!-- A scene's beats, a dot each, to put one on stage. A long scene shows them a page at a time,
     the page of the beat on stage, with a chevron each side that turns it where there are more. The
     beat on stage is the dot in ink, a little larger, with no number, which read as a count; the dot
     under the pointer shows its number, drawn over its neighbours so nothing moves. Large, under the
     stage, on a touch screen the dots stand further apart, each one's target the gap's half on
     either side and the row's height. The presenter has it (its rows, on its ink), and a share
     link's contents (code/present/src/viewer/contents.ts), turned over on the dark list; the deck's
     page has none, its stage stepping the scene: its
     colours are the ink's, and the paper's, which .on-ink turns over. -->
<script module lang="ts">
  /** The dots on a page. A scene with up to ALL beats shows them all, without chevrons. */
  export const PAGE = 8;
  export const ALL = 10;
  /**
   * In a list, the width a dot takes with the gap after it, and the two chevrons a paged strip
   * adds, with the room between them and the dots: what a row gains when the strip shows fewer dots
   * a page. (A finger's chevrons are larger.)
   */
  export const DOT = 8;
  export const CHEVRONS = 2 * (20 + 8);
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { tooltip } from './tooltip.ts';
  import type { Attachment } from 'svelte/attachments';

  let {
    beats,
    on,
    current,
    title,
    label,
    show,
    large = false,
    perPage,
    pointed = -1,
    summary,
    attach,
    onturn,
  }: {
    beats: string[];
    /** Whether the scene is on stage. */
    on: boolean;
    /** The beat on stage, if the scene is. */
    current: string | null;
    title: (beat: string, index: number) => string;
    label: (beat: string, index: number) => string;
    show: (beat: string) => void;
    /** A size larger, under the stage, rather than in a list of scenes; a finger's on a touch screen. */
    large?: boolean;
    /**
     * The dots it shows at once, where the row has little room: more beats than that go a page at
     * a time. Unset, a scene with up to ALL beats shows them all, a longer one PAGE a page.
     */
    perPage?: number;
    /** A beat shown elsewhere (a preview stepped by the keys): its number over its dot, as hovered. */
    pointed?: number;
    /** What the strip is, to a screen reader: "5 steps". */
    summary?: string;
    /** What the page adds to the strip (the deck page's letGo). */
    attach?: Attachment<HTMLElement>;
    /** A page turned by a chevron, with the first beat it brought into sight. */
    onturn?: (beat: number) => void;
  } = $props();

  const paged = $derived(beats.length > (perPage ?? ALL));
  const page = $derived(perPage ?? PAGE);
  const at = $derived(on && current ? beats.indexOf(current) : -1);
  // Pages are `page` apart, and the last ends with the scene, full.
  const clamp = (from: number) => Math.max(0, Math.min(from, beats.length - page));
  const pageOf = (beat: number) => clamp(Math.floor(Math.max(beat, 0) / page) * page);
  // The page shown: the one of a beat pointed at, else of the one on stage, until a chevron turns
  // it. A beat pointed at or put on stage off it turns it to that beat's; the pointer going back to
  // the whole slide (no beat pointed at) leaves it.
  let turned = $state(untrack(() => pageOf(pointed >= 0 ? pointed : at)));
  const start = $derived(paged ? clamp(turned) : 0);
  const follow = (beat: number) => {
    if (beat >= 0 && (beat < start || beat >= start + page)) turned = pageOf(beat);
  };
  // Another scene's beats (the strip under the stage, which stays as scenes change), or a row
  // with room for fewer dots a page: the page of the beat pointed at or on stage again.
  $effect.pre(() => {
    void beats;
    void page;
    untrack(() => (turned = pageOf(pointed >= 0 ? pointed : at)));
  });
  $effect.pre(() => {
    const beat = pointed;
    untrack(() => follow(beat));
  });
  $effect.pre(() => {
    const beat = at;
    untrack(() => follow(beat));
  });
  /** Back to the page of the beat on stage, or the first: the row is no longer the one pointed at. */
  export function reset() {
    turned = pageOf(at);
  }
  /** A chevron's click: a page on or back, the preview (onturn) at the first beat it brings in. */
  function turn(by: 1 | -1, chevron: HTMLElement) {
    const from = start;
    const to = clamp(from + by * page);
    if (to === from) return;
    turned = to;
    onturn?.(by > 0 ? Math.min(from + page, beats.length - 1) : from - 1);
    // Turned to the end by the keys, the focus goes to the chevron that turns back.
    void tick().then(() => {
      if (document.activeElement === chevron && chevron.classList.contains('off'))
        chevron.parentElement?.querySelector<HTMLElement>(`[data-turn="${-by}"]`)?.focus();
    });
  }
  /** What a chevron brings into sight, of how many: on a clamped last page, only the new ones. */
  const steps = (from: number, to: number) =>
    `${from === to ? `Step ${from}` : `Steps ${from}–${to}`} of ${beats.length}`;
  const back = $derived(steps(Math.max(0, start - page) + 1, start));
  const ahead = $derived(steps(start + page + 1, Math.min(beats.length, start + 2 * page)));

  const shown = $derived(paged ? beats.slice(start, start + page) : beats);
  const noop: Attachment<HTMLElement> = () => {};

  // A page turned, its new dots slide in from the side it was turned to.
  let strip: HTMLElement | undefined = $state();
  let was = untrack(() => start);
  $effect(() => {
    const now = start;
    untrack(() => {
      const by = Math.sign(now - was);
      const from = was;
      was = now;
      if (!by || !strip || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      for (const dot of strip.querySelectorAll<HTMLElement>('[data-beat]')) {
        const k = Number(dot.dataset.beat);
        if (k >= from && k < from + page) continue;
        dot.animate(
          [
            { translate: `${by * 6}px 0`, opacity: 0 },
            { translate: '0 0', opacity: 1 },
          ],
          { duration: 180, easing: 'cubic-bezier(0.22, 0.61, 0.24, 1)' },
        );
      }
    });
  });
</script>

<!-- A button, but not where there are no more: there it keeps its place, unseen, so the dots don't
     move and a click a turn too many lands on it and does nothing. Its click is its own, never the
     row's it is in. -->
{#snippet chevron(by: 1 | -1, off: boolean, name: string)}
  <button
    type="button"
    class="chevron"
    class:off
    data-turn={by}
    {@attach off ? undefined : tooltip({ text: name })}
    aria-label={off ? undefined : name}
    aria-hidden={off ? 'true' : undefined}
    tabindex={off ? -1 : undefined}
    onclick={(event) => {
      event.stopPropagation();
      if (!off) turn(by, event.currentTarget);
    }}
    ><svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"
      ><path d={by < 0 ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} /></svg
    ></button
  >
{/snippet}

<span
  {@attach attach ?? noop}
  bind:this={strip}
  class="strip"
  class:large
  class:paged
  style:--page={paged ? page : undefined}
  role={summary ? 'group' : undefined}
  aria-label={summary}
>
  {#if paged}{@render chevron(-1, start === 0, back)}{/if}
  {#each shown as beat, j (beat)}
    {@const index = start + j}
    {@const here = index === at}
    <!-- One button whether on stage or not: a beat chosen by keyboard keeps the focus. -->
    <button
      type="button"
      data-beat={index}
      {@attach title(beat, index)
        ? tooltip({ kind: 'point', text: title(beat, index) })
        : undefined}
      aria-label={label(beat, index)}
      aria-current={here ? 'step' : undefined}
      onclick={() => show(beat)}
      class="dot"
      class:here
      class:on
      class:pointed={index === pointed}><span aria-hidden="true">{index + 1}</span></button
    >
  {/each}
  {#if paged}{@render chevron(1, start + page >= beats.length, ahead)}{/if}
</span>

<style>
  .strip {
    /* The paper under the ink: white, or the dark ground where .on-ink turns the ink white. */
    --paper: #fff;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    /* A dot's size and the gap after it, which a paged strip's width counts. */
    --dot: 5px;
    --between: 3px;
    gap: var(--between);
  }
  :global(.on-ink) .strip {
    --paper: var(--ground);
  }
  .large {
    --dot: 6px;
    --between: var(--s1);
  }
  /* Paged: a chevron at each end, the dots centred between them, at least --gap from either. */
  .paged {
    --chevron: 20px;
    --gap: 8px;
    box-sizing: border-box;
    /* As wide as a full page, so its chevrons stay under the pointer as pages turn. */
    width: calc(
      2 * var(--chevron) + 2 * max(var(--gap), var(--between)) + var(--page) * var(--dot) +
        (var(--page) - 1) * var(--between)
    );
  }
  /* A finger's: a fair target, further from the dot beside it. */
  @media (pointer: coarse) {
    .paged {
      --chevron: 32px;
      --gap: 12px;
    }
  }
  /* A button of its own beside the dots (they are the round ones): square, a ground under it when
     pointed at, as the bar's buttons have. Its target spans the row's height. */
  .chevron {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: var(--chevron);
    height: var(--chevron);
    border-radius: 0;
    background: none;
    color: var(--ink-3);
    transition:
      background-color 0.1s var(--ease),
      color 0.1s var(--ease);
  }
  .chevron[data-turn='-1'] {
    margin-right: auto;
  }
  .chevron[data-turn='1'] {
    margin-left: auto;
  }
  .chevron::before {
    content: '';
    position: absolute;
    inset: calc(-1 * var(--s2)) -2px;
  }
  .chevron svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  @media (hover: hover) {
    .chevron:not(.off):hover {
      background: color-mix(in srgb, var(--ink) 14%, transparent);
      color: var(--ink);
    }
  }
  .chevron:not(.off):active {
    background: color-mix(in srgb, var(--ink) 22%, transparent);
    color: var(--ink);
  }
  .chevron:focus-visible {
    outline: var(--focus);
  }
  .chevron.off {
    opacity: 0;
    cursor: default;
  }
  button {
    margin: 0;
    padding: 0;
    border: 0;
    cursor: pointer;
    appearance: none;
  }
  /* A dot; its target spans half the gap each side, and above and below it. */
  .dot {
    position: relative;
    flex: none;
    width: var(--dot);
    height: var(--dot);
    border-radius: 50%;
    --corner: round;
    background: color-mix(in srgb, var(--ink) 15%, transparent);
  }
  .dot.on {
    background: color-mix(in srgb, var(--ink) 35%, transparent);
  }
  .large .dot {
    width: var(--dot);
    height: var(--dot);
  }
  .large .dot.on {
    background: color-mix(in srgb, var(--ink) 30%, transparent);
  }
  /* The beat on stage: the dot in ink, a little larger, in its place: a ring of its ink grows it
     without moving its neighbours, the large strip's as the small one's. */
  .dot.here,
  .large .dot.here {
    background: var(--ink);
    box-shadow: 0 0 0 1px var(--ink);
  }
  /* Large, under the stage, a finger's: further apart, each target the row's height. */
  @media (pointer: coarse) {
    .large {
      --between: 20px;
    }
    .large .dot::before {
      inset: -18px -10px;
    }
  }
  .dot::before {
    content: '';
    position: absolute;
    inset: calc(-1 * var(--s2)) -1.5px;
  }
  /* Its number, over it when pointed at, ringed in the paper: it covers its neighbours a moment. */
  .dot span {
    position: absolute;
    z-index: 10;
    top: 50%;
    left: 50%;
    box-sizing: border-box;
    height: 17px;
    min-width: 17px;
    padding: 0 var(--s1);
    border-radius: 999px;
    --corner: round;
    background: var(--ink);
    box-shadow: 0 0 0 2px var(--paper);
    color: var(--paper);
    font: 500 9.5px / 17px var(--sans);
    font-variant-numeric: tabular-nums;
    text-align: center;
    pointer-events: none;
    opacity: 0;
    translate: -50% -50%;
    scale: 0.4;
    transition:
      scale 0.1s ease-out,
      opacity 0.1s ease-out;
  }
  .dot:focus-visible span,
  .dot.pointed span {
    opacity: 1;
    scale: 1;
  }
  @media (hover: hover) {
    .dot:hover span {
      opacity: 1;
      scale: 1;
    }
  }
</style>
