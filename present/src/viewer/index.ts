import { mount } from 'svelte';
import { setJoin, setMedia, setShared } from '../registry.ts';
import { followResponses, setActivities } from '../responses.svelte.ts';
import { viewFromUrl, type ViewerConfig } from './config.ts';
import { showDeck } from './deck-view.ts';
import Presenter from './Presenter.svelte';
import { showPrint } from './print.ts';
import { showSheet } from './sheet.ts';

export type { ViewerConfig, View } from './config.ts';

/** Start the viewer page: one of the deck views, the presenter, print, or a sheet of its media. */
export function start(config: ViewerConfig) {
  setMedia(config.manifest.media, config.manifest.imports);
  setActivities(config.manifest);
  setJoin(config.join);
  setShared(Boolean(config.shared));
  const root = document.getElementById('tobos')!;
  const view = viewFromUrl(Boolean(config.shared));
  // The presenting windows see what the room answers, the deck page's preview among them. Print and
  // render are documents, so they show zeros.
  if (config.answers && config.events && view !== 'print' && view !== 'render' && view !== 'sheet')
    followResponses(config.events);
  document.documentElement.dataset.view = view;
  // A file of an older version that was deleted (30 days after no deck used it) leaves an empty
  // frame where it was, not the browser's broken picture. A sheet says so in words.
  if (view !== 'sheet') {
    document.addEventListener('error', hideMissingMedia, true);
    document.addEventListener('load', showLoadedMedia, true);
  }
  // Print, render and a sheet are documents: their pictures are taken once drawn, with no ghost.
  if (view === 'print' || view === 'render' || view === 'sheet')
    root.querySelector('.tobos-skeleton')?.remove();
  document.title = config.manifest.title;
  if (view === 'presenter') {
    mount(Presenter, { target: root, props: { config } });
  } else if (view === 'print') {
    // Whether every page was drawn in time (settled): the renderer waits for it.
    const ready = showPrint(root, config);
    (window as unknown as { __tobos: unknown }).__tobos = { ready };
  } else if (view === 'sheet') {
    (window as unknown as { __tobos: unknown }).__tobos = { ready: showSheet(root, config) };
  } else {
    showDeck(root, config, view);
  }
}

/** A deck's media, by its hash (registry.ts, mediaUrl). */
const MEDIA = /\/media\/[0-9a-f]{64}$/;

/** A picture of the deck's media that didn't load, hidden, its place on the slide kept. */
function hideMissingMedia({ target }: Event) {
  if (!(target instanceof HTMLImageElement) || !target.src) return;
  if (!MEDIA.test(new URL(target.src, location.href).pathname)) return;
  target.style.visibility = 'hidden';
  target.dataset.tobosMissing = '';
}

/** One hidden so that loads another file since, a scene's code having changed it, shown again. */
function showLoadedMedia({ target }: Event) {
  if (!(target instanceof HTMLImageElement) || !('tobosMissing' in target.dataset)) return;
  target.style.visibility = '';
  delete target.dataset.tobosMissing;
}
