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

const entries: { in: string; out: string; specifiers: string[] }[] = [
  ...SVELTE.map((s) => ({ in: s, out: s, specifiers: [s] })),
  {
    in: 'gsap',
    out: 'gsap/index',
    specifiers: ['gsap', 'gsap/index.js', 'gsap/all', 'gsap/all.js'],
  },
  ...GSAP_PLUGINS.map((p) => ({
    in: `gsap/${p}`,
    out: `gsap/${p}`,
    specifiers: [`gsap/${p}`, `gsap/${p}.js`],
  })),
  {
    in: join(root, 'src/types-only.ts'),
    out: 'types-only',
    specifiers: [...TYPES_ONLY].map((subpath) => `svelte/${subpath.slice(2)}`),
  },
  { in: join(root, 'src/index.ts'), out: 'present', specifiers: ['@tobos/present'] },
  {
    in: join(root, 'src/media-lookup.ts'),
    out: 'media',
    specifiers: ['@tobos/present/media'],
  },
  { in: join(root, 'src/viewer/index.ts'), out: 'viewer', specifiers: ['@tobos/present/viewer'] },
];

const sveltePlugin: esbuild.Plugin = {
  name: 'svelte',
  setup(build) {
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
  },
};

rmSync(tmp, { recursive: true, force: true });
await esbuild.build({
  entryPoints: entries.map((e) => ({ in: e.in, out: e.out })),
  outdir: tmp,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2023',
  minify: true,
  conditions: ['svelte', 'browser', 'production'],
  chunkNames: 'chunks/[hash]',
  absWorkingDir: root,
  plugins: [sveltePlugin],
  logLevel: 'warning',
  legalComments: 'none',
});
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
cpSync(join(root, 'src/skeleton.css'), join(tmp, 'skeleton.css'));
cpSync(join(root, 'src/viewer/viewer.css'), join(tmp, 'viewer.css'));
// The system's tokens and classes: inside the phone page's file, and scoped for the chrome alone.
writeFileSync(join(tmp, 'phone.css'), await bundledCss('src/phone/phone.css', true));
writeFileSync(join(tmp, 'system.css'), chromeStylesheet(await bundledCss('src/viewer/chrome.css')));
// The presenter's and the phone page's faces, with their licences; Hanken's accented letters
// beyond Latin-1 too, for a poll's words on a phone.
const fonts = dirname(fileURLToPath(import.meta.resolve('@tobos/site/fonts.css')));
mkdirSync(join(tmp, 'fonts'));
for (const file of readdirSync(fonts).filter((f) =>
  /-latin\.woff2$|^hanken-grotesk-latin-ext\.woff2$|\.txt$/.test(f),
))
  cpSync(join(fonts, file), join(tmp, 'fonts', file));

const hash = createHash('sha256');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
  );
for (const file of walk(tmp).sort()) hash.update(relative(tmp, file)).update(readFileSync(file));
const id = hash.digest('hex').slice(0, 16);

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
  JSON.stringify({ id, imports, styles: ['skeleton.css', 'system.css', 'viewer.css'] }, null, 2) +
    '\n',
);
renameSync(join(out, 'runtime.json.next'), join(out, 'runtime.json'));
if (before !== id)
  for (const old of readdirSync(out, { withFileTypes: true }))
    if (old.isDirectory() && old.name !== id && old.name !== before)
      rmSync(join(out, old.name), { recursive: true, force: true });
console.log(`runtime ${id}: ${walk(join(out, id)).length} files`);
