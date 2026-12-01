import type { Activity, Manifest } from './types.ts';

/** A field's limit when the scene sets none, in characters. */
export const TEXT_MAX = 500;

/**
 * The activity the room may answer while the deck is presented at a position: the scene's, on
 * every beat of it. A poll's `reveals` beat closes nothing: a teacher who goes on to the result
 * before the room has answered loses no answer, and a phone that answered can't change it on
 * seeing the result (its first answer counts). The one rule for what is open.
 */
export function openActivity(
  manifest: Manifest,
  at: { scene: string; beat: string },
): Activity | undefined {
  for (const chapter of manifest.chapters)
    for (const scene of chapter.scenes) {
      if (scene.id !== at.scene) continue;
      return scene.beats.includes(at.beat) ? scene.activity : undefined;
    }
  return undefined;
}

/** Every activity in the deck, in the order of its scenes. */
export function activitiesOf(manifest: Pick<Manifest, 'chapters'>): Activity[] {
  return manifest.chapters.flatMap((c) =>
    c.scenes.flatMap((s) => (s.activity ? [s.activity] : [])),
  );
}
