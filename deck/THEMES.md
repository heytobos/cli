# Themes and masters

A deck's look lives in its `master/`, copied from the theme it follows. A theme is a design system for decks: what repeats from slide to slide lives in its master, so a slide holds only its content, and a version the theme publishes reaches every deck that follows it. Read this before you change a master, a deck's own or a theme's. The format's part on themes has how following and publishing work.

## The files

Tobos reads only what is marked **read**. Everything else is the theme's own way of arranging itself: name and split it as the design needs.

- **`master/`**, read: the master. A new deck copies it, with `media/master/` and the npm packages the master imports, and following a newer version merges it file by file. Of the theme's `scenes/` and `lib/`, a new deck gets only its first scene and what that scene imports, once, and following never brings them; so the master imports only its own files and packages.
- **`master/tokens.css`**, read: the one stylesheet, linked on every page of the deck. It holds the fonts' `@font-face`, and the tokens as CSS variables on `:root`. In a deck that follows a theme, the check warns where a slide writes by hand a value of a kind the tokens name: any colour; a font family, under a name with `font`, `family` or `face`; a type size, under a name with `size`; a spacing, under a name with `space`, `gap`, `margin`, `padding`, `inset` or `gutter`.
- **`master/GUIDE.md`**, read: how an agent uses the master, which it reads before anything else of it. Say how to use what the master has; the files say what it is.
- **`master/index.ts`**: what scenes import, `import { Title } from '../master/index.ts'`.
- **`master/layouts/`**: the components a scene renders as its root.
- **`master/components/`**: what scenes put inside a layout.
- **`media/master/`**: the master's own media, its fonts with their licences, a logo.
- **The theme's scenes**, read: its page shows them, and the first in its outline is the slide every new deck starts with, with the files, media and packages it imports.

Every scene, on any theme, renders one component as its root, with the slide inside it: the check warns about one that doesn't.

## The guides: L

The viewer's one hook for a master: while L is on, it shows every element with the class `tobos-guides-layer`, which is hidden otherwise. A master draws its grid, its margins or anything else to align by into such an element, over the stage, and nothing holds a slide to it. Tobos blank's `Blank` lays `components/Guides.svelte` over each slide, which draws the columns and margins of `grid.ts`.

## Building a design system

1. **Tokens first.** Colours by their role (`--paper`, `--ink`, `--accent`), the font stacks, a type scale and a spacing scale, each named for what it is for, not for its value: `--size-headline`, not `--size-96`. A slide that writes `var(--accent)` changes with the theme; one that writes `#0055ff` stays as it is.
2. **Fonts the theme ships**, in `media/master/fonts/` with their licences, so every screen and the PDF show the same type.
3. **Layouts for the kinds of slide that recur**: a title, a section divider, content, a full-bleed image. Each fills the stage, paints its background and takes the slide's content as children, in regions marked `data-region` so beats can find them. A change to a layout reaches every slide on it.
4. **Components for what a second slide would repeat**: a statistic, a quote, a chart's frame. Props for what changes from slide to slide, tokens for how it looks.
5. **Motion as presets.** Durations and easings in one module that beats spread into GSAP, `{ ...motion.enter, y: 24 }`: the deck moves with one feel, and a new curve reaches it with the theme.
6. **The guide says how to use all of it**: each layout with its props and regions, each component, each token and what it is for, the presets, and the theme's taste as plain rules with their reasons ("one accent per slide: it marks what matters now"). The check holds slides to none of it.
7. **Scenes that show it off**: one per layout and component, with content that looks real, each placed in the outline. First comes the slide a new deck should start with, usually the title.

## Changing a theme

- A change reaches a deck's slides only through what they take from the master: tokens they write as `var(…)`, the layouts and components they render, the presets their beats use.
- Add rather than rename. Following removes a file the theme dropped unless a scene still uses it, and a renamed export breaks the scenes that import the old name, which the check names when the deck follows.
- Render the theme's scenes and run the check before you ask to publish: one question, with a one-line note of what changed.
