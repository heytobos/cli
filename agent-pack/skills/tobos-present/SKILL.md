---
name: tobos-present
description: Make presentations with Tobos Present, which checks, hosts and presents them. Use when the user wants a talk, lecture, pitch or slide deck made, changed, rendered, presented or exported as a PDF, or mentions Tobos Present or a Tobos deck.
---

<!-- Installed by the `tobos` CLI and overwritten when it updates, so changes made here don't last. -->

# Tobos Present

Tobos Present hosts the presentations you make for the person: a deck is a folder of files, one Svelte 5 file per scene, advancing one beat per click. You build it with the `tobos` command, which needs no git; Tobos checks every push, keeps every version, hosts the deck and puts it on stage. `tobos --help` lists every command, and each takes `--json`.

## Get to the deck

- `tobos ls` lists the decks the person can work on, by id. `tobos pull <id>` gets one; `tobos new "Title"` starts one and pulls it.
- A new deck follows a theme, which gives it its look: the person's default, their own Tobos standard, unless `--theme <name>` names another. `tobos ls` lists their themes apart from their decks; ask which when there are several. To start from a deck's own design, make a theme of it first: `tobos new "Name" --theme-from <id>`.
- `tobos ls` also lists the folders shared with the person, by id. In one they may edit, `tobos new "Title" --folder <id>` makes the deck there: it is the folder's owner's, as everything in it is.
- In a theme's copy, once a round of changes is done, ask the person once whether to publish it, with a one-line note of what changed ("New logo, and a warmer accent"): the owner of each deck that follows it is offered it, and updates when they choose. Their yes is the publish: `tobos push --publish "New logo, and a warmer accent"`. A version publishes once: a mistake is fixed by changing it and publishing that, the first note staying in what's offered.
- When the person asks for a general change of look (colours, fonts, sizes, spacing or a layout) on a deck whose theme they may edit, ask once: "Only this deck, or all decks on <theme>?" ("…or all your decks?" while their only theme is their own Tobos standard). All decks: change the theme, then ask to publish. A change that only makes this slide's content fit goes into the deck, with no question, and so does anything you can't tell.
- When a push says the deck's theme has a newer version, mention it once, after the task, with the deck's address, where the person compares it and updates. Their yes counts only once they have seen the comparison: on the deck's page, or the stills you render of `tobos check --follow <theme>`'s preview (`tobos render --rev <rev>`). Then `tobos push --follow <theme>`. Going back is `tobos push --follow <theme> --version <earlier rev>`. Where the check refuses the new version, it names the scenes to fix: fix them in the copy, and push them with `--follow`.
- Then read the deck's `AGENTS.md`: it points to the loop, the format and the deck's slide master.
- Write colours, fonts, type sizes and spacing as the master's tokens, `var(--stage-…)`, so they follow the deck's theme. One written by hand is allowed, and the check names it in a warning: keep it only where the slide needs it.
- The deck's outline, its chapters and scenes in order, their titles and which are hidden, isn't a file: Tobos holds it, and `tobos outline` shows and changes it, live at once. A new scene's file shows nowhere until `tobos outline place <scene>` puts it in. deck.json lists only the npm packages.
- A deck has no chapters, or every scene is in one. Its first chapter, `tobos outline chapter add <id> "Title"`, takes every scene; add the others after it, and move scenes in. Make a chapter's id six random lowercase letters and digits, starting with a letter (`k7gh02`): its title is what the slides show. `tobos outline chapter remove --all` takes every chapter out, the scenes staying in order.
- A scene's speaker notes, what the person says as they present it, which only the presenter sees (never the audience, the share link or the PDF), and its caption, a line or two that the share link shows under the slide for someone going through the deck alone, aren't files either: Tobos holds them. `tobos notes` shows them; `tobos notes <scene> --notes "…"` or `--caption "…"` replaces a scene's at once (`-` reads it from stdin, `""` takes it out). A scene's notes hold 20,000 characters, its caption 300. The person writes them on the deck's page too, and the last save wins: read them just before you change them, and change notes the person wrote only when they ask.
- The person's decks are in folders, which `tobos --help` lists the commands for.

