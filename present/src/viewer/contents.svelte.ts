/** What a share link's contents draw with Svelte: a row's step dots, and a preview's scene props. */
import BeatStrip from '@tobos/site/BeatStrip.svelte';
import { mount, unmount } from 'svelte';
import type { SceneProps } from '../index.ts';

/** Reactive, so a preview steps its scene as the stage does. */
export function sceneProps(beat: string, index: number): SceneProps {
  const props = $state<SceneProps>({ beat, index });
  return props;
}

export interface Strip {
  set: (state: { on: boolean; current: number; pointed: number }) => void;
  /** Another scene's beats, the strip staying where it is. */
  beats: (beats: string[]) => void;
  /** Back on the page of the step on stage, or the first, from one a chevron turned to. */
  reset: () => void;
  destroy: () => void;
}

/** `show`: a dot clicked, by its step. `turned`: a chevron turned a long scene's page, to that first step. */
export function strip(
  target: HTMLElement,
  beats: string[],
  show: (step: number) => void,
  turned: (step: number) => void,
): Strip {
  let list = beats;
  const props = $state({
    beats,
    on: false,
    current: null as string | null,
    pointed: -1,
    title: (_: string, k: number) => `Step ${k + 1}`,
    label: (_: string, k: number) => `Step ${k + 1}`,
    show: (beat: string) => show(list.indexOf(beat)),
    summary: `${beats.length} steps`,
    onturn: turned,
  });
  const instance = mount(BeatStrip, { target, props });
  return {
    set: ({ on, current, pointed }) => {
      props.on = on;
      props.current = on ? (list[current] ?? null) : null;
      props.pointed = pointed;
    },
    beats: (next) => {
      list = next;
      props.beats = next;
      props.summary = `${next.length} steps`;
    },
    reset: () => instance.reset(),
    destroy: () => void unmount(instance),
  };
}
