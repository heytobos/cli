import { mount } from 'svelte';
import { setJoin, setMedia, setShared } from '../registry.ts';
import { followResponses, setActivities } from '../responses.svelte.ts';
import { viewOf, type ViewerConfig } from './config.ts';
import { showDeck } from './deck-view.ts';

export type { ViewerConfig, View } from './config.ts';

/** Start the viewer page: one of the deck views, the presenter, print, or a sheet of its media. */
export function start(config: ViewerConfig) {
  setMedia(
    config.manifest.media,
    config.bundle
      ? { ...config.manifest.imports, __bundle__: config.bundle }
      : config.manifest.imports,
  );
  setActivities(config.manifest);
  setJoin(config.join);
  setShared(Boolean(config.shared));
  const root = document.getElementById('tobos')!;
  const view = viewOf(new URLSearchParams(location.search).get('view'), Boolean(config.shared));
  // Print and render are documents, so they show zeros.
  if (config.answers && config.events && view !== 'print' && view !== 'render' && view !== 'sheet')
    followResponses(config.events);
  document.documentElement.dataset.view = view;
  // A file that was deleted (30 days after no deck used it) leaves an empty frame, not the
  // browser's broken picture. A sheet says so in words.
  if (view !== 'sheet') {
    document.addEventListener('error', hideMissingMedia, true);
    document.addEventListener('load', showLoadedMedia, true);
  }
  if (view === 'print' || view === 'render' || view === 'sheet')
    root.querySelector('.tobos-skeleton')?.remove();
  document.title = config.manifest.title;
  if (view === 'presenter') {
    void import('./Presenter.svelte')
      .then(({ default: Presenter }) => {
        mount(Presenter, { target: root, props: { config } });
      })
      .catch((error: unknown) => {
        console.error('[tobos] the presenter view failed to load', error);
        root.querySelector('.tobos-skeleton')?.remove();
        root.textContent = 'The presenter view didn’t load. Reload the page to try again.';
      });
  } else if (view === 'print') {
    // Whether every page was drawn in time (settled): the renderer waits for it.
    const ready = import('./print.ts').then(({ showPrint }) => showPrint(root, config));
    (window as unknown as { __tobos: unknown }).__tobos = { ready };
  } else if (view === 'sheet') {
    const ready = import('./sheet.ts').then(({ showSheet }) => showSheet(root, config));
    (window as unknown as { __tobos: unknown }).__tobos = { ready };
  } else {
    showDeck(root, config, view);
  }
}

const MEDIA = /\/media\/[0-9a-f]{64}$/;

function hideMissingMedia({ target }: Event) {
  if (!(target instanceof HTMLImageElement) || !target.src) return;
  if (!MEDIA.test(new URL(target.src, location.href).pathname)) return;
  target.style.visibility = 'hidden';
  target.dataset.tobosMissing = '';
}

/** One hidden that loads another file since, a scene's code having changed it, shows again. */
function showLoadedMedia({ target }: Event) {
  if (!(target instanceof HTMLImageElement) || !('tobosMissing' in target.dataset)) return;
  target.style.visibility = '';
  delete target.dataset.tobosMissing;
}
