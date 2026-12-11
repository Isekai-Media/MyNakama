// node scripts/film/labels.mjs <name>.timeline.json [...]: writes each video's animation list beside it
// (<name>.animations.txt, lib/labels.mjs), for a take filmed before the harness wrote one itself.
import { resolve } from 'node:path';
import { writeLabels } from './lib/labels.mjs';

const files = process.argv.slice(2);
if (!files.length) { process.stderr.write('usage: node scripts/film/labels.mjs <name>.timeline.json [...]\n'); process.exitCode = 1; }
for (const f of files) process.stdout.write(`wrote ${writeLabels(resolve(f))}\n`);
