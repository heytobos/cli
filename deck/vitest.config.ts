import { defineConfig } from 'vitest/config';

// Several tests build decks with the Svelte compiler, which exceeds Vitest's 5 s default on a busy
// or two-core runner.
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
