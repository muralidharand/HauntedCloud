import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { goldenCases, GOLDEN_DIR, HOUSES, houseTf, housePlan } from './golden/cases';

/** Every string the plan marks sensitive (`sensitive_values` true leaves), by walking values and mask together. */
function sensitiveValues(value: unknown, mask: unknown, out: Set<string>): void {
  if (mask === true) {
    if (typeof value === 'string') out.add(value);
    else if (value !== null && typeof value === 'object') JSON.stringify(value).split(/["\\]/).forEach((s) => out.add(s));
    return;
  }
  if (Array.isArray(mask) && Array.isArray(value)) mask.forEach((m, i) => sensitiveValues(value[i], m, out));
  else if (mask !== null && typeof mask === 'object' && value !== null && typeof value === 'object') {
    for (const [k, m] of Object.entries(mask)) sensitiveValues((value as Record<string, unknown>)[k], m, out);
  }
}

function secretsOf(house: string): string[] {
  const secrets = new Set<string>();
  const plan = JSON.parse(housePlan(house).text) as {
    planned_values?: { root_module?: { resources?: Array<{ values?: unknown; sensitive_values?: unknown }> } };
    resource_changes?: Array<{ change?: { after?: unknown; after_sensitive?: unknown } }>;
  };
  for (const r of plan.planned_values?.root_module?.resources ?? []) sensitiveValues(r.values, r.sensitive_values, secrets);
  for (const rc of plan.resource_changes ?? []) sensitiveValues(rc.change?.after, rc.change?.after_sensitive, secrets);
  // The fake keys and secret strings written in the Terraform source and the plan.
  const text = `${houseTf(house)[0]?.text ?? ''}\n${housePlan(house).text}`;
  for (const m of text.matchAll(/\bAKIA[A-Z0-9]{16}\b/g)) secrets.add(m[0]);
  for (const m of text.matchAll(/(?:secret_string|secret_key|access_key|password)\s*=\s*"([^"]+)"/g)) secrets.add(m[1] as string);
  for (const m of text.matchAll(/"(?:secret_string|secret_key|access_key|password)"\s*:\s*"([^"]+)"/g)) secrets.add(m[1] as string);
  return [...secrets].filter((s) => s.length >= 8);
}

const allSecrets = [...new Set(HOUSES.flatMap(secretsOf))];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (!name.endsWith('.ts')) yield p;
  }
}

describe('no secret values in any output', () => {
  it('finds the fake secrets to look for (the check is not vacuous)', () => {
    expect(allSecrets).toContain('AKIAEXAMPLEHAUNTED01');
    expect(allSecrets).toContain('EXAMPLE-NOT-A-REAL-PASSWORD');
    expect(allSecrets).toContain('EXAMPLE-PARTNER-KEY-NOT-REAL');
  });

  it('is absent from the output of every case (all formats, with and without --tf, scan and diff)', () => {
    for (const c of goldenCases()) {
      for (const secret of allSecrets) {
        expect(c.stdout.includes(secret), `${c.path} contains a secret value`).toBe(false);
        expect(c.stderr.includes(secret), `${c.path} (stderr) contains a secret value`).toBe(false);
      }
    }
  });

  it('is absent from every golden file on disk', () => {
    let files = 0;
    for (const file of walk(GOLDEN_DIR)) {
      files++;
      const text = readFileSync(file, 'utf8');
      for (const secret of allSecrets) expect(text.includes(secret), `${file} contains a secret value`).toBe(false);
      expect(/\bAKIA[A-Z0-9]{16}\b/.test(text), `${file} contains an access key id`).toBe(false);
    }
    expect(files).toBeGreaterThanOrEqual(48);
  });
});
