import { init as initLexer, parse as lexImports } from 'es-module-lexer';
import { compile as compileSvelte, VERSION as SVELTE_VERSION } from 'svelte/compiler';
import {
  analyzeScript,
  analyzeSvelte,
  exportsBeats,
  type Analysis,
  type Exports,
} from './analyze.ts';
import { ID, parseDeckJson, parseMediaJson } from './deck-json.ts';
import { deviationsOf } from './deviations.ts';
import { sha256 } from './hash.ts';
import { compileMedia, MEDIA } from './media-imports.ts';
import { globMatcher } from './media-pattern.ts';
import { mediaInUse } from './share.ts';
import { stripTypes } from './strip-types.ts';
import {
  and,
  DECK_PREFIX,
  isRelative,
  packageName,
  position,
  readText,
  resolvePath,
} from './tree.ts';
import type { Build, BuildScene, DeckJson, DeckTree, MediaJson, Problem, Uses } from './types.ts';

const SOURCE = /\.(svelte|ts|js|mjs|json)$/;
const RUNTIME_PACKAGES = new Set(['svelte', 'gsap', '@tobos/present']);

interface BuildOptions {
  cache?: BuildCache;
}

export interface BuildResult {
  problems: Problem[];
  /** Present when there are no errors. */
  manifest?: Build;
  /** Compiled modules by path relative to the viewer (`m/<hash>.js`). */
  modules: Map<string, string>;
  deck?: DeckJson;
}

interface CompiledFile {
  code: string;
  /** Specifiers as written, with their offsets in `code` and in the source. */
  imports: {
    specifier: string | undefined;
    start: number;
    end: number;
    dynamic: boolean;
    sourceOffset: number;
  }[];
  analysis: Analysis;
  problems: Problem[];
}

/**
 * Compiled files by their content, kept across builds: the most recently used, up to `maxBytes` of
 * compiled code, and only from builds that passed, so refused pushes neither fill the memory nor
 * push out what the decks that build use.
 */
export class BuildCache {
  readonly #files = new Map<string, { file: CompiledFile; bytes: number }>();
  readonly #maxBytes: number;
  #bytes = 0;

  constructor(maxBytes = 64 * 1024 * 1024) {
    this.#maxBytes = maxBytes;
  }

  get(key: string): CompiledFile | undefined {
    const entry = this.#files.get(key);
    if (!entry) return undefined;
    // Used now: last to go.
    this.#files.delete(key);
    this.#files.set(key, entry);
    return entry.file;
  }

