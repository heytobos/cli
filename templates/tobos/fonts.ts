/**
 * Copy the typefaces of tobos.ai (all SIL Open Font License, licences included), or the one family
 * named, into media/master/fonts/ of the template it runs in, and record them in its media.json,
 * as Tobos does for what a write puts into media/.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MediaJson } from '@tobos/deck';

const family = process.argv[2] ?? '';
const source = dirname(fileURLToPath(import.meta.resolve('@tobos/site/fonts.css')));
const files = readdirSync(source)
  .filter((file) => /\.(woff2|txt)$/.test(file) && file.includes(family))
  .sort((a, b) => a.localeCompare(b));
mkdirSync('media/master/fonts', { recursive: true });
const media: MediaJson = {};
for (const file of files) {
  const target = join('media/master/fonts', file);
  copyFileSync(join(source, file), target);
  media[`master/fonts/${file}`] = {
    hash: createHash('sha256').update(readFileSync(target)).digest('hex'),
    size: statSync(target).size,
    type: file.endsWith('.txt') ? 'text/plain' : 'font/woff2',
  };
}
writeFileSync('media.json', JSON.stringify(media, null, 2) + '\n');
console.log(`fonts: ${files.length} files`);