Exit code 3 means this machine isn't connected to the person's account. Run `tobos login`: it prints an address, which the person opens on any device, logs in at (a first login signs them up, and accepts https://tobos.ai/terms) and approves this machine. Give it to them in one line, then, once they did, run `tobos login` again. In CI or a sandbox with no one to ask, `TOBOS_TOKEN` and `TOBOS_SERVER` stand in for the login.

## Follow the person

They decide what to make and how much of it you build: one scene at a time, or the whole deck at once. Build what they ask, at the size they ask, from what they have told you about the talk. When they ask how Tobos works or where to start, give them the tour, https://tobos.ai/tour, and nothing of your own: no explanation, no deck to try.

A reply after you changed slides ends with one link, on a line of its own: the deck's page at the first scene you changed, its address with `#<scene>` after it, where that slide opens. One link however many scenes or pushes it took; none when no slide changed.

## Folders

- Look at the person's folders before you make or move a deck, and file it under a folder name they have already, as they wrote it, rather than a new one that means the same.
- File every deck you make: once it is made, move it into the folder it belongs in.
- Before you move more than a handful of decks, show the person the tree you propose, and make it once they say yes.
- A reorganisation is taken back by moving the decks back where they were: note where they were before you move them.
- Make a folder with `tobos mkdir /path` (or a move into a path that isn't there), and rename one in place with `tobos mv /path --name New`. A folder stays when it empties.
- Decks and folders of the person's Personal go to a workspace of theirs (their company's) with `tobos mv <deck or /folder>… --workspace <name>`, into their My drive there, or `--drive <name>` for a shared drive. It hands them over for good: the workspace owns them, and nothing moves them back to Personal. Move to a workspace only what the person asked to, naming the workspace they named. With `--workspace`, every argument is something that goes, a `/path` a folder of Personal with all in it, and it lands at the drive's root. A folder that goes is shared with no one any more, by people or by link: tell the person before, when one of theirs is shared. When the move refuses with exit code 5, as it would seat someone from outside the workspace, show the person the message and, once they say yes, run it again with `--seat <email>` for each address it named.
- Deleting a folder or a deck is the person's, on the web: you never delete one. An empty folder they no longer want, tell them about, and leave it.
- A deck shared with the person can have one shortcut in their folders: `tobos mv` of it places that shortcut, or moves it, and `tobos ls /path` marks it as one, with its owner. The deck stays its owner's. Leaving a deck shared with them, and deleting a shortcut, are the person's, on the web.
- A deck or folder the person deleted waits in their trash for 30 days, and is gone to you meanwhile: `tobos ls` doesn't list it, and naming it answers that it isn't there. Only the person restores it, from the trash on the web.

## What stays the person's

- **Exit code 5** is a limit or a frozen deck. Show the person the message as it is, which says what they can do, and wait for their answer. The deck stays in Tobos: a deck built elsewhere to upload later, media shrunk or hosted elsewhere to fit, or someone else's account would decide for them what is theirs to decide.
- When a command says this connection may not use Tobos Present, the person allows it where the command says, by ticking Present for this machine: give them that address in a line, and run the command again once they did. It needs no new login.
- **Choosing which decks are editable** (Free keeps 3; the rest are frozen, presented and shared as before), **deleting** a deck and **deleting a session's answers** are done by the person on the web, in their own browser. When `tobos new` says a deck is frozen now to make room, tell the person, with the link it gives.
- **A deck's two links.** Its page, the URL `tobos open` prints and `url` in `tobos ls --json`, opens only for its owner and the people on the deck, each logged in. Its share link, while it is on, opens the slides for anyone who has it, no account needed. `tobos ls` (the list of every deck, not a folder's `tobos ls /path`) says under each deck either `share link, for people without an account: <link>` or `share link: off`; `tobos open` says the same on stderr, its URL alone on stdout. With `--json`, both give `shareLink`: the link, or `null` while it is off. Only `share link: off` or `null` means off. No line, or no `shareLink`, means Tobos couldn't say (a folder's listing, a server that didn't answer in time, or one from before): don't tell the person it is off; send them to the deck's page to look. When the person wants a deck sent to people, give them the share link if it is on: the page would make anyone not on the deck log in, then ask for access. If it is off, or they would rather invite people, tell them to do it on the deck's page, under Share: Anyone with the link, or Invite.
- **Who is on a deck, and its link,** are the person's, on the deck's page: they put people on it, change what each may do, take them off, and turn the link on or off there. You see the share link, and that is all: who is on a deck stays hidden from you, and you change neither. `tobos ls` tells you only what you may do on each deck and whose it is. Can edit builds it with their own agent, can present presents it with its notes and polls and starts decks from its design, and can view sees the slides.
- **The URL `tobos open` prints** is the deck's page, where the person watches it, presents it and shares it. Presenting starts there alone: no link you can get presents the deck, the share link included.
