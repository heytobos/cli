# The Tobos Present deck format

A deck is a folder of files, its code, and an outline, which Tobos holds. Tobos keeps every version of the files, checks every change, compiles it, and shows it in a browser. Nothing in a deck runs at build time: there is no build configuration, and no step you could add one to. Everything a deck does, it does in the viewer's browser.

```
deck.json          the npm packages the deck's code imports
scenes/<id>.svelte one file per scene
master/            the deck's slide master: layouts, components, tokens.css, GUIDE.md
data/              precomputed data (JSON), computed before, never by Tobos
lib/               shared code and components for this deck (.svelte, .ts, .js)
media/             images, video, audio, stored by their content
media.json         what is in media/, by content hash: written by Tobos, never by you
theme.json         where the deck's look came from: written by Tobos, never by you
scripts/           your scripts that compute data/ and media/ (kept, never run by Tobos)
sources/           originals the scripts read: full-size scans, raw data (never in the deck)
AGENTS.md          points the agent that builds the deck to this file and the master's guide
```

Besides `media/`, a deck's files may take 100 MB together and number at most 10,000, each at most 20 MB. Tobos refuses a version that goes over.

## The outline

The deck's title, its chapters, and its scenes in order, with their titles and whether they show, are its **outline**. Tobos holds it, not a file: no file of the deck has it, and changing it makes no version and needs no check. It is live at once, everywhere the deck is open. `read` gives it, with the scene files it doesn't place, and `write`'s `outline` changes it, with files or alone.

