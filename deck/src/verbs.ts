/**
 * The five verbs every door has, said once: what each does, what it takes, and how the CLI spells
 * it. MCP's tools, the chat guide, the CLI's help and the copy's guide all take them from here.
 */

type Field = { description?: string; [key: string]: unknown };

export interface Verb {
  does: string;
  /** What it takes, as JSON Schema: what MCP's tool takes, besides the deck for those on one. */
  input: { properties: Record<string, Field>; required: readonly string[] };
  cli: readonly { usage: string; does: string }[];
  /** What a chat is told besides `does`. */
  chat?: string;
}

const FOLDER_PATH = 'A folder’s path from the root, such as `/Courses/AI 101`; `/` is the root.';
const REV = { type: 'string', description: 'A version of the deck; its latest if left out.' };

/** What `write` takes, as JSON Schema; the server reads one by the same rules (`readChangeset`). */
const CHANGESET_SCHEMA = {
  type: 'object',
  properties: {
    outline: {
      type: 'array',
      description:
        'Changes to the deck’s outline (its chapters and scenes in order, their titles, which are hidden), which Tobos holds, not a file, made with the files or alone (`files` empty): at once, no version. Each one of: `{"op": "place", "scene": id, "title"?, "hidden"?, "to"}`, a scene file into the outline, as a new one shows nowhere until placed; `{"op": "move", "scenes": [ids], "to"}`; `{"op": "hide", "scenes": [ids], "hidden": true|false}`; `{"op": "rename", "scene": id, "title"}`; `{"op": "remove", "scenes": [ids]}`, out of the outline, its file kept; `{"op": "title", "title"}`, the deck’s; `{"op": "addChapter", "chapter": id, "title", "before"?}`, `renameChapter`, `moveChapter` (`"before"`: a chapter, or null for last), `removeChapter` (an empty one). `to` is `{"after": id}`, `{"before": id}` or `{"chapter": id, "at": "start"|"end"}`. One that names what is gone is refused as a conflict, with the outline as it is.',
      items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] },
    },
    notes: {
      type: 'object',
      description:
        'Scenes’ speaker notes, by scene id: plain text the person says as they present it, which the presenter sees and no one in the audience, nor the share link or the PDF. Each replaces what the scene had, "" takes them out; up to 20,000 characters a scene. Saved at once, with the files or alone (`files` empty), no version; the last save wins, the person’s on the deck’s page too.',
      additionalProperties: { type: ['string', 'null'] },
    },
    captions: {
      type: 'object',
      description:
        'Scenes’ captions, by scene id: plain text for someone going through the shared deck alone, which its share link shows under the slide, for anyone who has it. Each replaces what the scene had, "" takes it out; up to 300 characters a scene. Saved as `notes` are.',
      additionalProperties: { type: ['string', 'null'] },
    },
    base: {
      type: ['string', 'null'],
      description:
        'The version the files were read at: the `rev` that a read, `new` or the last write gave. If the deck changed since, Tobos merges: only lines both changed differently are a conflict.',
    },
    message: {
      type: 'string',
      description: 'What the change does, as a commit message says: needed unless `dry`.',
    },
    publish: {
      type: 'string',
      description:
        'A theme’s write only: publishes the version it lands, or the theme’s latest if `files` is empty, to the decks that follow the theme, with this one-line note of what changed ("New logo, and a warmer accent"). Each deck’s owner is then offered it. A version is published once.',
    },
    follow: {
      type: 'object',
      description:
        'A deck’s write: the deck follows this theme, at `version` or its newest published, its design merged by Tobos file by file with the theme’s, its own changes kept, with the write’s files on top; `base` must be its latest version. With `dry`, a preview, kept a day for its owner to `read` and `render` by its `rev`. `outline`: the outline’s version a comparison was made on, refused as a conflict if it, or the theme’s newest version, moved on. Going back is a follow of an earlier `version`. Of a theme of another workspace the deck takes the design only, as `words` in the answer says.',
      properties: {
        theme: { type: 'string' },
        version: { type: 'string' },
        outline: { type: 'integer' },
      },
      required: ['theme'],
    },
    dry: {
      type: 'boolean',
      description:
        'Check it, and land no version: what the check says of the deck as it would be. A file from the web for media/ is still fetched and stored, so the check sees it. Its answer is no version to write on.',
    },
    files: {
      type: 'object',
      description:
        'Each path to change: its new text in full; `{"patch": [{"find", "replace"}]}` to change part of it, each `find` once in the file as it is now; for a file in media/, `{"url"}`, the address of a file on the web, which Tobos fetches, or `{"base64"}` or `{"hash"}` of an upload; or null to delete it. Only Tobos writes media.json, from what goes into media/.',
      additionalProperties: {
        anyOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: {
              patch: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { find: { type: 'string' }, replace: { type: 'string' } },
                  required: ['find', 'replace'],
                  additionalProperties: false,
                },
              },
            },
            required: ['patch'],
            additionalProperties: false,
          },
          ...(['url', 'base64', 'hash'] as const).map((key) => ({
            type: 'object',
            properties: { [key]: { type: 'string' } },
            required: [key],
            additionalProperties: false,
          })),
          { type: 'null' },
        ],
      },
    },
  },
  required: ['base', 'files'],
} as const;

