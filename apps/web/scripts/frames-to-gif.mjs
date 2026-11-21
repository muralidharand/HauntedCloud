// Joins captured PNG frames (docs/media/frames-<name>/NNNN.png, with a times.json of capture times in ms) into docs/media/<name>.gif.
// Dev tool for the review recordings; uses the sharp that Next.js already installs. Usage: node apps/web/scripts/frames-to-gif.mjs <name> [width]
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(path.resolve('apps/web/package.json'));
const sharp = require('sharp');
const name = process.argv[2];
const width = Number(process.argv[3] ?? 640);
const dir = path.resolve('docs/media', `frames-${name}`);
const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
const times = JSON.parse(readFileSync(path.join(dir, 'times.json'), 'utf8'));
const frames = await Promise.all(files.map((f) => sharp(path.join(dir, f)).resize({ width }).png().toBuffer()));
const delay = times.map((t, i) => Math.max(40, Math.min(1500, Math.round((times[i + 1] ?? t + 400) - t))));
await sharp(frames, { join: { animated: true } })
  .gif({ delay, loop: 0, colours: 96, effort: 7, dither: 0.6 })
  .toFile(path.resolve('docs/media', `${name}.gif`));
rmSync(dir, { recursive: true });
console.log(`${name}.gif: ${frames.length} frames`);
