export type Severity = 'error' | 'warning';

/** One thing wrong with a deck. Lines and columns are 1-based. */
export interface Problem {
  file: string;
  line?: number;
  column?: number;
  rule: string;
  message: string;
  severity: Severity;
}

/** A scene's place in the outline: its id, which is its file's name, its title and whether it shows. */
export interface OutlineScene {
  id: string;
  title: string;
  /** Left out of presenting, the share link and its PDF; still on the deck's page. */
  hidden?: true;
}

export interface OutlineChapter {
  id: string;
  title: string;
  scenes: OutlineScene[];
}

/**
 * A deck's outline: its title, and its scenes in order, all in chapters or none, never a mix. Data
 * held by Tobos, never a file of the deck; Tobos's own decks keep theirs in `outline.json`.
 */
export type Outline =
  | { title: string; chapters: OutlineChapter[]; scenes?: never }
  | { title: string; scenes: OutlineScene[]; chapters?: never };

/** deck.json: what the deck's code needs, its packages. The outline isn't in it. */
export interface DeckJson {
  dependencies?: Record<string, string>;
}

export interface MediaEntry {
  hash: string;
  size: number;
  type: string;
}

/** media.json: path inside media/ → the file's content hash, size and type. */
export type MediaJson = Record<string, MediaEntry>;

export interface ChoiceActivity {
  id: string;
  kind: 'choice';
  prompt: string;
  options: string[];
  /** The beat of its scene that shows its result. It opens or closes nothing. */
  reveals?: string;
}

export interface TextField {
  id: string;
  label: string;
  multiline?: boolean;
  /** The most characters it takes. 500 unless the scene says otherwise; in a manifest, always set. */
  max?: number;
}

/**
 * An open-text poll: each phone fills in its fields. The projector hears only how many answered;
 * the deck's page shows the answers.
 */
export interface TextActivity {
  id: string;
  kind: 'text';
  prompt?: string;
  fields: TextField[];
}

/** A poll: what a scene asks the room, open while the deck is presented on any beat of its scene. */
export type Activity = ChoiceActivity | TextActivity;

/** A scene as the build has it: what its file is, whether or not the outline places it. */
export interface BuildScene {
  beats: string[];
  /** The scene's specifier in the import map. */
  module: string;
  activity?: Activity;
  /** A video in it plays its own sound, `playVideo(…, { sound: true })`: what the outline marks. */
  sound?: true;
}

export interface ManifestScene extends BuildScene {
  id: string;
  title: string;
  hidden?: true;
}

export interface ManifestChapter {
  id: string;
  title: string;
  scenes: ManifestScene[];
}

/**
 * What a build makes of one revision, stored with it: every scene file by its id, placed or not,
 * and what the viewer loads. The outline is joined in when a manifest is read (joinOutline). Format
 * 1's modules call the engine's media(); a later one's import media. A revision keeps its format.
 */
export interface Build {
  format: 1 | 2;
  /** Each top-level `scenes/<id>.svelte` that exports beats, by its id. */
  scenes: Record<string, BuildScene>;
  /** Specifier (`@deck/scenes/a.svelte`) → path from the viewer; the server adds the packages'. */
  imports: Record<string, string>;
  /**
   * The deck's modules import each other by address, so a module's address is new whenever its code
   * or anything it reaches is (emitModules). Not in an older build, or one with an import cycle.
   */
  linked?: true;
  media: MediaJson;
  /** deck.json's dependencies: package → exact version. */
  dependencies: Record<string, string>;
  /** The package specifiers the deck imports, by dependency: `{ three: ['three', 'three/addons/…'] }`. */
  packages: Record<string, string[]>;
  /** Stylesheets, from the viewer: the master's tokens.css, then the packages', which the server adds. */
  styles?: string[];
  /** What the deck's code uses of the deck, so a share gets only what its scenes reach (share.ts). */
  uses: Uses;
}

/** A build from before the outline left deck.json: its title and chapters instead of `scenes`. */
export type LegacyBuild = Omit<Build, 'scenes'> & { title: string; chapters: ManifestChapter[] };

export type StoredBuild = Build | LegacyBuild;

/**
 * What the viewer needs to show a revision: its build with the deck's outline joined in. Only the
 * scenes both have are in it; a deck with no chapters has them in one with an empty id and title.
 */
export type Manifest = Omit<Build, 'scenes'> & { title: string; chapters: ManifestChapter[] };

/** A manifest as a share link has it: what its modules use isn't part of it (share.ts). */
export type SharedManifest = Omit<Manifest, 'uses'>;

export interface Uses {
  /**
   * By specifier: the deck's modules it imports, statically or not, the media.json names it
   * imports, and its glob patterns (format 1: its media() calls'), each once, not as every name.
   */
  modules: Record<string, { imports?: string[]; media?: string[]; patterns?: string[] }>;
  /** The media.json names tokens.css links, which every page that shows the deck loads. */
  styles: string[];
}

/** A deck's files, from a directory or from a git revision. Paths use `/` and have no leading slash. */
export interface DeckTree {
  files(): string[];
  read(path: string): Uint8Array | undefined;
}