- **A scene is a file**, `scenes/<id>.svelte`, its id its name, that exports `beats` (see below). A file there that doesn't is a component, with a warning to move it to `lib/`. Tobos checks and compiles every scene, placed in the outline or not.
- **A deck has no chapters, or every scene is in one**, never a mix. With chapters, the outline has `"chapters"`, each with its `"scenes"`; with none, `"chapters"` is empty and `"scenes"` lists them, and the slides name no chapter: no wayfinder, no "Part n".
- **A new scene shows nowhere until it is placed**: `{ "op": "place", "scene": "<id>", "title": "…", "to": { "after": "<id>" } }`, or `"to": { "before": "<id>" }`, or `{ "chapter": "<id>", "at": "start" }` (or `"end"`), or in a deck with no chapters `{ "at": "start" }` (or `"end"`). Place it in the same `write` that adds its file, or once that has landed.
- **Each change is one operation**, made relative to its neighbours: `move` (`"scenes"` and `"to"`), `hide` (`"scenes"`, `"hidden": true` or `false`), `rename` (`"scene"`, `"title"`), `remove` (out of the outline; its file stays), `title` (the deck's), and for chapters `addChapter` (`"chapter"`, `"title"`, `"before"` a chapter, or last), `renameChapter`, `moveChapter` (`"before"` a chapter, or `null` for last), `removeChapter` (an empty one) and `removeChapters` (every chapter out, every scene staying where it is). Changes made at once from elsewhere seldom collide; one that names what is gone is refused as a conflict, with the outline as it is: read it again, then change it.
- **A deck's first chapter takes every scene**: `{ "op": "addChapter", "chapter": "<id>", "title": "…", "scenes": "all" }`, and only it; an `addChapter` without it, in a deck with no chapters, is refused. Add the others empty after it, in the same `write`, and `move` scenes into them. A chapter stays when its last scene leaves; presenting, the share link and the PDF skip it.
- **A new chapter's id is random**: six lowercase letters and digits, starting with a letter (`k7gh02`), made by you, as the same `write` needs it to move scenes in. A chapter's name is its `title`, which shows on the slides: the id never does.
- **Deleting a scene's file** takes it out of the outline in the same version.
- **Hidden** keeps a scene in the deck and on its page, while the share link and its PDF leave it out and presenting steps over it: a backup slide for questions, or one for another audience. The presenter's view lists it, dimmed, and shows it when clicked there or gone to on the deck's page; the steps go through its beats, then on to the next scene that shows. At least one scene shows.
- **People arrange it too**, on the deck's page: they hide, rename and move scenes, take them out, and drag those not placed in; and add, rename, move and remove chapters. A title changed there is the outline's: change the slide's own heading to match.

IDs are lowercase letters, digits and dashes, starting with a letter: `same-problem`, `q2`. Chapter IDs are unique across the chapters. Titles, of the deck, a chapter or a scene, are at most 200 characters. A deck places at most 500 scenes; a longer one is several decks.

## deck.json

```json
{ "dependencies": { "d3": "7.9.0" } }
```

- `dependencies` (optional): npm packages the scenes import, with exact versions. Svelte and GSAP come with Tobos and aren't listed.

deck.json has no outline. One from before that still has a `title` or `chapters` draws the check's warning, until Tobos takes them out; a version that adds or changes them is refused.

## Scenes and beats

A presentation is a sequence of **beats**. One click advances one beat. A scene is one Svelte 5 file that declares its beats, in order, in its module script, and animates into each one:

```svelte
<script module lang="ts">
  import type { Beat } from '@tobos/present';

  export const beats: Beat[] = [
    { id: 'ask' },
    {
      id: 'answer',
      enter: (tl, q) => tl.from(q('[data-part=answer]'), { opacity: 0, y: 24, duration: 0.6 }),
    },
  ];
</script>

<script lang="ts">
  import { Content } from '../master/index.ts';
</script>

<Content>
  <h2>What is intelligence?</h2>
  <p data-part="answer">Nobody agreed in 1955 either.</p>
</Content>
```

- `Content` is a layout from the deck's master (see [The master](#the-master)). The examples here use Tobos standard's `Title` and `Content`; `master/GUIDE.md` says what the deck's own master has, and with which props.

- `beats` is exported as an array literal, and every `id` is a string literal. Tobos reads the beats without running your code, so computed lists and IDs are rejected.
- A scene has at most 100 beats. One that needs more is several scenes.
- `enter(tl, q)` adds the animation into the beat to `tl`, the scene's GSAP timeline. `q(selector)` finds elements inside this scene only. A beat without `enter` changes nothing on screen (useful as the first beat of a scene whose layout is already complete).
- The engine builds one timeline per scene: every beat's `enter`, followed by a label with the beat's ID. Animations that hide something at the start use `tl.from(...)`, so the hidden state is the timeline's start.
- The scene's first beat is its entrance: stepping into a scene plays it.
- `loop(tl, q)` adds one round of an animation that repeats while the scene is at this beat, and on through the beats after it, to the scene's end or up to, not including, the beat `until` names (see [Loops](#loops)).

### What the engine guarantees

- **What is on screen depends only on the position**, and a loop's round on how long ago the presenter arrived in its range. Stepping forward plays the beat's animation. Going back, jumping, or reloading lands on the beat's end state instantly; while presenting, a window that reloads picks up what the other window still plays. A click while a beat is still playing finishes it at once and starts the next.
- **Scenes are mounted ahead**, out of sight, and their media preloads, so stepping into a scene never blinks.
- **The stage is 1920×1080**, scaled to the screen. Write all sizes in stage pixels.

So everything that moves belongs in a beat's `enter`, video and sound too (see [Video](#video) and [Sound](#sound)), or, for motion that repeats, its `loop`, and a scene keeps only state the position recreates. An animation started in `onMount`, a timer or one that repeats for ever runs on its own clock, and the check warns about each.

### Loops

Motion that repeats while the presenter talks, a turning wheel or a pulse, is one round of it in a beat's `loop`, and the engine repeats that round:

```ts
export const beats: Beat[] = [
  { id: 'ask' },
  {
    id: 'orbit',
    enter: (tl, q) => tl.from(q('[data-part=planet]'), { opacity: 0, duration: 0.6 }),
    loop: (tl, q) => tl.to(q('[data-part=planet]'), { rotation: 360, duration: 8, ease: 'none' }),
    until: 'explain',
  },
  { id: 'detail' },
  { id: 'explain' },
];
```

- **It repeats through a range of beats**: from its own beat on, through the beats after it, to the scene's end, or up to, not including, the beat `until` names. Clicking on or back among those beats doesn't start it again. `until` is a string literal naming a later beat of the same scene; the check warns of any other, and of an `until` without a `loop`, and the engine runs no loop with an `until` it can't place.
- **It belongs on the beat it starts at, once.** A later beat that names the same `loop` where it runs, or at the beat it stops at, doesn't start it again: the one loop runs on, through that beat's range too.
- **Each arrival in the range starts it from its start**, whatever the move: a step, a jump, going back, a reload. It starts with the beat's `enter`, not after it. Leaving the range, or the scene, puts it back at its start. While presenting, a window that reloads picks up the loop where the other window has it, so the room doesn't see it start over.
- **The presenter's view plays it as the room does.** A render, the PDF and a deck with its animations turned off show its start. So does a share link for a visitor whose system asks for less motion, until they turn animations on.
- **End a round as it starts**, so the next follows without a jump: `rotation: 360`, or `yoyo: true, repeat: 1` for something that goes and comes back.
- **A loop animates what no beat's `enter` does**: the same property of the same element would have two animations pulling at it. To loop something a beat moves in, loop an element inside it.
- Inside `loop`, `repeat: -1` and `playVideo` or `playAudio` don't belong: the round is what repeats, and video and sound play in beats.

### Props

A scene receives two props, if it wants them: `beat` (the current beat's ID) and `index` (its position in the scene, from 0). Use them for things that are not animations, such as which line of code is highlighted. They say which beat is current, not whether it is playing or was jumped to, nor whether the scene is waiting out of sight: whatever depends on that belongs on the timeline, where the engine handles it.

### Where the scene is: `useDeck()`

`useDeck()` from `@tobos/present`, called in a component's script, returns the deck's `title`, its `chapters` (each with `id`, `title` and `scenes`, each with `id` and `title`), as the outline has them now, and the current `chapter` and `scene` (`id` and `title`). In a deck with no chapters, `chapters` is empty and the `chapter`'s `id` and `title` are empty strings: show nothing for them. Layouts use it for wayfinders and agendas; a scene may too:

```svelte
<script lang="ts">
  import { useDeck } from '@tobos/present';
  const { chapter } = useDeck();
</script>

{#if chapter.title}<p>Part: {chapter.title}</p>{/if}
```

### Loading ahead: `preload()`

A scene's module script may export an async `preload()`. The engine calls it once, when it loads the scene to mount it ahead, and doesn't wait for it; a failure is logged. Use it for what the scene's markup doesn't already load, such as an image a later beat swaps in. Media the markup shows (`<img>`, `<video preload="auto">`, `<audio preload="auto">`) already loads while the scene is mounted ahead.

```svelte
<script module lang="ts">
  import type { Beat } from '@tobos/present';
  import closeUp from '$media/cow-close-up.jpg';

  export const beats: Beat[] = [{ id: 'cow' }, { id: 'close-up' }];

  export async function preload() {
    const later = new Image();
    later.src = closeUp;
    await later.decode();
  }
</script>
```

### Positions

The URL names a position as `#scene/beat`. `#scene/2` is the scene's third beat, `#scene` its first.

## Imports

A scene, and anything in `master/` and `lib/`, may import:

| Import                      | What it is                                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `svelte`, `svelte/*`        | Svelte 5                                                                                                                                 |
| `gsap`, `gsap/*`            | GSAP 3, all plugins                                                                                                                      |
| `@tobos/present`            | the engine's API for scenes: `Beat`, `playVideo()`, `playAudio()`, `useDeck()`, `Activity`, `useResponses()`, `useJoin()`, `<JoinCode/>` |
| `./…`, `../…`               | files inside the deck: `.svelte`, `.ts`, `.js`, `.json`; the master is `../master/index.ts` from a scene                                 |
| `$media/…`                  | a file in `media/`, as its URL (see [Media](#media))                                                                                     |
| a package in `dependencies` | any npm package that runs in a browser                                                                                                   |

Nothing else: no Node APIs, no URLs, no files outside the deck.

### npm packages

List a package in `dependencies`, then import it, or any path it exports:

```ts
import { scaleLinear } from 'd3';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import 'katex/dist/katex.min.css';
```

With each version, Tobos fetches each package from npm (it never runs install scripts or package code) and bundles what the deck imports into ES modules for the browser, one copy of each package: `three` and `three/addons/…` share one three. Use packages that ship ES modules and run in a browser. One that needs Node (`fs`, `path`, …) is rejected with what it tried to import. A CommonJS package gives only its default export, so take its ES-module build (`lodash-es`, not `lodash`). Files a package loads next to its code, such as WebAssembly, aren't served.

- **A package's CSS**: import it for its effect, and the viewer links it, with the fonts and images it points to. Your deck's own CSS goes in `<style>` blocks: a `.css` file in the deck can't be imported.
- **Limits**: a deck lists at most 100 packages, which may take 200 MB installed on the server, and what the deck imports from them may bundle to 20 MB. A version over either is refused, naming the largest packages or files.

## Data

Data that needs computing (model outputs, statistics, cut-outs) is computed beforehand by whatever script you like, and only its output goes into the deck: JSON in `data/`, files in `media/`. Import JSON directly:

```ts
import tokens from '../data/tokens.json';
```

Keep those scripts in `scripts/`, so the next person can rerun them. If they need npm packages, list them in `scripts/packages.json`, written as a `package.json` is: a copy of the deck on a computer holds no file named `package.json`, which tools there run by its name. Whoever reruns the scripts there does so with `cp packages.json package.json && npm install --ignore-scripts` in `scripts/` first, so nothing runs that the list doesn't show; `npm rebuild <package>` then builds a package they trust that needs it. Any other list, such as `requirements.txt`, keeps its name. Tobos never installs or runs what is in `scripts/`, and compiles none of it into the deck. Originals the scripts read (a 4000-pixel scan, a raw dataset) go in `sources/`, which is never part of the deck; the scripts write stage-sized results into `media/` and `data/`. For example, `scripts/cut.mjs` reads `sources/proposal.png`, writes the cut-outs to `media/proposal/`, and their boxes to `data/proposal.json`.

## Media

Put files in `media/`: Tobos stores each by its content, and records them in `media.json`, which only it writes. Delete a file from `media/`, and it is out of the deck. Import a file by its path inside `media/`: its default export is its URL.

```svelte
<script lang="ts">
  import cow from '$media/cow.jpg';
</script>

<img src={cow} alt="A cow" />
```

- **Files by a pattern**: `import.meta.glob('$media/cow/*.png')` gives each file it matches, by its specifier (`'$media/cow/ear.png'`), with its URL, in order. `*` matches within a folder's name, and a `**` folder any number of folders (`'$media/cow/**/*.png'`). The pattern is a string literal, or an array of them, and takes no options: the URLs are there at once.

  ```svelte
  <script lang="ts">
    const parts = import.meta.glob('$media/cow/*.png');
    let { part }: { part: string } = $props();
  </script>

  <img src={parts[`$media/cow/${part}.png`]} alt="" />
  ```

- **Tobos checks each**: an import names a file `media.json` lists, and a pattern matches at least one. A file is imported with an import statement, by its default export, so Tobos sees which files each scene shows, and a share link gets only those (see [the share link](#the-share-link)); `import()` can't load one. To TypeScript, an import is a `string`, a glob a `Record<string, string>`.
- **Size media for the stage**: a 4000-pixel scan shown at 800 pixels costs memory on every phone that opens the deck. Tobos notes files over 25 MB.
- **What is on a slide** is the files the scenes import, placed in the outline or not, with everything they import, the master's, and the fonts `tokens.css` links. The master's own files, under `media/master/`, count as on a slide. Only those must be on the server, and a share link gets only those.
- **The deck keeps its media** while its current version uses it: every file a slide shows, and every file uploaded for it, a drop or a push from `media/`, from its upload on, before a version lists it too, and while `media.json` lists it, on a slide or not. Each counts toward its account's fair use then, once however many decks use it. A file taken off counts no more at once, and is kept 30 days, so an undo or an older version pushed again has it; then it is deleted, and older versions that showed it show an empty frame in its place.
- **A file no slide shows** draws the check's warning: keep out of `media/` what the deck won't show. A scene that names a file the server doesn't have is refused until it is uploaded, by a push from `media/` or a drop on the deck's page.
- **Decks from before called `media('cow.jpg')`** from `@tobos/present`. A version pushed then shows as it did; the check refuses each call now, with the line that replaces it.

## Video

A video plays as part of a beat: `playVideo(tl, q('video'))` in the beat's `enter`. The scene's timeline is the clock and the video follows it, so a video keeps the engine's guarantees like any animation.

```svelte
<script module lang="ts">
  import { playVideo, type Beat } from '@tobos/present';

  export const beats: Beat[] = [
    { id: 'cow' },
    {
      id: 'turn',
      enter: (tl, q) => {
        playVideo(tl, q('video'));
        tl.from(q('[data-part=caption]'), { opacity: 0, duration: 0.6 }, '<');
      },
    },
  ];
</script>

<script lang="ts">
  import cowTurns from '$media/cow-turns.webm';
</script>

<video src={cowTurns} muted playsinline preload="auto"></video>
<p data-part="caption">She knows she's being watched.</p>
```

- **Stepping forward plays it** in real time. Going back, jumping or reloading shows the frame for that position at once. A click while it plays lands on its last frame and starts the next beat.
- **Before its beat it shows the clip's first frame**, also while the scene waits mounted ahead; nothing plays out of sight. Above, `cow` shows the first frame and `turn` plays the video.
- **The presenter's view, a render and the PDF show the frame the beat ends on**; a render's film shows frames through it.
- **Options**, `playVideo(tl, target, { from, to, rate, position, sound })`: the clip's start and end in seconds of the video (default: all of it), its speed (default `1`), and where in the beat it starts, as GSAP's position parameter (default: after what the beat has added so far; `'<'` after it means "at the same time as the video"). To play a video over several beats, give each beat a clip: `{ to: 4 }`, then `{ from: 4 }`. `sound: true` plays the video's own sound with it (see [Sound](#sound)); without it, a video is muted.
- **The timeline starts and stops the video.** Write `muted playsinline preload="auto"`, and no `autoplay` or `loop`; don't call `play()` yourself. `playVideo` makes the element inline and preloading if you forget, and muted unless `sound` is set.
- **The engine builds a scene's timeline once its videos know their length**, so `to` defaults to the video's end. A video that can't load is skipped after a few seconds; pass `to` for one that loads late.
- **Encode for jumping:** WebM (VP9) or MP4 (H.264), at the size shown, with a keyframe at least every two seconds (`ffmpeg … -g 60` at 30 fps). A jump decodes from the keyframe before it.

## Sound

A sound plays as part of a beat, as a video does: `playAudio(tl, q('audio'))` in the beat's `enter`. A click or key press steps into the beat, and the sound plays.

```svelte
<script module lang="ts">
  import { playAudio, type Beat } from '@tobos/present';

  export const beats: Beat[] = [
    { id: 'bird' },
    {
      id: 'song',
      enter: (tl, q) => {
        playAudio(tl, q('audio'));
        tl.from(q('[data-part=caption]'), { opacity: 0, duration: 0.6 }, '<');
      },
    },
  ];
</script>

<script lang="ts">
  import blackbird from '$media/blackbird.m4a';
</script>

<audio src={blackbird} preload="auto"></audio><p data-part="caption">A blackbird, at dawn.</p>
```

- **Stepping forward plays it** in real time, and the beat lasts as long as the clip. A click while it plays stops it and starts the next beat. Going back, jumping or reloading is silent, and so is a scene waiting mounted ahead.
- **Options**, `playAudio(tl, target, { from, to, rate, position })`, as for a video.
- **Playing on through beats**: `playAudio(tl, q('audio'), { until: 'outro' })` starts the sound on this beat and lets it play on, while the presenter clicks on, or back, through the beats before `outro`. It fades out over a second when `outro`, or a beat before its own, is shown, or the scene is left; `fade` sets the seconds, `0` stops it at once (iPhone and iPad always stop it at once). The beat it starts in doesn't wait for it, so `to` and `position` don't apply: it plays from `from` to its end, or until then. Only a step forward onto its beat starts it: a jump or a reload into the middle of the range is silent. `until` is a string literal naming a later beat of the same scene; the check refuses any other. A range ends with its scene at the latest.
- **The timeline starts and stops the sound.** Write `<audio src={blackbird} preload="auto">`, without `controls`, `autoplay` or `loop`, and don't call `play()` yourself. Nothing of it shows on stage: where the room needs to know what it hears, say so on the slide, which is also all a PDF shows.
- **A video's own sound**: `playVideo(tl, q('video'), { sound: true })`, by the same rules.
- **One window is heard**: the one someone clicks through, a share link's among them, and, while presenting, the audience window, which plays the presenter's clicks aloud. The presenter's view, other windows that follow the presenter, renders and PDFs are silent, and so is a deck with its animations turned off.
- **A browser lets a page make sound once someone has clicked or pressed a key in it.** Presenting, the click that makes the audience window fullscreen does it. Where a browser refuses all the same, the window says "Click for sound": a click there plays on with sound. A sound waits meanwhile, and a video plays on muted.
- **Encode for the room:** AAC (`.m4a`) or MP3 plays in every browser. Speech at 64–96 kbps mono and music at 128–192 kbps stereo take 0.5 to 1.5 MB a minute, so half an hour of speech stays under the 25 MB Tobos notes. Opus (`.webm`) is smaller still, but older Safari doesn't play it. WAV, AIFF and FLAC are five to ten times the size for nothing a room hears, and Tobos notes those over 1 MB: `ffmpeg -i media/song.wav -c:a aac -b:a 128k media/song.m4a`.

## Polls on phones

A scene may ask the room a poll, which people answer on their phones: a **multiple-choice poll** (`kind: 'choice'`) or an **open-text poll** (`kind: 'text'`). Polls are counted by **session**: one stretch of presenting, one class or one talk. A deck has one **join code**, six letters and digits, for good; its link (`tobosusercontent.com/K7P4XQ`, typed in any case) opens whatever poll the presenter is on, so people scan it once per lecture. `<JoinCode size={480} />` shows it: a QR code, with the link under it in the scene's font. To lay it out another way, `useJoin()` gives its parts: `code` (`K7P4XQ`; six digits for a deck that had its code before December 2026), `link` (as people type it, `tobosusercontent.com/K7P4XQ`), `url` (the full URL the QR code holds) and `qr` (the QR code, black on white, as an image's address: `<img src={join.qr} alt="" />`). It is undefined while the deck has no poll, and on a share link, where `<JoinCode/>` shows nothing at all.

A scene declares at most one poll, as `activity` in its module script (the format's name for a poll), beside its beats:

```svelte
<script module lang="ts">
  import type { Activity, Beat } from '@tobos/present';

  export const beats: Beat[] = [{ id: 'ask' }, { id: 'result' }];
  export const activity: Activity = {
    id: 'used-llm-api',
    kind: 'choice',
    prompt: 'Have you called an LLM API yourself?',
    options: ['Never', 'Once or twice', 'Regularly'],
  };
</script>

<script lang="ts">
  import { useResponses } from '@tobos/present';
  import { Content } from '../master/index.ts';

  let { beat }: { beat: string } = $props();
  const responses = useResponses('used-llm-api');
</script>

<Content>
  <h2>{activity.prompt}</h2>
  {#if beat === 'result'}
    {#each responses.counts as count, i (i)}<p>{count}</p>{/each}
  {/if}
</Content>
```

```ts
export const activity: Activity = {
  id: 'course-wishes',
  kind: 'text',
  prompt: 'Help us make this course great',
  fields: [
    { id: 'amazing', label: 'What would make this course amazing?', multiline: true },
    { id: 'worry', label: 'What worries you about it?', multiline: true, max: 500 },
  ],
};
```

- **When it is open.** While the deck is presented (its audience window is open) and the presenter is on the poll's scene, on any of its beats. So show the result on a later beat of the poll's own scene: the room can still answer while it shows. Nothing else opens or closes one: no buttons, no timers. Moving to another scene closes it, and every phone moves on to the next scene's poll or waits. Stopping presenting closes everything.
- **`activity`** is `export const`, an object literal of string, number and boolean literals and arrays of them, read without running the scene, as beats are. Its `id` is lowercase letters, digits and dashes, unique across the deck's scenes, placed or not: it names the poll's answers, so keep it when you reword the prompt.
- **One question, written once.** The phone shows `prompt`, the slide what the scene draws. So a slide that asks the poll's question draws it from the poll, `{activity.prompt}`, not from a copy (an open-text poll may ask it in a field's `label` instead, which is copied the same way): a copy stays as it was when the prompt is reworded, and the slide goes on asking the old question while the phones ask the new one. A shorter question on the slide is a copy too: reword it whenever you reword the prompt, and what it shows of the options with them.
- **Multiple-choice poll**, `kind: 'choice'`: a `prompt` (up to 200 characters), 2 to 8 different `options` (up to 80 characters each). `reveals`, a beat of its scene that older decks name, is accepted and does nothing.
- **Open-text poll**, `kind: 'text'`: an optional `prompt` (up to 200 characters) and 1 to 5 `fields`, each with an `id` unique in the poll, a `label` (up to 200 characters), optionally `multiline: true`, and `max`, the characters it takes (500 unless set, at most 2000). Its answers are stored and never shown on stage, so it has no `reveals`.
- **On a phone** there is no account, name or cookie. A phone answers each poll once per session; a draft of an open-text answer survives a reload. A phone makes an id for the session when it first answers, and forgets it, with its drafts, when the next session starts or 3 hours after the page was last open.
- **Results**: `useResponses(id)` gives `joined` (the most phones that had the link open at once during this session, and never fewer than answered), `answered` (those that answered this poll), and for multiple choice `counts`, one number per option in the order declared (open text's is empty). They count from the start of the session. A reload or a dropped connection carries the session on; it ends when the presenter stops presenting (presenting again within two minutes carries it on), or after an hour without the presenter. **New session** in the presenter's view starts the next session at once, so a rehearsal's or the last class's answers don't show. The audience and presenter windows get results as they come in, and so does the preview on the deck's page; renders and PDFs show zeros. An open-text poll's text never reaches the viewer, only how many answered.
- **Results are live data**, which the position can't recreate (like video): going back to a result beat shows the counts as they are now. Show them in the markup, from `useResponses`; a beat's `enter` can animate them in, but not their values. The engine fetches them for the scene, which still can't use the network.
- **Afterwards**, the deck's page keeps each session's answers, to read and to download as one CSV per session.

## The share link

The share link (turned on on the deck's page) shows the deck to anyone with the link, without an account, to click through and download as a PDF, one page per scene at its last beat; it always shows the latest version. The deck's members download the same PDF from the page, shared or not. A share never opens a room: a scene with a poll is left out of it, as is a hidden scene, and a chapter left with no scene goes too. So a scene that shows the join code next to other content still works shared: `<JoinCode/>` draws nothing there, and `useJoin()` is undefined.

A share gets only what the scenes it shows use, and so does a member who may only view the deck: those scenes' code and everything it imports, the master's among it, the files of `media/` it imports, and the fonts `tokens.css` links. Nothing else of the deck reaches it. This goes by file: a scene that imports a component gets every file the component imports; a glob, every file it matches (`import.meta.glob('$media/**')` matches them all); a module that re-exports others (`lib/index.ts`), all of them. So import a poll's own components directly, not through such a module. A file Tobos doesn't see a scene use, such as a `media/<hash>` address written out, is missing on a share rather than shown.

## Checks

Tobos checks every version before it lands, and refuses one that fails. It checks `deck.json`, that every scene, placed or not, compiles, the beats, the imports (each file a deck imports of its own is there, and exports every name imported from it), the media references, and that each scene renders one component as its root. Each problem is `{ file, line, column, rule, message, severity }`. Errors refuse the version; warnings don't, but each one is a reason the deck may misbehave on stage. Tobos stops a check that takes more than a minute or a gigabyte of memory, and refuses the version with the rule `check`; any real deck checks in seconds.

| Rule                                                           | Severity         | What it catches                                                                                                                                                                                 |
| -------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deck-json`, `scenes`, `beats`, `activity`, `imports`, `media` | error            | the structure above; a component in `scenes/` is a `scenes` warning                                                                                                                             |
| `svelte/…`                                                     | error or warning | the Svelte compiler's own errors and warnings                                                                                                                                                   |
| `scenes/root`                                                  | warning          | a scene whose root isn't one component of the deck's own, usually a layout from the master                                                                                                      |
| `network`                                                      | error            | `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, and media or CSS `url()` loaded from another site: the viewer blocks all of them                                                         |
| `compile`                                                      | error            | a `.json` module that isn't valid JSON, or a module whose imports can't be read                                                                                                                 |
| `media`                                                        | warning          | files `media.json` lists that no slide shows, which count toward fair use once uploaded (see [Media](#media))                                                                                   |
| `media-json`                                                   | error            | `media.json` that isn't the record Tobos keeps: a name, its hash, size and type                                                                                                                 |
| `dependencies`                                                 | error            | a package in `deck.json`'s `dependencies` that npm can't supply or that won't bundle for the browser, or packages over the limits (npm packages, above)                                         |
| `motion/timer`                                                 | warning          | `setTimeout`, `setInterval`, `requestAnimationFrame`: they run on their own clock, which the position can't recreate                                                                            |
| `motion/on-mount`                                              | warning          | GSAP animation started in `onMount`, which plays even when the scene is mounted ahead, out of sight                                                                                             |
| `motion/loop`                                                  | warning          | `repeat: -1` and CSS animations that run for ever: a beat's `loop` repeats one round instead (see [Loops](#loops))                                                                              |
| `theme/colour`, `theme/font`                                   | warning          | in a deck that follows a theme, a colour or font family written by hand where `master/tokens.css` has tokens for it, each named once a file (see [The master](#the-master))                     |
| `theme/size`, `theme/spacing`                                  | warning          | the same for type sizes (`font-size`, the `font` shorthand, `style:font-size` and GSAP's `fontSize`, in px or rem) and spacings (margin, padding, gap, inset in px or rem), counted once a file |

The viewer keeps a connection open to follow new versions, so a browser test that waits for the network to go idle never finishes; wait for the page's `load` event instead.

## The master

`master/` is the deck's slide master, and the deck's own code: a new deck gets a copy of its theme's master (see [Themes](#themes)), and nothing outside the deck changes it without its owner. Scenes import its layouts and components from `../master/index.ts`, and `master/GUIDE.md` says what it has and how to use it. How a master is made, and what of it Tobos reads, is in the guide to themes and masters, THEMES.md (in a chat, the guide's topic `themes`): read it before you change one.

- `master/tokens.css` is the deck's one stylesheet, linked on every page that shows the deck. Its `url()`s name files in `media/`, relative to `master/`: `src: url(../media/master/fonts/brand.woff2)`. Nothing else in the deck may be a stylesheet; a component's own CSS goes in its `<style>` block.
- A file the master's components show, such as a logo, is media: `import logo from '$media/master/logo.svg'`.
- Where `tokens.css` names a value on `:root`, write the token, `var(--…)`, rather than the value: a token changes when the theme does, a value written by hand stays as it is. Deviating is allowed, and named: in a deck that follows a theme (it has `theme.json`), the check warns where the deck's own files write a colour, a font, a type size or a spacing by hand, in a `<style>`, a `style` attribute or `style:` directive, or SVG's `fill`, `stroke` or `font-family` (`theme/…`, under Checks), and never refuses it. Its own files are its scenes, `lib/`, and each master file it changed or added since `theme.json` recorded it; a master file kept as the theme had it is the theme's, and one kept as the deck brought it from another workspace's theme isn't warned about either.
- Change the master when the deck needs something it doesn't have, and write the change down in `master/GUIDE.md`.

## Themes

A deck's look comes from a **theme**: a deck with a mark, listed under Themes, which other decks follow and which is never presented. Every deck that isn't a theme follows exactly one; a theme follows nothing.

- **A new deck follows a theme**, the person's default unless `new` names another with `theme`, by its name or id. It gets a copy of the theme's design at its newest published version: `master/`, the media in `media/master/`, and the `dependencies` the master imports. And the first scene of the theme's outline, the slide it starts with, with the deck's own files, the media and the `dependencies` that scene imports; nothing else of its scenes or `lib/`, so a master imports neither: it keeps to its own files and packages.
- **The deck holds all of it**, so building, presenting, the PDF and the share link never read the theme. `theme.json` records which theme, which version, and the hash of each design file the deck took, so the deck's own changes are told from the theme's: only Tobos writes it.
- **Every account has its own Tobos blank**, its default theme, a copy made the first time the account needs one: a white page, with one layout, `Blank`. Its owner changes it like any theme, and Tobos never changes it after. An account whose default was its own Tobos standard, the full house style, keeps it as its default once changed; one still as Tobos made it goes to the trash for a Tobos blank, and the decks on it keep their master.
- **A deck follows only a theme of its own workspace.** From one of another, as one someone shared, a new deck gets the design and follows its own workspace's default theme: no update of the other is offered, and the answer says so. The design is then the deck's own, so a later `follow`, of any theme, keeps its `master/` files as it keeps every change of the deck: for a newer design, make a new deck. Only media in `media/master/` and packages that were the same in the default theme still take that theme's newer ones. A `follow` of another workspace's theme does the same to the deck it is written on. A deck that follows another workspace's theme from before keeps it, without updates (`follows.state` is `elsewhere`).
- **To start from a deck's own design, make a theme of it**: `new` with `themeFrom`, the deck's id, and the theme's name as its title. The theme gets a copy of the deck's design, its scenes and its outline, and its first version is published, "Made from" the deck. The deck, if it is the person's and in the same workspace, then follows the theme. Trim the theme's scenes to one per layout and component, with sample content, so its page shows its design, the first the slide a new deck starts with. When you add or change a layout, add or change its scene too.
- **A theme's changes reach its decks only once published**: a `write` to the theme with `publish`, a one-line note of what changed ("New logo, and a warmer accent"), publishes the version it lands, or the theme's latest if it carries no files. A version is published once; there is no recall, and a mistake is fixed by publishing again. Each deck that follows the theme is then offered the newest version, with the notes of every version published since its own, and only its owner accepts it.
- **A deck follows a newer version, or another theme, by a `write` with `follow`**: `{ "theme": its name or id, "version"?: a version it published }`, its newest unless named, on the deck's latest version as `base`. Tobos merges the theme's design into the deck's file by file, by `theme.json`: a file the deck left as the theme had it takes the theme's new one; a file the deck changed, or deleted, stays as the deck has it, whatever the theme did; a file new in the theme is added, unless the deck has its own at that path, which it keeps; a file gone from the theme goes, unless a scene still uses it. The deck's own files in the same `write` land on top, so a scene the new version breaks is fixed in the same version. Following never changes the outline. With `dry`, it is a preview: checked, and kept for the deck's owner to `read` and `render` by its `rev` until the deck's next version, or a day at most; a follow that changes nothing makes none. Accepting the comparison is the same `write` with the `version` and `outline` the preview answered in `followed`: refused if either moved on since. The same write goes back to an earlier version, or moves the deck to another theme.
- **`from`**, the id of a deck, still works for this release, with a warning: the new deck follows that deck's theme. Then it goes. Use `theme`.
- **Its people**: a theme is shared with people who "Can use" it (start decks from it) or "Can edit" it (change it, and publish it). Free keeps 5 themes and Pro 10, apart from the decks.
- To use another deck's scenes too, read them and write them like any file.
