import type { SharedManifest } from '@tobos/deck';
import { setMedia } from '../registry.ts';
import { setActivities } from '../responses.svelte.ts';
import type { ViewerConfig } from './config.ts';
import type { Player } from './player.svelte.ts';
import { listen } from './events.ts';

/**
 * Follow pushes: the server sends an event per new revision, and per change to the deck's outline,
 * with its version. The scene on screen stays as it is unless what it shows changed, which swaps
 * it in at the same beat; an outline changed reorders, hides and renames around it; what only a
 * fresh page can take reloads the page (which keeps the position in its hash; Player.update says
 * which). Once the stream is open, and back from a lost connection, as after a release restarts
 * the server, the latest manifest says whether a push was missed meanwhile: one between the page
 * being made and its stream opening is published to no one.
 */
export function follow(
  config: ViewerConfig,
  players: () => Player[],
  onUpdate?: (rev: string) => void,
) {
  if (!config.events || !config.manifestUrl) return () => {};
  const manifestUrl = config.manifestUrl;
  let rev = config.rev;
  let outline = config.outline;
  /** Whether what the server has is what this window shows: the same version and outline. */
  const current = (next: { rev?: string; outline?: number }) =>
    next.rev === rev && (next.outline === undefined || next.outline === outline);
  let busy: Promise<void> = Promise.resolve();
  const catchUp = () => {
    busy = busy.then(async () => {
      const response = await fetch(manifestUrl, { cache: 'no-store' });
      if (!response.ok) return;
      const next = (await response.json()) as SharedManifest & { rev?: string; outline?: number };
      if (!next.rev || current(next)) return;
      rev = next.rev;
      outline = next.outline;
      setMedia(next.media, next.imports);
      setActivities(next);
      for (const player of players()) {
        const result = await player.update(next, new URL(manifestUrl, document.baseURI).href);
        if (result === 'reload') {
          // At the same link, which opens as often as it likes.
          location.reload();
          return;
        }
      }
      onUpdate?.(rev);
    });
    // A failed update (a network blip, a server restart) must not reject the chain, or every
    // later push would be skipped.
    busy = busy.catch((error) => console.warn('[tobos] live update failed', error));
  };
  const stop = listen(
    config.events,
    'push',
    (data) => {
      if (!current(JSON.parse(data) as { rev: string; outline?: number })) catchUp();
    },
    catchUp,
    true,
  );
  return stop;
}
