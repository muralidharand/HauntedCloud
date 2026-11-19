/**
 * `renderSarif`: a SARIF 2.1.0 log with one result per attack path (cli-and-pr-bot.md, "SARIF").
 * Pure: no clock, no machine name, no absolute path from this module. Paths are never truncated.
 * No Node-only APIs (no `crypto`: the fingerprint uses a small pure hash).
 */
import type { AttackPath } from '../analysis/types';
import type { PathChange } from '../diff/types';
import { pathSeverity, type Severity } from '../diff/severity';
import { locateResourceBlock } from '../remediation/text/hcl-block';
import { nodeLabel, pathLabels } from './labels';
import { filterByMinRisk, hiddenText } from './min-risk';

export const SARIF_RULE_ID = 'HC-PATH-001';
export const SARIF_FINGERPRINT_KEY = 'hauntedcloud/v1';
const INFORMATION_URI = 'https://github.com/muralidharand/HauntedCloud';

export interface SarifItem {
  /** `nodes.join('>')`. */
  key: string;
  path: AttackPath;
  severity: Severity;
  /** Steps with a known line (>= 1), in step order. */
  evidence: readonly { step: number; file: string; line: number }[];
}

export interface SarifOptions {
  /** Engine version for the tool driver. */
  version: string;
  /** `--min-risk`: paths below it are left out and counted in a notification. */
  minRisk?: number;
  /** Strip this directory prefix from evidence files (for absolute inputs). */
  root?: string;
}

/** A `SarifItem` from a bare path (the `scan` command has no `PathChange`). */
export function sarifItemFromPath(path: AttackPath): SarifItem {
  return {
    key: path.nodes.join('>'),
    path,
    severity: pathSeverity(path),
    evidence: path.steps.flatMap((s, step) => (s.evidence.line >= 1 ? [{ step, file: s.evidence.file, line: s.evidence.line }] : [])),
  };
}

export const sarifItemFromChange = (c: PathChange): SarifItem => ({ key: c.key, path: c.path, severity: c.severity, evidence: c.evidence });

/**
 * Fill in evidence for steps without a known line from the `.tf` source: the start line of the resource block
 * the step leads into (`nodes[i + 1]`). Steps with a known line keep it. Blocks that cannot be located
 * (module, indexed, missing, ambiguous) add nothing. Pure: the caller reads the files.
 */
export function withSourceEvidence(item: SarifItem, files: ReadonlyArray<{ name: string; text: string }>): SarifItem {
  if (files.length === 0) return item;
  const known = new Map(item.evidence.map((e) => [e.step, e]));
  const evidence: SarifItem['evidence'][number][] = [];
  item.path.edgeKinds.forEach((_, step) => {
    const have = known.get(step);
    if (have !== undefined) {
      evidence.push(have);
      return;
    }
    const found = locateResourceBlock(files, nodeLabel(item.path.nodes[step + 1] as string));
    if (found.ok) evidence.push({ step, file: found.file.name, line: found.block.startLine });
  });
  return { ...item, evidence };
}

/** Two 32-bit FNV-1a hashes with different seeds, as 16 hex characters. */
export function fingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Relative `/` path: backslashes become `/`, a leading `./` and the optional root are dropped. */
export function sarifUri(file: string, root?: string): string {
  let f = file.replace(/\\/g, '/');
  if (root !== undefined && root !== '') {
    const r = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
    if (f.startsWith(r)) f = f.slice(r.length);
  }
  while (f.startsWith('./')) f = f.slice(2);
  return f.split('/').map(encodeURIComponent).join('/');
}

const location = (file: string, line: number, root: string | undefined) => ({
  physicalLocation: { artifactLocation: { uri: sarifUri(file, root), uriBaseId: '%SRCROOT%' }, region: { startLine: line } },
});

export function renderSarif(items: readonly SarifItem[], options: SarifOptions): string {
  const { shown, hidden } = filterByMinRisk(items.map((i) => ({ ...i, risk: i.path.risk })), options.minRisk);
  const results = shown.map((item) => {
    const p = item.path;
    const [first, ...rest] = item.evidence;
    return {
      ruleId: SARIF_RULE_ID,
      ruleIndex: 0,
      level: item.severity === 'critical' ? 'error' : 'warning',
      message: { text: `${item.severity}: ${pathLabels(p.nodes).join(' → ')} (risk ${p.risk.score})` },
      partialFingerprints: { [SARIF_FINGERPRINT_KEY]: fingerprint(item.key) },
      ...(first === undefined ? {} : { locations: [location(first.file, first.line, options.root)] }),
      ...(rest.length === 0
        ? {}
        : {
            relatedLocations: rest.map((e) => ({
              id: e.step + 1,
              ...location(e.file, e.line, options.root),
              message: { text: `step ${e.step + 1}: ${nodeLabel(p.nodes[e.step] as string)} to ${nodeLabel(p.nodes[e.step + 1] as string)}` },
            })),
          }),
      properties: { riskScore: p.risk.score, severity: item.severity, steps: p.steps.length },
    };
  });
  const note = options.minRisk === undefined ? '' : hiddenText(hidden.length, options.minRisk);
  const log = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'haunted',
            version: options.version,
            informationUri: INFORMATION_URI,
            rules: [
              {
                id: SARIF_RULE_ID,
                name: 'AttackPath',
                shortDescription: { text: 'Attack path from the internet to a crown jewel' },
                fullDescription: {
                  text: 'A chain of steps (network exposure, identities, permissions) that lets an attacker on the internet reach a sensitive data store or secret.',
                },
                help: {
                  text: 'Read the message as a route: each node is one resource and each arrow one step. The location is the first step with a known file and line; the other known steps are related locations. Close the path by removing any one step (for example restrict a source range, narrow a permission or detach a role).',
                },
                defaultConfiguration: { level: 'error' },
              },
            ],
          },
        },
        ...(note === ''
          ? {}
          : { invocations: [{ executionSuccessful: true, toolExecutionNotifications: [{ level: 'note', message: { text: note } }] }] }),
        results,
        ...(note === '' ? {} : { properties: { hiddenBelowRisk: hidden.length } }),
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}
