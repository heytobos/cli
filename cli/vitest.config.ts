import { defineConfig } from 'vitest/config';

// Several CLI tests start multiple `node main.ts` subprocesses, which exceeds Vitest's 5 s default
// on a busy or two-core runner (TOB-658).
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