export const VERBS = {
  list: {
    does: 'The decks the person works on, by id: their own, and those shared with them that they may present or change; and apart, as `themes`, the themes they may use or edit, which new decks start from, `default` on the one new decks in its workspace follow unless they name another (none while that workspace asks which theme). Each with its title, the person’s level on it and whose it is, whether it is frozen (beyond the decks its owner’s plan keeps editable: it takes no change), when it last changed, its address in Tobos (`url`, its page, which opens only for its owner and the people on it), its share link (`shareLink`, for anyone who has it, no account needed, or null while it is off), and, for one in a drive the person is in, that drive (`where`: `My drive in Personal`, `Sales in Acme`; `driveId`, its `id` in `drives`) and its folder there. And `drives`, those drives, each with every folder in it, empty ones too, and the folder’s share link (`shareLink`, or null while it is off). With a path, what that folder of the person’s My drive in Personal holds: its folders, then its decks, a shortcut to a deck shared with the person marked as one, with its owner.',
    input: { properties: { path: { type: 'string', description: FOLDER_PATH } }, required: [] },
    cli: [
      {
        usage: 'tobos ls [/path]',
        does: 'each of your drives: its folders, then its decks by id, with your level on each and whose it is; then decks shared with you; with a path, what that folder of your My drive in Personal holds',
      },
    ],
  },
  read: {
    does: 'A deck’s files at a version, its latest unless another is named, with that version, `rev`, to write on; and its outline as it is now, its chapters and scenes in order, which Tobos holds, not a file, with the scene files it doesn’t place; and each scene’s speaker notes and caption as they are now (`notes`, `captions`, by scene id), for those who may present it. And its page (`url`), which opens for its owner and the people on it alone, and its share link (`shareLink`), for anyone who has it, no account needed, or null while it is off; the person turns that on or off on the deck’s page.',
    input: {
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'The files to read, such as `scenes/intro.svelte`, or `master/`.',
        },
        rev: REV,
        since: {
          type: 'string',
          description: 'Reading media/: a version you read, for only the files added since then.',
        },
      },
      required: [],
    },
    cli: [
      { usage: 'tobos pull <id> [dir]', does: 'a working copy of a deck, into ./<id> or dir' },
      {
        usage: 'tobos pull',
        does: 'the latest version into the copy, merged with your changes; a conflict is left between <<<<<<< and >>>>>>> to resolve',
      },
      {
        usage: 'tobos outline [--deck <id>]',
        does: 'the deck’s outline: its chapters and scenes in order, and the scene files it doesn’t place; --deck: a deck’s by its id, from anywhere',
      },
      {
        usage: 'tobos notes [scene] [--deck <id>]',
        does: 'each scene’s speaker notes and caption, in the outline’s order, or one scene’s; --deck: a deck’s by its id, from anywhere',
      },
    ],
    chat: 'Without `paths`, lists its files with their sizes; with them, gives each file’s text, many in one call (a path ending in `/` reads every file under it). Reading media/ (`paths: ["media/"]`) shows its pictures, video and sound instead: each file’s name, type and size, when it was added and by whom, and contact sheets to see what they show, with the address of the deck’s page where the person drops files. With `since`, only the files added since that version. Paths of files in media/ show just those, one alone as large as the sheet.',
  },
  write: {
    does: 'Changes a deck: writes, patches or deletes its files and saves them as one new version, shown at once on the deck’s page. `base` is the version the files were read at; Tobos merges what changed since. Before saving, Tobos checks the deck: if the check fails, or the changes conflict with someone else’s, nothing is saved and the answer says why. With `dry`, it checks and saves no version. With `outline`, it also places, moves, hides or renames scenes, or does only that; with `notes` and `captions`, it replaces scenes’ speaker notes and captions, or does only that.',
    input: {
      properties: { ...CHANGESET_SCHEMA.properties },
      required: CHANGESET_SCHEMA.required,
    },
    cli: [
      {
        usage: 'tobos push [-m "what changed"]',
        does: 'the copy’s changes as one version, media uploaded',
      },
      {
        usage: 'tobos push --publish "note"',
        does: 'in a theme’s copy: its changes pushed, and that version (or its latest) published to the decks that follow it',
      },
      {
        usage: 'tobos check',
        does: 'the copy’s changes checked by the server, nothing saved',
      },
      {
        usage: 'tobos check --follow <theme> [--version <rev>]',
        does: 'the deck following that theme (its newest version, or one it published), dry: what comes from it and what stays the deck’s own, and a preview to render',
      },
      {
        usage: 'tobos push --follow <theme> [--version <rev>]',
        does: 'the deck follows it, with the copy’s changes on top; an earlier --version goes back',
      },
      {
        usage: 'tobos outline <op> … [--deck <id>]',
        does: 'the outline changed at once, no push: place, move, hide, show, rename, remove, title, chapter',
      },
      {
        usage: 'tobos notes <scene> [--notes T] [--caption T] [--deck <id>]',
        does: 'a scene’s speaker notes or caption replaced at once, no push; - reads it from stdin, "" takes it out',
      },
    ],
    chat: 'A file is given as its text in full, a patch of part of it, a web address for a file in media/, or null to delete it. All or nothing: a call’s files, its `outline` changes, its `notes` and its `captions` all land, or none does.',
  },
  new: {
    does: 'Makes a deck in the workspace `workspace` names, else the one the person chose for new decks in Tobos, on Account (looking around in their drive doesn’t change it), in their My drive there, or in the shared drive `drive` names, with its first version, `rev`: one title scene, and the design of the theme it follows, its master, the master’s media and the packages it imports, at the theme’s newest published version. The workspace’s default theme, unless `theme` names another; a workspace that asks which theme for each new deck (chosen by its admins in its Settings) refuses a deck without `theme`, so ask the person which. Someone with more than one workspace who chose none is asked too: without `workspace` the deck is refused, naming theirs. With `themeFrom`, makes a theme instead: a copy of that deck’s design, scenes and outline, published once; the deck, if it is the person’s and in the same workspace, then follows it. In a shared workspace everyone can use a theme and read its slides, so one made from a deck only the person reaches is refused there until `workspace` is given: ask the person which.',
    input: {
      properties: {
        title: { type: 'string', description: 'The title of the talk, or of the theme.' },
        theme: {
          type: 'string',
          description:
            'The theme the deck follows, by its name or id, as `list` gives them: one the person owns or may use. Of one of another workspace it takes the design only, without its updates.',
        },
        themeFrom: {
          type: 'string',
          description:
            'Makes a theme, not a deck: the id of the deck (or theme) whose design, scenes and outline it copies.',
        },
        from: {
          type: 'string',
          description:
            'Goes in the next release, replaced by `theme`: the id of a deck, whose theme the new deck follows.',
        },
        workspace: {
          type: 'string',
          description:
            'The workspace to make it in, this once: one of the person’s, by its name or id, or `Personal`. Without it, the one they chose for new decks. Which company a deck is for is the person’s to say, where it isn’t that one: a deck made in a company is the company’s, and only its admins move it out.',
        },
        drive: {
          type: 'string',
          description:
            'A shared drive of that workspace the person adds decks to, by its name or id: the deck is made there, and everyone in the drive reaches it, rather than in their My drive, where only they do. Without it, their My drive.',
        },
        folder: {
          type: 'string',
          description:
            'Makes the deck in a folder shared with the person at Can edit, by its id as `list` gives it in `sharedFolders` (the folder, or one in it): the folder’s owner keeps it, and it follows their default theme, so give it without `theme`.',
        },
      },
      required: ['title'],
    },
    chat: 'Gives the deck’s id, its first version, `rev`, its files, its address in Tobos, `where` it landed and who reaches it there (tell the person: “Board in Acme: its 3 other members reach it”), and its share link, off (`null`) until the person turns it on, on the deck’s page.',
    cli: [
      {
        usage:
          'tobos new "Title" [--theme <name>] [--workspace <name>] [--drive <name>] [--dir dir] [--no-pull]',
        does: 'a deck that follows a theme (the workspace’s default unless --theme, which a workspace that asks which theme needs), in the workspace you chose for new decks unless --workspace (needed if you have several and chose none), in your My drive there unless --drive names a shared drive; pulled into ./<id> or dir (--no-pull: only made)',
      },
      {
        usage: 'tobos new "Title" --folder <id>',
        does: 'a deck in a folder shared with you at Can edit (its id from `tobos ls`): its owner keeps it',
      },
      {
        usage: 'tobos new "Name" --theme-from <id> [--workspace <name>]',
        does: 'a theme made from a deck: its design, scenes and outline; the deck then follows it. In a shared workspace everyone in it reads its slides, so a deck only you reach needs --workspace',
      },
    ],
  },
  move: {
    does: 'Moves the person’s decks, a deck by its id or title, and folders, by path, with all that is in them, into a folder, made with the folders on its path if there are none. A deck shared with the person moves as its one shortcut in their folders, made by its first move; the deck stays its owner’s, where they keep it. With `name`, renames one folder where it is instead; with nothing to move, makes the folder at `to`. A folder stays when a move empties it: only the person deletes one, in Tobos Present. Refused, with nothing changed, if one isn’t there, if a title is two decks’ (an id names one of them), if the folder has one of a moved folder’s name already, if a folder would go into itself, or if a folder to make or a new name is there already. With `workspace`, moves them to a drive of that workspace instead, their My drive there or the shared drive `drive` names, at its root: from the person’s Personal, which hands them over, the workspace’s from then on, never to go back to Personal, so the person says which workspace first; or, with `from`, from another drive of that workspace. Each deck keeps its id, its page’s address, its share link and its people; a folder keeps its link, and the links made of it, but not its people; and a shortcut in a folder that goes to a shared drive is taken away. With `dry`, nothing moves: the answer is what the move changes, the lines the person sees before the same move in Tobos Present, the seats it would give or ask for, and the workspace’s other shared drives. All of it moves, or none: refused while someone from outside the workspace who edits what moves would get a seat there, or have one asked of its admins, that `seats` doesn’t name, the refusal saying who and what it costs, for the person to decide.',
    input: {
      properties: {
        decks: {
          type: 'array',
          items: { type: 'string' },
          description: 'Decks to move, each by its id or title.',
        },
        folders: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Folders to move, each by its path, with all that is in them; or, with `name`, the one folder to rename.',
        },
        to: {
          type: 'string',
          description: `Where they go, or with nothing to move, the folder to make. ${FOLDER_PATH}`,
        },
        name: {
          type: 'string',
          description:
            'The new name of the one folder in `folders`, renamed where it is, with no decks and no `to`.',
        },
        workspace: {
          type: 'string',
          description:
            'A workspace of the person’s, by its name or id, to move the decks and folders to a drive of, with no `to`.',
        },
        drive: {
          type: 'string',
          description:
            'With `workspace`: the drive they go to, a shared drive of it the person adds decks to, by its name or id, or `My drive`. Without it, their My drive there.',
        },
        from: {
          type: 'string',
          description:
            'With `workspace`: the drive of it they are in, `My drive` or a shared drive by its name or id, its folders by their paths there. Without it, the person’s Personal.',
        },
        dry: {
          type: 'boolean',
          description:
            'With `workspace`: what the move would change, said and not done. Run it first, and tell the person its lines as they are.',
        },
        seats: {
          type: 'array',
          items: { type: 'string' },
          description:
            'With `workspace`: the addresses whose seats the person said yes to, as a refusal named them.',
        },
      },
      required: [],
    },
    cli: [
      {
        usage: 'tobos mv <deck or /folder>… </path>',
        does: 'move decks and folders into that folder, made if there is none; a folder a move empties stays',
      },
      { usage: 'tobos mv </folder> --name <name>', does: 'rename a folder where it is' },
      {
        usage: 'tobos mv <deck or /folder>… --workspace <name> [--drive <name>] [--seat <email>]…',
        does: 'hand decks and folders over from Personal to a workspace, into your My drive there unless --drive names a shared drive; for good, so the person names the workspace; --seat for each seat the person said yes to',
      },
      {
        usage: 'tobos mv <deck or /folder>… --workspace <name> --from <drive> [--drive <drive>]',
        does: 'move them between the drives of a workspace, from the drive --from names (My drive, or a shared drive) into your My drive or --drive',
      },
      {
        usage: 'tobos mv … --workspace <name> … --dry',
        does: 'what that move would change, as the person sees it before it in Tobos, and the seats it would give; nothing moves',
      },
      { usage: 'tobos mkdir </path>', does: 'make an empty folder, and those on its path' },
    ],
  },
} as const satisfies Record<string, Verb>;

export type VerbName = keyof typeof VERBS;

/** The verbs as a door's Markdown appendix: the CLI's commands, or the chat's tools. */
export function verbsAppendix(door: 'cli' | 'chat'): string {
  const verbs = Object.entries(VERBS as Record<VerbName, Verb>);
  return door === 'chat'
    ? verbs.map(([name, verb]) => `- \`${name}\`: ${verb.does}`).join('\n')
    : verbs.flatMap(([, verb]) => verb.cli.map((c) => `- \`${c.usage}\`: ${c.does}`)).join('\n');
}
