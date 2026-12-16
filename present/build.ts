/**
 * Build the runtime every viewer page loads, as ES modules with shared chunks, so scenes and the
 * engine share one Svelte. It goes to dist/runtime/<id>/, <id> a hash of the output.
 */
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';
import { compile, compileModule } from 'svelte/compiler';
import { bundledCss } from './build-css.ts';
import { chromeStylesheet } from './src/viewer/chrome-style.ts';

const root = dirname(fileURLToPath(import.meta.url));
const tmp = join(root, 'dist/runtime-tmp');

// Every subpath Svelte exports for the browser: a new one comes in by itself.
const NOT_FOR_BROWSERS = new Set([
  './package.json',
  './compiler',
  './server',
  './internal',
  './internal/server',
]);
const TYPES_ONLY = new Set(['./elements', './action']);
const SVELTE = Object.keys(
  (
    JSON.parse(readFileSync(join(root, 'node_modules/svelte/package.json'), 'utf8')) as {
      exports: Record<string, unknown>;
    }
  ).exports,
)
  .filter((subpath) => !NOT_FOR_BROWSERS.has(subpath) && !TYPES_ONLY.has(subpath))
  .map((subpath) => (subpath === '.' ? 'svelte' : `svelte/${subpath.slice(2)}`));
const GSAP_PLUGINS = readdirSync(join(root, 'node_modules/gsap'))
  .filter((f) => /^[A-Z].*\.js$/.test(f))
  .map((f) => f.slice(0, -3));

const CORE_IN_BUNDLE = new Set(['svelte/internal/client', 'svelte']);
const FLAG_SVELTE = new Set([
  'svelte/internal/flags/legacy',
  'svelte/internal/flags/async',
  'svelte/internal/flags/tracing',
  'svelte/internal/disclose-version',
]);
const EXTRA_SVELTE = SVELTE.filter((s) => !CORE_IN_BUNDLE.has(s) && !FLAG_SVELTE.has(s));
const CORE_GSAP = new Set(['CSSPlugin']);
const EXTRA_GSAP = GSAP_PLUGINS.filter((p) => !CORE_GSAP.has(p));

// Every entry exported through the runtime's import map. Core specifiers all map directly to
// `core.js` (one file instead of 15-20 tiny split chunks) since their exports do not collide.
const entries: { out: string; specifiers: string[] }[] = [
  ...SVELTE.map((s) => ({
    out: CORE_IN_BUNDLE.has(s) ? 'core' : s,
    specifiers: [s],
  })),
  {
    out: 'core',
    specifiers: ['gsap', 'gsap/index.js', 'gsap/all', 'gsap/all.js'],
  },
  ...GSAP_PLUGINS.map((p) => ({
    out: `gsap/${p}`,
    specifiers: [`gsap/${p}`, `gsap/${p}.js`],
  })),
  {
    out: 'types-only',
    specifiers: [...TYPES_ONLY].map((subpath) => `svelte/${subpath.slice(2)}`),
  },
  { out: 'core', specifiers: ['@tobos/present'] },
  { out: 'core', specifiers: ['@tobos/present/media'] },
  { out: 'core', specifiers: ['@tobos/present/viewer'] },
];

const probeExports = async (spec: string) => {
  const probe = await esbuild.build({
    stdin: { contents: `export * from ${JSON.stringify(spec)};`, resolveDir: root },
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    conditions: ['svelte', 'browser', 'production'],
    logLevel: 'silent',
  });
  return Object.values(probe.metafile!.outputs)[0]?.exports ?? [];
};

const reexportShim = (from: string, alias: string, names: string[], hasDefault = false) => {
  const named = names.filter((n) => n !== 'default');
  const parts = [`import{${alias} as m}from${JSON.stringify(from)};`];
  if (named.length) parts.push(`export const{${named.join(',')}}=m;`);
  if (hasDefault || names.includes('default')) parts.push(`export default m.default;`);
  return parts.join('');
};

