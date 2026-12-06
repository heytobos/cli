// What a deck's code may write of media/: `tobos check --types` declares it beside the engine's types.

/** A file of media/: its URL. `import cow from '$media/cow.jpg'` */
declare module '$media/*' {
  const url: string;
  export default url;
}

interface ImportMeta {
  /**
   * The files of media/ a pattern matches: each file's URL by its specifier (`'$media/cow/a.png'`),
   * in order. `*` matches within a folder's name, a `**` folder any number of folders. The pattern
   * is a string literal, or an array of them.
   */
  glob(pattern: string | string[]): Record<string, string>;
}
