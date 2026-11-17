import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { asciiOf } from '../testing/ascii';
import { houseInput } from '../testing/helpers';
import { buildMaze } from './layout';

/** Writes the ASCII view of each house to .agents/tasks/maze-ascii/<house>.txt (review aid; always passes). */
describe('ascii views of the houses', () => {
  const dir = fileURLToPath(new URL('../../../../../.agents/tasks/maze-ascii/', import.meta.url));
  it.each(['manor', 'asylum', 'possessed-lab'] as const)('%s', (id) => {
    const text = asciiOf(buildMaze(houseInput(id)));
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}${id}.txt`, text);
    expect(text.length).toBeGreaterThan(10);
  });
});
