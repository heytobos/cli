/** A runtime stylesheet, its `@import`s of @tobos/site bundled in, its faces left to the runtime's fonts/. */
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = dirname(fileURLToPath(import.meta.url));

export async function bundledCss(entry: string, minify = false): Promise<string> {
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    outdir: 'out',
    external: ['./fonts/*'],
    minify,
    absWorkingDir: root,
    logLevel: 'warning',
    legalComments: 'none',
  });
  return result.outputFiles[0]!.text;
}
