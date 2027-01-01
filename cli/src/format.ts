import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verbsAppendix } from '@tobos/deck/verbs';
import { request } from './api.ts';
import { CliError } from './out.ts';

/** How to work in a copy with this CLI, which the format guide, the same for every door, omits. */
export const WORKING = `# Working on a deck

You work in a copy of the deck, from \`tobos pull <id>\` or \`tobos new\`, with no git: the server keeps
the versions. Every push is live: every open preview follows within a second, so the person
watches the deck take shape.

1. Change the scenes and whatever else the step needs. A new scene shows nowhere until it is
   placed in the outline, which Tobos holds, not a file: \`tobos outline place <scene>\` once it is
   pushed.
2. \`tobos check\`: fix every error it reports.
3. \`tobos render <scene>/<beat>\` pushes what changed and writes a PNG of that beat; \`--film\`
   writes frames through its animation. Look at each one.
4. \`tobos push -m "what changed"\`. \`render\` and \`open\` push the same way when the copy has
   changed, and \`-m\` names that push too.

A step is done when every beat it changed has been rendered and looked at.

The outline (below) changes with \`tobos outline\`, live at once, with no push: \`tobos outline\`
prints it and the scene files it doesn't place; \`place <scene> --after <scene>\` (or
\`--before <scene>\`, \`--chapter <id> [--start]\`, \`--title "…"\`), \`move <scene>… --after
<scene>\`, \`hide\` and \`show <scene>…\`, \`rename <scene> "Title"\`, \`remove <scene>…\`, \`title
"…"\`, and \`chapter add|rename|move|remove\`. A deck has no chapters or every scene in one: its
first chapter, \`chapter add\`, takes every scene, and \`chapter remove --all\` takes every chapter
out. \`tobos pull\` says what changed in it on the deck's page since. Exit code 4 means it changed
meanwhile: \`tobos outline\`, then again.

\`.tobos/\` holds this file, THEMES.md, and the version the copy is of: leave it be. At its top, a copy
holds the deck's folders and only these files: \`deck.json\`, \`media.json\`, \`theme.json\` and
\`*.md\`; put any other in a folder. Pull and push also leave out dotfiles, what tools load by its
name (\`package.json\`, \`*.config.*\`), \`node_modules/\`, and \`sources/\` at the top. They name what
they leave out.

${verbsAppendix('cli')}

`;

/**
 * Writes WORKING, then the format guide as this server has it, into the copy's .tobos/, and the
 * guide to themes and masters beside it, THEMES.md, where the server has one.
 */
export async function writeFormatGuide(root: string, server: string): Promise<void> {
  const dir = join(root, '.tobos');
  mkdirSync(dir, { recursive: true });
  const [format, themes] = await Promise.all([
    request('/api/format', { anonymous: true, server }),
    // Beside the format, not needed for it: without it, the copy goes on as it did before it.
    request('/api/format/themes', { anonymous: true, server }).catch(() => undefined),
  ]);
  if (!format.ok)
    throw new CliError(`Couldn't fetch the format guide from ${server} (${format.status}).`);
  writeFileSync(join(dir, 'FORMAT.md'), WORKING + (await format.text()));
  if (themes?.ok) writeFileSync(join(dir, 'THEMES.md'), await themes.text());
}
