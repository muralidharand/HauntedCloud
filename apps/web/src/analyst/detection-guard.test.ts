import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('analyst code does not decide detection', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  const files = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f));
  it('never imports the mapping tables or the detection functions, and has no kind to log source mapping', () => {
    for (const file of files) {
      const code = readFileSync(`${dir}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(code, file).not.toMatch(/MAPPING_ROWS|ALERT_ROWS|analyzeDetection|pathDetection|stepLogged|mappingRowFor|collapseEdges/);
      expect(code, file).not.toMatch(/['"]network['"]\s*:\s*['"](vpc-flow|cloudtrail)/);
    }
  });
});
