/** Node side, for the app's server: where the built runtime is, and the viewer page that loads a deck. */
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { SKELETON } from './skeleton.ts';
import type { ViewerConfig } from './viewer/config.ts';

export interface Runtime {
  id: string;
  dir: string;
  /** Specifier → path inside dir. */
  imports: Record<string, string>;
  styles: string[];
  /** Per-view transitive runtime JS files to modulepreload in <head>. */
  preloads?: Record<string, string[]>;
}

// Resolved through the package, so it still works when a bundler has moved this code.
const root = dirname(createRequire(import.meta.url).resolve('@tobos/present/package.json'));

export function loadRuntime(): Runtime {
  const file = join(root, 'dist/runtime/runtime.json');
  let info: Omit<Runtime, 'dir'>;
  try {
    info = JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new Error('The viewer runtime is not built. Run `pnpm --filter @tobos/present build`.', {
      cause,
    });
  }
  return { ...info, dir: join(root, 'dist/runtime', info.id) };
}

let current: { at: number; runtime: Runtime } | undefined;
/** The runtime as last built, read again when a build replaces runtime.json under a running server. */
export function currentRuntime(): Runtime {
  let at = 0;
  try {
    at = statSync(join(root, 'dist/runtime/runtime.json')).mtimeMs;
  } catch {
    // not built: loadRuntime says so
  }
  if (current?.at !== at) current = { at, runtime: loadRuntime() };
  return current.runtime;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// JSON inside <script>: keep `</script>` and HTML comments from ending it.
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

export interface ViewerPage {
  title: string;
  /** The full import map: runtime, deck and dependencies, with URLs relative to the page. */
  imports: Record<string, string>;
  styles: string[];
  config: ViewerConfig;
  /** Module scripts to preload in <head> (runtime chunks + initial scene modules). */
  preloads?: string[];
  /** Font URLs to preload in <head> (woff2). */
  fontPreloads?: string[];
  /** The tab's icon, a URL. */
  icon?: string;
  /** A page meant to be found, as the tour on tobos.ai is: every other page stays unlisted. */
  listed?: { description: string; url: string; image: string };
}

const listing = ({ description, url, image }: NonNullable<ViewerPage['listed']>) =>
  [
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Tobos">',
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
  ].join('\n') + '\n';

/**
 * What a browser without import maps shows (Safari before 16.4, Firefox before 108), where the
 * page would stay black. A classic script, so it runs where they don't.
 */
const TOO_OLD =
  '<p style="position:fixed;top:0;right:0;bottom:0;left:0;margin:0;padding:24px;display:flex;' +
  'align-items:center;justify-content:center;background:#000;color:#fff;text-align:center;' +
  'font:16px/1.5 system-ui,sans-serif">This browser is too old to show the deck. Update it, or ' +
  'open the link in another browser.</p>';

/** The viewer's page, with a slide's ghost from its first paint until the engine draws the deck. */
export function viewerHtml(page: ViewerPage): string {
  const importMap = { imports: page.imports };
  const modulePreloads =
    page.preloads ??
    Object.values(page.imports).filter((url) => /\/(core|viewer|present)\.js$/.test(url));
  const fontPreloads = page.fontPreloads ?? [];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${page.listed ? listing(page.listed) : '<meta name="robots" content="noindex">\n'}<title>${escapeHtml(page.title)}</title>
${page.icon ? `<link rel="icon" href="${escapeHtml(page.icon)}">\n` : ''}<meta property="og:title" content="${escapeHtml(page.title)}">
<script type="importmap">${scriptJson(importMap)}</script>
${page.styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join('\n')}
${fontPreloads.map((href) => `<link rel="preload" href="${escapeHtml(href)}" as="font" type="font/woff2" crossorigin>`).join('\n')}
${modulePreloads.map((url) => `<link rel="modulepreload" href="${escapeHtml(url)}">`).join('\n')}
</head>
<body>
<div id="tobos">${SKELETON}</div>
<script>
if (!(HTMLScriptElement.supports && HTMLScriptElement.supports('importmap')))
  document.getElementById('tobos').innerHTML = ${scriptJson(TOO_OLD)};
</script>
<script type="module">
import { start } from '@tobos/present/viewer';
start(${scriptJson(page.config)});
</script>
</body>
</html>
`;
}
