import { describe, expect, it } from 'vitest';
import { openActivity, type Manifest } from '../src/index.ts';

const manifest: Manifest = {
  format: 1,
  title: 'Lecture',
  chapters: [
    {
      id: 'one',
      title: 'One',
      scenes: [
        {
          id: 'poll',
          title: 'Poll',
          beats: ['ask'],
          module: '@deck/scenes/poll.svelte',
          activity: {
            id: 'used-llm-api',
            kind: 'choice',
            prompt: 'Have you?',
            options: ['Yes', 'No'],
          },
        },
      ],
    },
  ],
  imports: {},
  media: {},
  dependencies: {},
  packages: {},
  uses: { modules: {}, styles: [] },
};

const at = (scene: string, beat: string) => openActivity(manifest, { scene, beat });

describe('openActivity', () => {
  it('is nothing at a position the manifest does not have', () => {
    expect(at('gone', 'ask')).toBeUndefined();
    expect(at('poll', 'gone')).toBeUndefined();
  });
});
