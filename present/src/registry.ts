/** State the viewer sets up before any scene loads, and the scene API reads. */
import { globMatcher } from '@tobos/deck/media-pattern';

type Media = Record<string, { hash: string }>;

let files: Media = {};
/**
 * Each compiled module's media, by its file's name (`<hash>.js`): the map of the first revision
 * that listed it. Its address covers the files it imports, so any revision that lists it maps
 * their names to the same files.
 */
const byModule = new Map<string, Media>();
const fileOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);

/** The revision's media, and its import map's modules (`m/<hash>.js`), which look theirs up. */
export function setMedia(media: Media, modules: Record<string, string> = {}) {
  files = media;
  for (const path of Object.values(modules))
    if (!byModule.has(fileOf(path))) byModule.set(fileOf(path), media);
}

/** The media a module looks up, by its URL: those of a module compiled before, the viewer's now. */
const mediaOf = (module: string | undefined) => (module && byModule.get(fileOf(module))) || files;

/** The URL of a file in media/, for the module at `module`, its `import.meta.url`. */
export function mediaUrl(name: string, module?: string): string {
  const files = mediaOf(module);
  // Only its own names: `constructor` is a file like any other, not Object's.
  const entry = Object.hasOwn(files, name) ? files[name] : undefined;
  if (!entry) {
    // A share has only the files its scenes use: one missing there may well be in media.json.
    console.warn(
      isShared()
        ? `[tobos] media/${name} isn't available here`
        : `[tobos] media/${name} is not in media.json`,
    );
    return '';
  }
  return 'media/' + entry.hash;
}

/** Each file of media/ a pattern matches, its URL by its specifier (`$media/cow/a.png`), in order. */
export function mediaGlob(patterns: string[], module?: string): Record<string, string> {
  const files = mediaOf(module);
  const matchers = patterns.map(globMatcher);
  const names = Object.keys(files)
    .filter((name) => matchers.some((matches) => matches(name)))
    .sort();
  return Object.fromEntries(names.map((name) => [`$media/${name}`, 'media/' + files[name]!.hash]));
}

export interface JoinInfo {
  /** Six letters and digits, `K7P4XQ`; a deck's from before December 2026, six digits. */
  code: string;
  /** The link as people type it, without the scheme: `tobosusercontent.com/K7P4XQ`. */
  link: string;
  /** The full URL the QR code holds: `https://tobosusercontent.com/K7P4XQ`. */
  url: string;
  /** The QR code, black on white, as an image's address: `<img src={join.qr} />`. */
  qr: string;
}

let join: JoinInfo | undefined;

export function setJoin(info: JoinInfo | undefined) {
  join = info;
}

export function joinInfo(): JoinInfo | undefined {
  return join;
}

let shared = false;

/** Whether this is a share link's page, for people outside the deck's account. */
export function setShared(value: boolean) {
  shared = value;
}

export function isShared(): boolean {
  return shared;
}
