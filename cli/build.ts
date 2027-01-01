/** Bundle the CLI, with the skills it installs. */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import * as esbuild from 'esbuild';
import { readSkills } from './src/skill.ts';

const pkg = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8'));
await esbuild.build({
  entryPoints: { cli: 'src/main.ts' },
  outdir: 'dist',
  splitting: true,
  chunkNames: '[name]-[hash]',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['playwright-core'],
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __tobosRequire } from 'node:module';\nconst require = __tobosRequire(import.meta.url);",
  },
  define: {
    TOBOS_VERSION: JSON.stringify(pkg.version),
    TOBOS_SKILLS: JSON.stringify(
      readSkills(new URL('../agent-pack/skills/', import.meta.url).pathname),
    ),
  },
  legalComments: 'none',
  logLevel: 'warning',
});
// What `tobos` runs: it turns on Node's compile cache before the CLI loads, a third of its start.
// Node before 22.1 has no such cache.
writeFileSync(
  'dist/tobos.js',
  "#!/usr/bin/env node\nimport module from 'node:module';\nmodule.enableCompileCache?.();\nawait import('./cli.js');\n",
);
chmodSync('dist/tobos.js', 0o755);
console.log('dist/tobos.js, dist/cli.js');
