/** @tobos/present: what a scene imports from the engine. */
import type { gsap } from 'gsap';
import { getContext, type Component } from 'svelte';
import JoinCodeComponent from './JoinCode.svelte';
import { joinInfo, mediaUrl, type JoinInfo } from './registry.ts';

export { playAudio, playVideo, type PlayAudioOptions, type PlayVideoOptions } from './playback.ts';
export { useResponses, type Responses } from './responses.svelte.ts';
export type { Activity, ChoiceActivity, TextActivity, TextField } from '@tobos/deck/types';

/** Finds elements inside the current scene only. */
export type Query = (selector: string) => Element[];

/** One click's worth of a scene: an ID, and the animation into it. */
export interface Beat {
  id: string;
  /** Add the animation into this beat to the scene's timeline. */
  enter?: (tl: gsap.core.Timeline, q: Query) => unknown;
  /**
   * Add one round of an animation that repeats from this beat up to `until`. Each arrival in that
   * range plays it from its start, which is also what a still view, a render and a PDF show. End
   * it as it starts, so a round follows the last without a jump.
   */
  loop?: (tl: gsap.core.Timeline, q: Query) => unknown;
  /** With `loop`: the later beat of this scene it stops at. Default: it repeats to the scene's end. */
  until?: string;
}

/** The props the engine passes to every scene. */
export interface SceneProps {
  beat: string;
  /** The current beat's index in the scene, from 0. */
  index: number;
}

/** Where a scene sits in the deck, for layouts that show it (a wayfinder, an agenda). */
export interface DeckContext {
  title: string;
  chapters: { id: string; title: string; scenes: { id: string; title: string }[] }[];
  chapter: { id: string; title: string };
  scene: { id: string; title: string };
}

export const DECK_CONTEXT = 'tobos:deck';

/** The deck, its chapters and the current scene. Call during component setup. */
export function useDeck(): DeckContext {
  return getContext<DeckContext>(DECK_CONTEXT);
}

/**
 * The URL of a file in media/, as revisions of format 1 call it: they still run as pushed.
 *
 * @deprecated `import cow from '$media/cow.jpg'`
 * @internal
 */
export function media(name: string): string {
  return mediaUrl(name);
}

export type { JoinInfo } from './registry.ts';

/** The deck's join code, for a scene to show its own way. Undefined while the deck has no activity. */
export function useJoin(): JoinInfo | undefined {
  return joinInfo();
}

export interface JoinCodeProps {
  /** The QR code's width and height, in stage pixels. */
  size?: number;
}

/** The deck's join code: a QR code, and under it the link it holds. The link takes the scene's font. */
export const JoinCode = JoinCodeComponent as unknown as Component<JoinCodeProps>;