const [clientExports, svelteExports, cssPluginExports, tooltipExports, ...extraExportLists] =
  await Promise.all([
    probeExports('svelte/internal/client'),
    probeExports('svelte'),
    probeExports('gsap/CSSPlugin'),
    probeExports('@tobos/site/tooltip'),
    ...EXTRA_SVELTE.map((spec) => probeExports(spec)),
  ]);
const clientSet = new Set(clientExports);
const svelteOnly = svelteExports.filter((n) => n !== 'default' && !clientSet.has(n));
const extraExports = EXTRA_SVELTE.map((spec, i) => ({ spec, exports: extraExportLists[i] ?? [] }));

// Internal modules shared between core.js and lazy views (presenter, share-bar, captions, print, sheet).
const SHARED_INTERNAL = [
  'src/index.ts',
  'src/letterbox.ts',
  'src/position.ts',
  'src/playback.ts',
  'src/timeline.ts',
  'src/responses.svelte.ts',
  'src/registry.ts',
  'src/viewer/config.ts',
  'src/viewer/keys.ts',
  'src/viewer/live.ts',
  'src/viewer/events.ts',
  'src/viewer/player.svelte.ts',
  'src/viewer/screens.ts',
  'src/viewer/shown.ts',
  'src/viewer/ready.ts',
  'src/viewer/taps.ts',
  'src/viewer/windows.ts',
];
const LAZY_VIEWS: { src: string; out: string }[] = [
  { src: 'src/viewer/Presenter.svelte', out: 'presenter' },
  { src: 'src/viewer/share-bar.ts', out: 'share-bar' },
  { src: 'src/viewer/captions.ts', out: 'captions' },
  { src: 'src/viewer/print.ts', out: 'print' },
  { src: 'src/viewer/sheet.ts', out: 'sheet' },
];

const svelteDir = dirname(fileURLToPath(import.meta.resolve('svelte/package.json')));
const svelteFlagsPath = join(svelteDir, 'src/internal/flags/index.js');
const svelteVersionPath = join(svelteDir, 'src/version.js');

const coreSource = [
  `export * from 'svelte/internal/client';`,
  svelteOnly.length ? `export { ${svelteOnly.join(', ')} } from 'svelte';` : '',
  `export * from './src/index.ts';`,
  `export * from './src/media-lookup.ts';`,
  `export * from './src/viewer/index.ts';`,
  `export * from 'gsap';`,
  `export { default } from 'gsap';`,
  `export * as __gcss from 'gsap/CSSPlugin';`,
  `export * as __tooltip from '@tobos/site/tooltip';`,
  `export * as __sf from ${JSON.stringify(svelteFlagsPath)};`,
  `export { PUBLIC_VERSION as __sv } from ${JSON.stringify(svelteVersionPath)};`,
  ...EXTRA_SVELTE.map((spec, i) => `export * as __sx_${i} from ${JSON.stringify(spec)};`),
  ...SHARED_INTERNAL.map((rel, i) => `export * as __vi_${i} from ${JSON.stringify('./' + rel)};`),
].join('\n');

const lazyByAbs = new Map(LAZY_VIEWS.map((v) => [join(root, v.src), `./${v.out}.js`]));
const sharedByAbs = new Map(SHARED_INTERNAL.map((rel, i) => [join(root, rel), i]));
const extraIdxBySpec = new Map(EXTRA_SVELTE.map((spec, i) => [spec, i]));

const svelteLoaders = (build: esbuild.PluginBuild) => {
  build.onLoad({ filter: /\.svelte$/ }, (args) => {
    const source = readFileSync(args.path, 'utf8');
    const result = compile(source, {
      filename: args.path,
      css: 'injected',
      generate: 'client',
      discloseVersion: false,
    });
    return { contents: result.js.code, loader: 'js', resolveDir: dirname(args.path) };
  });
  build.onLoad({ filter: /\.svelte\.ts$/ }, async (args) => {
    const ts = readFileSync(args.path, 'utf8');
    const js = (await esbuild.transform(ts, { loader: 'ts' })).code;
    const result = compileModule(js, { filename: args.path, generate: 'client' });
    return { contents: result.js.code, loader: 'js', resolveDir: dirname(args.path) };
  });
};