  set(key: string, file: CompiledFile): void {
    // Roughly what it holds: its code, two bytes a character, and the rest.
    const bytes = file.code.length * 2 + 1024;
    if (bytes > this.#maxBytes) return;
    this.#files.set(key, { file, bytes });
    this.#bytes += bytes;
    for (const [oldest, entry] of this.#files) {
      if (this.#bytes <= this.#maxBytes) break;
      this.#files.delete(oldest);
      this.#bytes -= entry.bytes;
    }
  }
}

const isNotAName = (segment: string) => segment === '' || segment === '.' || segment === '..';

/** Static import and re-export specifiers of a JS module, ignoring comments and strings. */
export function staticImports(code: string): string[] {
  try {
    const [found] = lexImports(code);
    return found
      .filter(
        (entry) => (entry.type === 'static' || entry.type === 'reexport-star') && entry.specifier,
      )
      .map((entry) => entry.specifier!);
  } catch {
    return [];
  }
}

/** Package specifiers the files import, by package, for the packages in `dependencies`. */
function packageImports(
  compiled: Map<string, CompiledFile>,
  dependencies: Record<string, string>,
): Record<string, string[]> {
  const found = new Map<string, Set<string>>();
  for (const file of compiled.values())
    for (const { specifier } of file.imports) {
      if (!specifier || specifier.startsWith('.')) continue;
      const name = packageName(specifier);
      if (!(name in dependencies)) continue;
      if (!found.has(name)) found.set(name, new Set());
      found.get(name)!.add(specifier);
    }
  return Object.fromEntries(
    [...found].sort(([a], [b]) => a.localeCompare(b)).map(([key, set]) => [key, [...set].sort()]),
  );
}

function compileFile(path: string, source: string, isScene: boolean): CompiledFile {
  const problems: Problem[] = [];
  let code = '';
  let analysis: Analysis = { media: [], problems: [] };
  if (path.endsWith('.json')) {
    try {
      // Parsed as JSON in the browser too: in an object literal `__proto__` sets the prototype.
      code = `export default JSON.parse(${JSON.stringify(JSON.stringify(JSON.parse(source)))});\n`;
    } catch (error) {
      problems.push({
        file: path,
        rule: 'compile',
        message: `Not valid JSON: ${(error as Error).message}`,
        severity: 'error',
      });
    }
    if (code) analysis.exports = { names: ['default'], from: [], all: [] };
    return { code, imports: [], analysis, problems };
  }
  if (path.endsWith('.svelte')) {
    try {
      const result = compileSvelte(source, {
        filename: path,
        generate: 'client',
        css: 'injected',
        // Svelte names a component's styles by its file alone, and injects them only if no style
        // of that name is in the page yet: a scene swapped in by a push would keep its old rules.
        cssHash: ({ hash, css, filename }) => `svelte-${hash(`${filename}\n${css}`)}`,
        dev: false,
        discloseVersion: false,
      });
      code = result.js.code;
      for (const warning of result.warnings)
        problems.push({
          file: path,
          line: warning.start?.line,
          column: warning.start ? warning.start.column + 1 : undefined,
          rule: `svelte/${warning.code}`,
          message: warning.message.split('\n')[0]!,
          severity: 'warning',
        });
    } catch (error) {
      const e = error as {
        message: string;
        code?: string;
        start?: { line: number; column: number };
      };
      problems.push({
        file: path,
        line: e.start?.line,
        column: e.start ? e.start.column + 1 : undefined,
        rule: `svelte/${e.code ?? 'compile'}`,
        message: e.message.split('\n')[0]!,
        severity: 'error',
      });
      return { code: '', imports: [], analysis, problems };
    }
    analysis = analyzeSvelte(path, source, { scene: isScene });
  } else {
    try {
      code = path.endsWith('.ts') ? stripTypes(source) : source;
    } catch (error) {
      // Node's stripper says what is wrong, not where.
      problems.push({
        file: path,
        rule: 'compile',
        message: `TypeScript can't read this file: ${(error as Error).message.split('\n')[0]}`,
        severity: 'error',
      });
      return { code: '', imports: [], analysis, problems };
    }
    analysis = analyzeScript(path, code);
    // Not JavaScript: said once, where it stops being, and nothing more is read from it.
    if (analysis.problems.some((p) => p.rule === 'compile' && p.severity === 'error'))
      return { code: '', imports: [], analysis, problems: [...problems, ...analysis.problems] };
  }
  problems.push(...analysis.problems);
  code = compileMedia(code);

  const imports: CompiledFile['imports'] = [];
  try {
    const [found] = lexImports(code, path);
    for (const entry of found) {
      const dynamic = entry.type === 'dynamic';
      if (entry.specifier === undefined && !dynamic) continue; // import.meta
      if (entry.type === ('import-meta' as string)) continue;
      const specifier = entry.specifier ?? undefined;
      // Locate the specifier in the source, for messages. Svelte rewrites code, so search by text.
      const sourceOffset = specifier ? Math.max(0, source.indexOf(specifier)) : 0;
      imports.push({ specifier, start: entry.start, end: entry.end, dynamic, sourceOffset });
    }
  } catch (error) {
    problems.push({
      file: path,
      rule: 'compile',
      message: `Could not read imports: ${(error as Error).message}`,
      severity: 'error',
    });
  }
  return { code, imports, analysis, problems };
}

/** The source files in these folders, which a build compiles; JSON only when imported. */
const sourcesIn = (files: Iterable<string>, folders: string[]) =>
  [...files].filter(
    (f) => folders.some((folder) => f.startsWith(folder)) && SOURCE.test(f) && !f.endsWith('.json'),
  );

/** The deck's dependencies its master imports. Compiles the master; never runs it. */
export async function masterDependencies(
  tree: DeckTree,
  cache?: BuildCache,
): Promise<Record<string, string>> {
  return (await importsOf(tree, sourcesIn(tree.files(), ['master/']), cache)).dependencies;
}

/**
 * The deck's files that `paths` import, themselves among them, the media they import (media.json's
 * names, and globs' patterns) and the dependencies of deck.json, through every import they make.
 * Compiles them, but for what `cache` has of the deck's build; never runs them.
 */
export async function importsOf(
  tree: DeckTree,
  paths: string[],
  cache?: BuildCache,
): Promise<{
  files: string[];
  media: { names: string[]; patterns: string[] };
  dependencies: Record<string, string>;
}> {
  const dependencies = parseDeckJson(readText(tree, 'deck.json')).deck?.dependencies ?? {};
  // As the build compiled them, or the cache has nothing of a scene.
  const scenes = new Set(paths.filter((path) => path.startsWith('scenes/')));
  const { compiled } = await compileGraph(tree, paths, { cache, scenes, dependencies });
  const refs = [...compiled.values()].flatMap((file) => file.analysis.media);
  const named = (pattern: boolean) =>
    [...new Set(refs.filter((ref) => !!ref.pattern === pattern).map((ref) => ref.name))].sort();
  return {
    files: [...compiled.keys()].sort(),
    media: { names: named(false), patterns: named(true) },
    dependencies: Object.fromEntries(
      Object.keys(packageImports(compiled, dependencies)).map((name) => [
        name,
        dependencies[name]!,
      ]),
    ),
  };
}

interface GraphOptions {
  cache?: BuildCache;
  scenes: Set<string>;
  dependencies: Record<string, string>;
}

/** Compile files and everything they import, checking each import against the policy. */
async function compileGraph(
  tree: DeckTree,
  start: string[],
  options: GraphOptions,
): Promise<{
  compiled: Map<string, CompiledFile>;
  /** What was compiled now, not taken from the cache: for it, once the build has passed. */
  fresh: Map<string, CompiledFile>;
  problems: Problem[];
}> {
  await initLexer;
  const problems: Problem[] = [];
  const files = new Set(tree.files());
  const compiled = new Map<string, CompiledFile>();
  const fresh = new Map<string, CompiledFile>();
  const queue = [...start];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (compiled.has(path)) continue;
    const source = readText(tree, path);
    if (source === undefined) continue;
    const isScene = options.scenes.has(path);
    const key = sha256(`${SVELTE_VERSION}\0${isScene}\0${path}\0${source}`);
    let file = options.cache?.get(key);
    if (!file) {
      file = compileFile(path, source, isScene);
      fresh.set(key, file);
    }
    compiled.set(path, file);
    problems.push(...file.problems);

    for (const entry of file.imports) {
      const at = { file: path, ...position(source, entry.sourceOffset) };
      const error = (message: string) =>
        problems.push({ ...at, rule: 'imports', message, severity: 'error' });
      const spec = entry.specifier;
      if (spec === undefined) {
        error('import() needs a string literal, so Tobos can check what it loads.');
        continue;
      }
      // What compileMedia left of media/: analyze.ts says what is wrong with it.
      if (spec.startsWith(MEDIA)) continue;
      if (isRelative(spec)) {
        const target = resolvePath(path, spec);
        if (target === undefined) error(`"${spec}" points outside the deck.`);
        else if (target.endsWith('.css'))
          error(
            `"${spec}" can't be imported: a deck's own CSS goes in a <style> block of a .svelte file. Only a package's CSS can be imported.`,
          );
        else if (!SOURCE.test(target) || target.startsWith('media/'))
          error(
            `"${spec}" can't be imported: only .svelte, .ts, .js and .json files can. A file of media/ is imported as \`import cow from '${MEDIA}cow.jpg'\`.`,
          );
        else if (!files.has(target)) error(`"${spec}" doesn't exist (looked for ${target}).`);
        else queue.push(target);
        continue;
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith('/')) {
        error(
          `"${spec}" can't be imported: a deck imports only its own files, the engine and its dependencies.`,
        );
        continue;
      }
      const name = packageName(spec);
      const subpath = spec.slice(name.length);
      if (subpath && (subpath[0] !== '/' || subpath.split('/').slice(1).some(isNotAName))) {
        error(`"${spec}" is not a path inside a package.`);
        continue;
      }
      if (!RUNTIME_PACKAGES.has(name) && !Object.hasOwn(options.dependencies, name))
        error(
          `"${name}" is not a dependency of this deck. Add it to "dependencies" in deck.json with an exact version.`,
        );
    }
  }

  // A name a file imports that its module doesn't export stops the browser loading the scene; so
  // does one two of its `export *` bring from different places.
  interface Own {
    /** By its code, since the browser loads files with the same code once. */
    module: string;
    /** The names the file itself exports, each with the module it passes it on from, if it does. */
    names: Map<string, Exports['from'][number] | undefined>;
    /** The files it exports everything of, and a package it does, whose names aren't known here. */
    stars: string[];
    packaged?: string;
  }
  const own = new Map<string, Own | undefined>();
  const ownOf = (path: string): Own | undefined => {
    if (own.has(path)) return own.get(path);
    const file = compiled.get(path);
    const exports = file?.analysis.exports;
    const made = exports && {
      module: sha256(file.code),
      names: new Map([
        ...exports.names.map((name) => [name, undefined] as const),
        ...exports.from.map((from) => [from[0], from] as const),
      ]),
      stars: exports.all.filter(isRelative).map((spec) => resolvePath(path, spec) ?? ''),
      packaged: exports.all.find((spec) => !isRelative(spec)),
    };
    own.set(path, made);
    return made;
  };
  /**
   * Where a name is declared, as the browser finds it: undefined for nowhere, null for two places
   * at once. Each file is asked for a name once, so a circle of re-exports ends. Asked only about
   * names a file takes: about every name of every file, it would take minutes.
   */
  const originOf = (
    path: string,
    name: string,
    asked = new Map<string, string | null | undefined>(),
  ): string | null | undefined => {
    const key = `${path}\0${name}`;
    if (asked.has(key)) return asked.get(key);
    asked.set(key, undefined);
    const exports = ownOf(path);
    if (!exports) return undefined;
    let origin: string | null | undefined;
    if (exports.names.has(name)) {
      const [, spec, there] = exports.names.get(name) ?? [];
      if (!spec) origin = `${exports.module}#${name}`;
      // A package is one module to the browser, whoever passes its names on.
      else if (!isRelative(spec)) origin = `${spec}#${there}`;
      else {
        const target = resolvePath(path, spec) ?? '';
        origin = there === '*' ? `${ownOf(target)?.module}#*` : originOf(target, there!, asked);
      }
    } else if (name !== 'default') {
      for (const file of exports.stars) {
        const found = originOf(file, name, asked);
        if (found === null || (origin && found && found !== origin)) {
          origin = null;
          break;
        }
        origin ??= found;
      }
      if (origin === undefined && exports.packaged) origin = `${exports.packaged}#${name}`;
    }
    asked.set(key, origin);
    return origin;
  };
  const known = new Map<string, Named | undefined>();
  /** What a file exports, each file its `export *` reach read once; undefined if one is a package's. */
  const exportsOf = (path: string): Named | undefined => {
    if (known.has(path)) return known.get(path);
    known.set(path, undefined);
    const names = new Set<string>();
    const twice = new Set<string>();
    const seen = new Set<string>();
    const next = [path];
    while (next.length > 0) {
      const file = next.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const exports = ownOf(file);
      if (!exports || exports.packaged) return undefined;
      for (const name of exports.names.keys()) {
        if (file !== path && name === 'default') continue;
        if (!names.has(name)) names.add(name);
        else if (!ownOf(path)!.names.has(name)) twice.add(name);
      }
      next.push(...exports.stars.toReversed());
    }
    const named = { names, twice, list: exportedList(names) };
    known.set(path, named);
    return named;
  };
  const circled = new Map<string, boolean>();
  /** Whether the names a file passes on lead into a circle of files. */
  const inCircle = (path: string): boolean => {
    const done = circled.get(path);
    if (done !== undefined) return done;
    circled.set(path, true);
    const { from = [], all = [] } = compiled.get(path)?.analysis.exports ?? {};
    const specs = [...from.flatMap(([, spec, there]) => (there === '*' ? [] : [spec])), ...all];
    const found = specs.some((spec) => isRelative(spec) && inCircle(resolvePath(path, spec) ?? ''));
    circled.set(path, found);
    return found;
  };
  for (const [path, file] of compiled)
    for (const { specifier, names, line, column } of file.analysis.takes ?? []) {
      if (!isRelative(specifier)) continue;
      const target = resolvePath(path, specifier);
      const exported = target === undefined ? undefined : exportsOf(target);
      if (!exported) continue;
      for (const name of names) {
        const ambiguous = exported.twice.has(name) && originOf(target!, name) === null;
        if (exported.names.has(name) && !ambiguous) continue;
        problems.push({
          file: path,
          line,
          column,
          rule: 'imports',
          message: ambiguous
            ? `"${specifier}" exports ${name} from two of its \`export *\` modules, which cancel out: export it by name from the one it means.`
            : notExported(specifier, target!, name, exported.list),
          // In a circle, some decks with one have compiled: warned of, not refused.
          severity: ambiguous && inCircle(target!) ? 'warning' : 'error',
        });
      }
    }
  return { compiled, fresh, problems };
}

/** The names a module exports, those `export *` brings more than once, and all as a list to read. */
interface Named {
  names: Set<string>;
  twice: Set<string>;
  list: string;
}

function exportedList(exported: Set<string>): string {
  const names = [...exported].filter((name) => name !== 'default');
  const shown = names.length > 20 ? [...names.slice(0, 20), `${names.length - 20} more`] : names;
  if (exported.has('default')) shown.push('a default export');
  return shown.length === 0 ? 'nothing' : and(shown);
}

function notExported(spec: string, target: string, name: string, exported: string): string {
  return [
    name === 'default' ? `"${spec}" has no default export.` : `"${spec}" doesn't export ${name}.`,
    `It exports ${exported}.`,
    target.startsWith('master/')
      ? 'master/GUIDE.md says what the master has.'
      : name !== 'default' && target.endsWith('.ts')
        ? 'A type is imported with `import type`.'
        : '',
  ]
    .join(' ')
    .trim();
}

/**
 * Address each module by its content, `m/<hash>.js`, its imports of the deck's other files
 * rewritten to their addresses. So a module's address is new exactly when its code or anything it
 * reaches is: a viewer following a push keeps a scene whose address is the same (player.svelte.ts).
 * A deck with an import cycle can't be addressed so: its imports become import-map specifiers
 * (`@deck/<path>`), and it isn't `linked`.
 */
function emitModules(
  compiled: Map<string, CompiledFile>,
  media: MediaJson,
): { modules: Map<string, string>; imports: Record<string, string>; linked: boolean } {
  const targets = (path: string, file: CompiledFile) =>
    file.imports.flatMap(({ specifier }) =>
      specifier && isRelative(specifier) ? [resolvePath(path, specifier)!] : [],
    );

  // Each file after those it imports.
  const order: string[] = [];
  const visiting = new Set<string>();
  const done = new Set<string>();
  let linked = true;
  const visit = (path: string) => {
    if (done.has(path)) return;
    if (visiting.has(path)) {
      linked = false;
      return;
    }
    visiting.add(path);
    for (const target of targets(path, compiled.get(path)!))
      if (compiled.has(target)) visit(target);
    visiting.delete(path);
    done.add(path);
    order.push(path);
  };
  for (const path of [...compiled.keys()].sort()) visit(path);

  const names = Object.keys(media);
  const modules = new Map<string, string>();
  const imports: Record<string, string> = {};
  for (const path of order) {
    const file = compiled.get(path)!;
    let code = '';
    let last = 0;
    for (const entry of file.imports) {
      if (!entry.specifier || !isRelative(entry.specifier)) continue;
      const target = DECK_PREFIX + resolvePath(path, entry.specifier)!;
      const replacement = linked ? `./${imports[target]!.slice('m/'.length)}` : target;
      const quoted = entry.dynamic && /^['"`]/.test(file.code.slice(entry.start, entry.start + 1));
      code +=
        file.code.slice(last, entry.start) + (quoted ? JSON.stringify(replacement) : replacement);
      last = entry.end;
    }
    code += file.code.slice(last);
    // The media it imports, by their content: the module looks their addresses up when it runs.
    const shown = new Set<string>();
    for (const ref of file.analysis.media)
      if (!ref.pattern) shown.add(ref.name);
      else for (const name of names.filter(globMatcher(ref.name))) shown.add(name);
    const content = [...shown]
      .sort()
      .map((name) => `\0${name}\0${media[name]?.hash ?? ''}`)
      .join('');
    const name = `m/${sha256(code + content).slice(0, 20)}.js`;
    modules.set(name, code);
    imports[DECK_PREFIX + path] = name;
  }
  return {
    modules,
    imports: Object.fromEntries(Object.entries(imports).sort(([a], [b]) => a.localeCompare(b))),
    linked,
  };
}

/**
 * What each compiled file uses of the deck: the files it imports, the same imports emitModules
 * rewrites; the media.json names it imports; and its globs' patterns as written, so the manifest
 * never grows with the deck's code times media.json.
 */
function modulesUses(compiled: Map<string, CompiledFile>): Uses['modules'] {
  const modules: Uses['modules'] = {};
  for (const [path, file] of [...compiled].sort(([a], [b]) => a.localeCompare(b))) {
    const imports = new Set<string>();
    for (const { specifier } of file.imports)
      if (specifier && isRelative(specifier))
        imports.add(DECK_PREFIX + resolvePath(path, specifier)!);
    const names = new Set<string>();
    const patterns = new Set<string>();
    for (const ref of file.analysis.media) (ref.pattern ? patterns : names).add(ref.name);
    modules[DECK_PREFIX + path] = {
      ...(imports.size ? { imports: [...imports].sort() } : {}),
      ...(names.size ? { media: [...names].sort() } : {}),
      ...(patterns.size ? { patterns: [...patterns].sort() } : {}),
    };
  }
  return modules;
}

const sizeText = (bytes: number) =>
  bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : `${+(bytes / 1_000_000).toFixed(1)} MB`;

/**
 * The files media.json lists that no slide shows (mediaInUse). One uploaded for the deck the server
 * keeps, and counts toward fair use, while media.json lists it.
 */
function unusedMedia(
  manifest: Pick<Build, 'format' | 'scenes' | 'media' | 'uses'>,
): Problem | undefined {
  const { media } = manifest;
  const used = mediaInUse(manifest, true);
  const unused = Object.keys(media).filter((name) => !Object.hasOwn(used, name));
  if (unused.length === 0) return undefined;
  const bytes = unused.reduce((sum, name) => sum + media[name]!.size, 0);
  const shown =
    unused.length > 10 ? [...unused.slice(0, 10), `${unused.length - 10} more`] : unused;
  const one = unused.length === 1;
  return {
    file: 'media.json',
    rule: 'media',
    message: `media.json lists ${one ? '1 file' : `${unused.length} files`} no slide shows (${sizeText(bytes)}): ${and(shown)}. Each that was uploaded for the deck counts toward fair use while media/ has it, shown or not: keep out of media/ what the deck won't show.`,
    severity: 'warning',
  };
}

/** Check and compile a deck; its code is never run. No manifest or modules if there are errors. */
export async function buildDeck(tree: DeckTree, options: BuildOptions = {}): Promise<BuildResult> {
  const problems: Problem[] = [];
  const modules = new Map<string, string>();

  const { deck, problems: deckProblems, listed } = parseDeckJson(readText(tree, 'deck.json'));
  problems.push(...deckProblems);
  const { media, problems: mediaProblems } = parseMediaJson(readText(tree, 'media.json'));
  problems.push(...mediaProblems);
  if (!deck) return { problems, modules };

  // A top-level file of scenes/ that exports beats is a scene, its id its name, placed in the
  // outline or not. One that doesn't is a component, which belongs in lib/.
  const files = new Set(tree.files());
  const sceneFiles = new Set<string>();
  for (const file of files) {
    const name = /^scenes\/([^/]+)\.svelte$/.exec(file)?.[1];
    if (name === undefined) continue;
    const source = readText(tree, file) ?? '';
    if (!exportsBeats(source))
      problems.push({
        file,
        rule: 'scenes',
        message: `${file} exports no beats, so it is a component, not a scene: move it to lib/.`,
        severity: 'warning',
      });
    else if (!ID.test(name))
      problems.push({
        file,
        rule: 'scenes',
        message: `${file} exports beats, but a scene's file is named by its id, lowercase letters, digits and dashes from a letter, so it isn't one: rename it.`,
        severity: 'warning',
      });
    else sceneFiles.add(file);
  }

  const dependencies = deck.dependencies ?? {};
  const graph = await compileGraph(tree, sourcesIn(files, ['scenes/', 'master/', 'lib/']), {
    cache: options.cache,
    scenes: sceneFiles,
    dependencies,
  });
  problems.push(...graph.problems);

  // A scene deck.json's chapters didn't list was compiled as a component until the outline left
  // deck.json: while they are still there, what only a scene is refused for is said as a warning,
  // and the file is no scene until it is fixed. Once Tobos took them out, it is refused.
  if (listed)
    for (const file of sceneFiles) {
      const id = file.slice('scenes/'.length, -'.svelte'.length);
      const own = (p: Problem) =>
        p.file === file && p.severity === 'error' && (p.rule === 'beats' || p.rule === 'activity');
      if (listed.has(id) || !graph.problems.some(own)) continue;
      sceneFiles.delete(file);
      // Copies: the compiled file's own problems are the cache's.
      problems.forEach((p, i) => {
        if (own(p))
          problems[i] = {
            ...p,
            severity: 'warning',
            message: `${p.message} Fix it before the scene is placed: until then it is no scene.`,
          };
      });
    }

  // Media: every file a module imports must be in media.json, and every glob match one (unless
  // media.json itself is broken). A pattern is matched once, however many modules write it.
  const names = Object.keys(media);
  const matching = new Map<string, boolean>();
  const matches = (pattern: string) => {
    if (!matching.has(pattern)) matching.set(pattern, names.some(globMatcher(pattern)));
    return matching.get(pattern)!;
  };
  if (mediaProblems.length === 0)
    for (const [path, file] of graph.compiled)
      for (const ref of file.analysis.media)
        if (ref.pattern ? !matches(ref.name) : !Object.hasOwn(media, ref.name))
          problems.push({
            file: path,
            line: ref.line,
            column: ref.column,
            rule: 'media',
            message: ref.pattern
              ? `No file in media.json matches '${MEDIA}${ref.name}'. Put the files in media/.`
              : `'${MEDIA}${ref.name}' is not in media.json. Put the file in media/ (tobos check and push record it there).`,
            severity: 'error',
          });

  // Poll IDs name a deck's answers: unique across the deck's scenes, placed or not. While deck.json
  // still lists its scenes, those it lists go first, and one it doesn't that takes a listed one's
  // ID is said as a warning, and is no scene, as above.
  const activityFiles = new Map<string, string>();
  const unlisted = (file: string) =>
    listed !== undefined && !listed.has(file.slice('scenes/'.length, -'.svelte'.length));
  for (const file of [...sceneFiles].sort((a, b) => +unlisted(a) - +unlisted(b))) {
    const found = graph.compiled.get(file)?.analysis.activity;
    if (!found) continue;
    const other = activityFiles.get(found.activity.id);
    if (!other) activityFiles.set(found.activity.id, file);
    else if (unlisted(file)) {
      sceneFiles.delete(file);
      problems.push({
        file,
        line: found.line,
        rule: 'activity',
        message: `Poll "${found.activity.id}" is declared in ${other} too: poll IDs are unique across the deck. Fix it before the scene is placed: until then it is no scene.`,
        severity: 'warning',
      });
    } else
      problems.push({
        file,
        line: found.line,
        rule: 'activity',
        message: `Poll "${found.activity.id}" is declared in ${other} too: poll IDs are unique across the deck.`,
        severity: 'error',
      });
  }

  problems.push(
    ...deviationsOf(
      tree,
      new Map([...graph.compiled].map(([path, file]) => [path, file.analysis.written ?? []])),
    ),
  );

  // Unless media.json itself is broken, as for the imports above.
  const stylesheet = masterStylesheet(tree, media, mediaProblems.length ? [] : problems);
  if (problems.some((p) => p.severity === 'error')) return { problems, modules, deck };

  const emitted = emitModules(graph.compiled, media);
  if (stylesheet) emitted.modules.set(stylesheet.name, stylesheet.code);
  const uses: Uses = {
    modules: modulesUses(graph.compiled),
    styles: stylesheet?.media ?? [],
  };
  const scenes: Record<string, BuildScene> = {};
  for (const file of [...sceneFiles].sort()) {
    const analysis = graph.compiled.get(file)?.analysis;
    scenes[file.slice('scenes/'.length, -'.svelte'.length)] = {
      beats: (analysis?.beats ?? []).map((b) => b.id),
      module: DECK_PREFIX + file,
      ...(analysis?.activity ? { activity: analysis.activity.activity } : {}),
      ...(analysis?.sound ? { sound: true as const } : {}),
    };
  }

  const unused = unusedMedia({ format: 2, scenes, media, uses });
  if (unused) problems.push(unused);

  // Passed: what it compiled is worth keeping.
  for (const [key, file] of graph.fresh) options.cache?.set(key, file);
  return {
    problems,
    deck,
    modules: emitted.modules,
    manifest: {
      format: 2,
      scenes,
      imports: emitted.imports,
      ...(emitted.linked ? { linked: true as const } : {}),
      media,
      dependencies,
      packages: packageImports(graph.compiled, dependencies),
      ...(stylesheet ? { styles: [stylesheet.name] } : {}),
      uses,
    },
  };
}

/** The master's tokens.css, on every page: its url()s into media/ become the files' addresses. */
function masterStylesheet(
  tree: DeckTree,
  media: Record<string, { hash: string }>,
  problems: Problem[],
): { name: string; code: string; media: string[] } | undefined {
  const file = 'master/tokens.css';
  const source = readText(tree, file);
  if (source === undefined) return undefined;
  const linked = new Set<string>();
  // Quoted, or bare with no space: parts that can't take the same characters, so a run of
  // spaces with no `)` is one pass, not one for every way to split it.
  const code = source.replace(
    /url\(\s*(?:'([^'\n]*)'|"([^"\n]*)"|([^'"()\s]+))\s*\)/g,
    (
      whole,
      single: string | undefined,
      double: string | undefined,
      bare: string | undefined,
      offset: number,
    ) => {
      const url = single ?? double ?? bare!;
      if (url.startsWith('data:') || url.startsWith('#')) return whole;
      const target = /^[a-z][a-z0-9+.-]*:|^\//i.test(url) ? undefined : resolvePath(file, url);
      const name = target?.startsWith('media/') ? target.slice('media/'.length) : undefined;
      if (name !== undefined && media[name]) {
        linked.add(name);
        return `url(../media/${media[name].hash})`;
      }
      problems.push({
        file,
        ...position(source, offset),
        rule: 'media',
        message: `url(${url}) must name a file in media/ that media.json lists, relative to master/: url(../media/master/fonts/a.woff2).`,
        severity: 'error',
      });
      return whole;
    },
  );
  return { name: `m/${sha256(code).slice(0, 20)}.css`, code, media: [...linked].sort() };
}
