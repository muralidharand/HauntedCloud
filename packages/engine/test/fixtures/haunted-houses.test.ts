// Fixture consistency test: the four files of each haunted house must agree.
// No engine code, no Terraform, no network. See .kiro/specs/haunted-houses/requirements.md (Requirement 7).
import Ajv2020 from 'ajv/dist/2020.js';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  HOUSES,
  WARNING,
  addressOf,
  at,
  checkAnswerKey,
  cmp,
  hitsAll,
  minimumHittingSets,
  planAddresses,
  readHouse,
  readSchema,
  resourcesWithSensitiveTags,
  secretHits,
  tfAddresses,
  type AnswerKey,
} from './helpers.js';

const validateSchema = new Ajv2020({ allErrors: true, strict: true, strictTuples: false }).compile(readSchema());

describe.each(HOUSES)('haunted house: %s', (name) => {
  const house = readHouse(name);
  const tfSet = tfAddresses(house.mainTf);
  const addresses = new Set(tfSet);

  describe('main.tf', () => {
    it('starts with the warning header', () => {
      expect(house.mainTf.split('\n').slice(0, 12).join('\n')).toContain(WARNING);
    });

    it('pins Terraform and the AWS provider and uses the fake-credential provider block', () => {
      expect(house.mainTf).toMatch(/required_version\s*=\s*"[^"]+"/);
      expect(house.mainTf).toMatch(/version\s*=\s*"=\s*\d+\.\d+\.\d+"/);
      for (const line of [
        /region\s*=\s*"us-east-1"/,
        /access_key\s*=\s*"AKIAEXAMPLEHAUNTED01"/,
        /secret_key\s*=\s*"fake"/,
        /skip_credentials_validation\s*=\s*true/,
        /skip_requesting_account_id\s*=\s*true/,
        /skip_metadata_api_check\s*=\s*true/,
      ]) {
        expect(house.mainTf).toMatch(line);
      }
    });

    it('has no provisioners, modules or data sources', () => {
      expect(house.mainTf).not.toMatch(/provisioner|local-exec|remote-exec/);
      expect(house.mainTf).not.toMatch(/^\s*module\s+"/m);
      expect(house.mainTf).not.toMatch(/^\s*data\s+"/m);
    });

    it('uses EXAMPLE- values for passwords and secret strings, each defined once', () => {
      const values = [...house.mainTf.matchAll(/\b(?:password|secret_string)\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
      for (const v of values) expect(v?.startsWith('EXAMPLE-')).toBe(true);
      expect(new Set(values).size).toBe(values.length);
    });

    it('contains no real-looking secrets in any file', () => {
      for (const text of [house.mainTf, house.readme, house.expectedText, JSON.stringify(house.plan)]) {
        expect(secretHits(text)).toEqual([]);
      }
    });
  });

  describe('plan.json', () => {
    it('has the terraform show -json top-level keys and no timestamp', () => {
      for (const k of ['format_version', 'terraform_version', 'planned_values', 'resource_changes', 'configuration']) {
        expect(house.plan).toHaveProperty(k);
      }
      expect(house.plan).not.toHaveProperty('timestamp');
    });

    it('lists exactly the resources of main.tf in planned_values, resource_changes and configuration', () => {
      const sets = planAddresses(house.plan);
      expect(sets.planned).toEqual(tfSet);
      expect(sets.changes).toEqual(tfSet);
      expect(sets.configuration).toEqual(tfSet);
    });

    it('only creates resources', () => {
      for (const r of house.plan.resource_changes) expect(r.change.actions).toEqual(['create']);
    });

    it('marks only the intended crown jewels with sensitive tags', () => {
      const jewelAddresses = house.expected.crownJewels.map((n) => addressOf(n) as string).sort(cmp);
      expect(resourcesWithSensitiveTags(house.plan)).toEqual(jewelAddresses);
    });
  });

  describe('expected.json', () => {
    it('validates against expected.schema.json', () => {
      const ok = validateSchema(house.expected);
      expect(validateSchema.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    it('is pretty-printed with 2 spaces and a trailing newline', () => {
      expect(house.expectedText).toBe(JSON.stringify(house.expected, null, 2) + '\n');
    });

    it('names the right house and difficulty', () => {
      const difficulty = { manor: 'easy', asylum: 'medium', 'possessed-lab': 'hard' }[name];
      expect(house.expected.house).toBe(name);
      expect(house.expected.difficulty).toBe(difficulty);
    });

    it('passes every rule the schema cannot express', () => {
      expect(checkAnswerKey(house.expected, { addresses })).toEqual([]);
    });
  });

  describe('README.md', () => {
    it('starts with the warning', () => {
      expect(house.readme.split('\n').slice(0, 6).join('\n')).toContain(WARNING);
    });

    it('has a Counts line equal to the answer key', () => {
      const m = house.readme.match(/^Counts: (\d+) entry points, (\d+) crown jewels, (\d+) paths$/m);
      expect(m).not.toBeNull();
      expect(Number(m?.[1])).toBe(house.expected.entryPoints.length);
      expect(Number(m?.[2])).toBe(house.expected.crownJewels.length);
      expect(Number(m?.[3])).toBe(house.expected.attackPaths.length);
    });

    it('names every resource address used in the answer key', () => {
      const used = new Set(
        [
          ...house.expected.entryPoints.map((e) => e.node),
          ...house.expected.crownJewels,
          ...house.expected.attackPaths.flatMap((p) => p.nodes),
        ]
          .map(addressOf)
          .filter((a): a is string => a !== undefined),
      );
      for (const a of used) expect(house.readme, `README should mention ${a}`).toContain(a);
    });

    it('has a plan.json provenance section', () => {
      expect(house.readme).toMatch(/^## plan\.json provenance$/m);
    });

    it('does not use Halloween names in expected.json', () => {
      expect(house.expectedText).not.toMatch(/haunted door|ghost|pumpkin|cursed|skeleton|fog/i);
    });
  });
});

describe('house-specific expectations', () => {
  const asylum = readHouse('asylum').expected;
  const lab = readHouse('possessed-lab').expected;
  const manor = readHouse('manor').expected;

  it('manor: 1 entry point, 1 crown jewel, 1 path of 3 hops, read edge is the choke point', () => {
    expect(manor.entryPoints).toHaveLength(1);
    expect(manor.crownJewels).toEqual(['data:aws_s3_bucket.customers']);
    expect(manor.attackPaths).toHaveLength(1);
    expect(at(manor.attackPaths, 0).edgeKinds).toHaveLength(3);
    expect(at(manor.chokePoints, 0).kind).toBe('read');
    expect(manor.minimalFixSet).toHaveLength(1);
  });

  it('asylum: 1 entry point, 2 jewels, 2 paths, every all-path edge listed, pass-role first and alone', () => {
    expect(asylum.entryPoints).toEqual([{ node: 'entry:aws_lambda_function_url.api', edgeKind: 'invoke' }]);
    expect(asylum.crownJewels).toHaveLength(2);
    expect(asylum.attackPaths).toHaveLength(2);
    const all = asylum.chokePoints.filter((c) => c.closesPaths.length === 2);
    expect(all).toHaveLength(5);
    expect(at(asylum.chokePoints, 0).kind).toBe('pass-role');
    expect(at(asylum.chokePoints, 0).closesPaths).toEqual(['P1', 'P2']);
    expect(asylum.minimalFixSet.map((e) => e.kind)).toEqual(['pass-role']);
    expect(asylum.attackPaths.some((p) => p.edgeKinds.includes('credential'))).toBe(true);
    // The admin role has no direct read edge to the database (IAM database authentication is off).
    expect(asylum.attackPaths.some((p) => p.nodes.at(-2) === 'identity:aws_iam_role.admin' && p.nodes.at(-1) === 'data:aws_db_instance.customers')).toBe(false);
  });

  it('possessed-lab: 3 entry points, 4 jewels, >= 5 paths across AI, workload and identity, no single fix', () => {
    expect(lab.entryPoints.map((e) => e.edgeKind).sort(cmp)).toEqual(['assume', 'invoke', 'network']);
    expect(lab.crownJewels).toHaveLength(4);
    expect(lab.attackPaths.length).toBeGreaterThanOrEqual(5);
    const through = (prefix: string) => lab.attackPaths.some((p) => p.nodes.some((n) => n.startsWith(prefix)));
    expect(through('ai:')).toBe(true);
    expect(through('compute:aws_ecs_service')).toBe(true);
    expect(through('identity:aws_iam_role.ci_deploy')).toBe(true);
    expect(lab.minimalFixSet.length).toBeGreaterThan(1);
    // The OIDC trust is an assume edge from the internet, never a network edge.
    const oidc = lab.attackPaths.find((p) => p.nodes[1] === 'identity:aws_iam_role.ci_deploy');
    expect(oidc?.edgeKinds[0]).toBe('assume');
    // The chatbot is invoke then prompt.
    const chat = lab.attackPaths.find((p) => p.nodes[1] === 'entry:aws_api_gateway_rest_api.chat');
    expect(chat?.edgeKinds.slice(0, 2)).toEqual(['invoke', 'prompt']);
  });

  it('possessed-lab: the plan keeps the wildcard sub condition and no guardrail, GuardDuty or decoys', () => {
    const plan = readHouse('possessed-lab').plan;
    const trust = plan.resource_changes.find((r) => r.address === 'aws_iam_role.ci_deploy')?.change.after
      ?.assume_role_policy as string;
    expect(trust).toContain('token.actions.githubusercontent.com:sub');
    expect(trust).toContain('repo:*');
    const types = plan.resource_changes.map((r) => r.type);
    expect(types).not.toContain('aws_guardduty_detector');
    expect(types).not.toContain('aws_bedrock_guardrail');
  });
});

describe('answer key checks catch broken keys', () => {
  const house = readHouse('possessed-lab');
  const addresses = new Set(tfAddresses(house.mainTf));
  const fresh = () => structuredClone(house.expected) as AnswerKey;

  it('accepts the real key', () => {
    expect(checkAnswerKey(fresh(), { addresses })).toEqual([]);
  });

  it('rejects out-of-order paths', () => {
    const k = fresh();
    k.attackPaths = [at(k.attackPaths, 0), at(k.attackPaths, 2), at(k.attackPaths, 1), ...k.attackPaths.slice(3)];
    expect(checkAnswerKey(k, { addresses }).length).toBeGreaterThan(0);
  });

  it('rejects a path that does not end at a crown jewel', () => {
    const k = fresh();
    k.crownJewels = k.crownJewels.filter((j) => j !== 'data:aws_s3_bucket.tf_state');
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('P1'))).toBe(true);
  });

  it('rejects a missing choke point', () => {
    const k = fresh();
    k.chokePoints.pop();
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('chokePoints'))).toBe(true);
  });

  it('rejects a minimal fix set that does not close every path', () => {
    const k = fresh();
    k.minimalFixSet.pop();
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('minimalFixSet'))).toBe(true);
  });

  it('rejects a non-minimal fix set (an extra edge costs more)', () => {
    const k = fresh();
    k.minimalFixSet = [...k.minimalFixSet, at(k.chokePoints, 2)].sort((a, b) =>
      cmp(`${a.from}>${a.to}>${a.kind}`, `${b.from}>${b.to}>${b.kind}`),
    );
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('cheapest'))).toBe(true);
  });

  it('rejects a fix set swapped for the dearest choke point', () => {
    const k = fresh();
    const dearest = [...k.chokePoints].sort((a, b) => b.fixCost - a.fixCost)[0]!;
    k.minimalFixSet = [dearest];
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('minimalFixSet'))).toBe(true);
  });

  it('rejects a fix set that cuts required access', () => {
    const k = fresh();
    k.requiredAccess = k.minimalFixSet.map((e) => ({ from: e.from, to: e.to, kind: e.kind }));
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('required access'))).toBe(true);
  });

  it('rejects a node whose address is not in the plan', () => {
    const k = fresh();
    k.crownJewels = [...k.crownJewels, 'data:aws_s3_bucket.missing'].sort(cmp);
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('aws_s3_bucket.missing'))).toBe(true);
  });

  it('rejects wrong closesPaths', () => {
    const k = fresh();
    at(k.chokePoints, 0).closesPaths = ['P1'];
    expect(checkAnswerKey(k, { addresses }).some((e) => e.includes('closesPaths'))).toBe(true);
  });
});

describe('minimumHittingSets (test helper) properties', () => {
  // Paths are sets of edge keys drawn from a small alphabet.
  const arbPaths = fc.array(fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'), { minLength: 1, maxLength: 4 }), {
    minLength: 1,
    maxLength: 5,
  });

  it('returns sets that close every path, and no smaller set does', () => {
    fc.assert(
      fc.property(arbPaths, (raw) => {
        const paths = raw.map((p) => new Set(p));
        const sets = minimumHittingSets(paths);
        expect(sets.length).toBeGreaterThan(0);
        const size = at(sets, 0).length;
        for (const s of sets) {
          expect(s).toHaveLength(size);
          expect(hitsAll(s, paths)).toBe(true);
        }
        // Independent check with bitmasks over the alphabet: nothing smaller closes all paths.
        const alphabet = ['a', 'b', 'c', 'd', 'e', 'f'];
        for (let mask = 0; mask < 1 << alphabet.length; mask++) {
          const chosen = alphabet.filter((_, i) => (mask >> i) & 1);
          if (chosen.length < size) expect(hitsAll(chosen, paths)).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  });
});