const corePlugin: esbuild.Plugin = {
  name: 'core',
  setup(build) {
    build.onResolve({ filter: /^virtual:core$/ }, (args) => ({
      path: args.path,
      namespace: 'virtual-rt',
    }));
    build.onLoad({ filter: /.*/, namespace: 'virtual-rt' }, () => ({
      contents: coreSource,
      loader: 'js',
      resolveDir: root,
    }));
    // Keep lazy view modules external to core.js so deck views do not download Presenter/share-bar/print.
    build.onResolve({ filter: /^\.\// }, (args) => {
      if (args.kind !== 'dynamic-import') return undefined;
      const target = lazyByAbs.get(join(args.resolveDir, args.path));
      return target ? { path: target, external: true } : undefined;
    });
    svelteLoaders(build);
  },
};

rmSync(tmp, { recursive: true, force: true });
// Pass 1: single self-contained deck core (`core.js`) with zero split chunks.
await esbuild.build({
  entryPoints: [{ in: 'virtual:core', out: 'core' }],
  outdir: tmp,
  bundle: true,
  splitting: false,
  format: 'esm',
  platform: 'browser',
  target: 'es2023',
  minify: true,
  conditions: ['svelte', 'browser', 'production'],
  absWorkingDir: root,
  plugins: [corePlugin],
  logLevel: 'warning',
  legalComments: 'none',
});

// Probe exports of each shared internal module so lazy views bind directly to core.js singletons.
const sharedExports = await Promise.all(
  SHARED_INTERNAL.map(async (rel) => {
    const probe = await esbuild.build({
      stdin: { contents: `export * from ${JSON.stringify('./' + rel)};`, resolveDir: root },
      bundle: true,
      write: false,
      metafile: true,
      format: 'esm',
      platform: 'browser',
      conditions: ['svelte', 'browser', 'production'],
      plugins: [
        {
          name: 'probe',
          setup(b) {
            b.onResolve({ filter: /^[^./]/ }, (a) => ({ path: a.path, external: true }));
            svelteLoaders(b);
          },
        },
      ],
      logLevel: 'silent',
    });
    return Object.values(probe.metafile!.outputs)[0]?.exports ?? [];
  }),
);

// Pass 2: each lazy view as a single standalone file backed by core.js (zero chunk fragmentation).
const lazyPlugin: esbuild.Plugin = {
  name: 'lazy-view',
  setup(build) {
    build.onResolve({ filter: /^(?:svelte|svelte\/internal\/client|gsap)$/ }, () => ({
      path: './core.js',
      external: true,
    }));
    build.onResolve({ filter: /^svelte\/internal\/flags\// }, (args) => ({
      path: `./${args.path}.js`,
      external: true,
    }));
    build.onResolve({ filter: /^@tobos\/site\/tooltip$/ }, () => ({
      path: 'tooltip',
      namespace: 'core-tooltip',
    }));
    build.onResolve({ filter: /^svelte\// }, (args) => {
      const idx = extraIdxBySpec.get(args.path);
      return idx !== undefined ? { path: String(idx), namespace: 'core-extra' } : undefined;
    });
    build.onResolve({ filter: /^\.\.?\// }, (args) => {
      if (args.namespace !== 'file' && args.namespace !== '') return undefined;
      const abs = join(args.resolveDir, args.path);
      const idx = sharedByAbs.get(abs);
      return idx !== undefined ? { path: String(idx), namespace: 'core-shared' } : undefined;
    });
    build.onLoad({ filter: /.*/, namespace: 'core-tooltip' }, () => ({
      contents: reexportShim('./core.js', '__tooltip', tooltipExports),
      loader: 'js',
    }));
    build.onLoad({ filter: /.*/, namespace: 'core-extra' }, (args) => {
      const i = Number(args.path);
      return {
        contents: reexportShim('./core.js', `__sx_${i}`, extraExports[i]!.exports),
        loader: 'js',
      };
    });
    build.onLoad({ filter: /.*/, namespace: 'core-shared' }, (args) => {
      const i = Number(args.path);
      return {
        contents: reexportShim('./core.js', `__vi_${i}`, sharedExports[i]!),
        loader: 'js',
      };
    });
    svelteLoaders(build);
  },
};

await Promise.all(
  LAZY_VIEWS.map((view) =>
    esbuild.build({
      entryPoints: [{ in: join(root, view.src), out: view.out }],
      outdir: tmp,
      bundle: true,
      splitting: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2023',
      minify: true,
      conditions: ['svelte', 'browser', 'production'],
      absWorkingDir: root,
      plugins: [lazyPlugin],
      external: ['./core.js'],
      logLevel: 'warning',
      legalComments: 'none',
    }),
  ),
);

writeFileSync(join(tmp, 'types-only.js'), 'export{};\n');
// Thin side-effect shims for Svelte's internal flags and version disclosure, backed by core.js.
const flagShims: [string, string][] = [
  [
    'svelte/internal/flags/legacy.js',
    'import{__sf as f}from"../../../core.js";f.enable_legacy_mode_flag();',
  ],
  [
    'svelte/internal/flags/async.js',
    'import{__sf as f}from"../../../core.js";f.enable_async_mode_flag();',
  ],
  [
    'svelte/internal/flags/tracing.js',
    'import{__sf as f}from"../../../core.js";f.enable_tracing_mode_flag();',
  ],
  [
    'svelte/internal/disclose-version.js',
    'import{__sv as v}from"../../core.js";typeof window!="undefined"&&((window.__svelte??={}).v??=new Set).add(v);',
  ],
];
for (const [relPath, code] of flagShims) {
  const outPath = join(tmp, relPath);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, code);
}
// Write thin re-export shims for the extra Svelte subpaths and gsap/CSSPlugin backed by core.js
// so decks keep exact default/named exports and singleton identity without fragmenting core.js.
for (let i = 0; i < extraExports.length; i++) {
  const { spec, exports: names } = extraExports[i]!;
  const outPath = join(tmp, `${spec}.js`);
  mkdirSync(dirname(outPath), { recursive: true });
  const rel = relative(dirname(outPath), join(tmp, 'core.js')).replace(/\\/g, '/');
  const from = rel.startsWith('.') ? rel : `./${rel}`;
  writeFileSync(outPath, reexportShim(from, `__sx_${i}`, names));
}
{
  const outPath = join(tmp, 'gsap/CSSPlugin.js');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, reexportShim('../core.js', '__gcss', cssPluginExports, true));
}
// Optional GSAP plugins do not import gsap-core; building them in a separate pass prevents their
// 20+ entry points from fragmenting the core viewer/Svelte chunks.
if (EXTRA_GSAP.length) {
  await esbuild.build({
    entryPoints: EXTRA_GSAP.map((p) => ({ in: `gsap/${p}`, out: `gsap/${p}` })),
    outdir: tmp,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2023',
    minify: true,
    chunkNames: 'gsap/chunks/[hash]',
    absWorkingDir: root,
    logLevel: 'warning',
    legalComments: 'none',
  });
}
// The phone page's script: one file, since its page loads nothing else.
await esbuild.build({
  entryPoints: [join(root, 'src/phone/phone.ts')],
  outfile: join(tmp, 'phone.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2023',
  minify: true,
  absWorkingDir: root,
  logLevel: 'warning',
  legalComments: 'none',
});
const minifyCss = async (css: string) =>
  (await esbuild.transform(css, { loader: 'css', minify: true })).code;
const skeletonCss = readFileSync(join(root, 'src/skeleton.css'), 'utf8');
const viewerCss = readFileSync(join(root, 'src/viewer/viewer.css'), 'utf8');
// The system's tokens and classes: inside the phone page's file, and scoped for the chrome alone.
const systemCss = chromeStylesheet(await bundledCss('src/viewer/chrome.css'));
writeFileSync(
  join(tmp, 'phone.css'),
  await minifyCss(await bundledCss('src/phone/phone.css', true)),
);
// All viewer views share one merged stylesheet (skeleton + scoped system + viewer rules) so
// .tobos-chrome overlays work in every view and the browser caches it once across deck & presenter.
writeFileSync(
  join(tmp, 'chrome.css'),
  await minifyCss(`${skeletonCss}\n${systemCss}\n${viewerCss}`),
);
// The presenter's and the phone page's faces, with their licences; Hanken's accented letters
// beyond Latin-1 too, for a poll's words on a phone.
const fonts = dirname(fileURLToPath(import.meta.resolve('@tobos/site/fonts.css')));
mkdirSync(join(tmp, 'fonts'));
for (const file of readdirSync(fonts).filter((f) =>
  /-latin\.woff2$|^hanken-grotesk-latin-ext\.woff2$|\.txt$/.test(f),
))
  cpSync(join(fonts, file), join(tmp, 'fonts', file));

// Each view preloads only core.js, the legacy flag shim, and its own single lazy view module.
const LEGACY_FLAG = 'svelte/internal/flags/legacy.js';
const preloads = {
  deck: ['core.js', LEGACY_FLAG],
  shared: ['core.js', LEGACY_FLAG, 'share-bar.js', 'captions.js'],
  presenter: ['core.js', LEGACY_FLAG, 'presenter.js'],
  print: ['core.js', LEGACY_FLAG, 'print.js'],
  sheet: ['core.js', 'sheet.js'],
};

const hash = createHash('sha256');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
  );
const rawFiles = walk(tmp).sort();
for (const file of rawFiles) hash.update(relative(tmp, file)).update(readFileSync(file));
const id = hash.digest('hex').slice(0, 16);

// Precompress JS and CSS runtime files so the server sends brotli/gzip directly with zero CPU cost.
for (const file of rawFiles) {
  if (!/\.(js|css)$/.test(file)) continue;
  const data = readFileSync(file);
  if (data.byteLength < 256) continue;
  writeFileSync(
    `${file}.br`,
    brotliCompressSync(data, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }),
  );
  writeFileSync(`${file}.gz`, gzipSync(data, { level: 9 }));
}

// The new runtime goes in beside the one runtime.json named, and runtime.json is replaced whole,
// so there is always one to load: pages served before keep theirs, which stays until the next build.
const out = join(root, 'dist/runtime');
mkdirSync(out, { recursive: true });
let before: string | undefined;
try {
  before = (JSON.parse(readFileSync(join(out, 'runtime.json'), 'utf8')) as { id?: string }).id;
} catch {
  // none built yet
}
if (existsSync(join(out, id))) rmSync(tmp, { recursive: true, force: true });
else renameSync(tmp, join(out, id));
const imports: Record<string, string> = {};
for (const entry of entries) for (const s of entry.specifiers) imports[s] = `${entry.out}.js`;
writeFileSync(
  join(out, 'runtime.json.next'),
  JSON.stringify({ id, imports, styles: ['chrome.css'], preloads }, null, 2) + '\n',
);
renameSync(join(out, 'runtime.json.next'), join(out, 'runtime.json'));
if (before !== id)
  for (const old of readdirSync(out, { withFileTypes: true }))
    if (old.isDirectory() && old.name !== id && old.name !== before)
      rmSync(join(out, old.name), { recursive: true, force: true });
console.log(`runtime ${id}: ${rawFiles.length} files`);
