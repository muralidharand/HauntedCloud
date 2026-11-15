import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scan, terraformPlanSource, type AnalyzedScanResult, type RequiredAccess } from '../../src/index';
import { mapAndLink } from '../../src/parsers/map-and-link';
import { buildRemediationContext, type RemediationContext } from '../../src/remediation';
import type { EdgeSources } from '../../src/parsers/aws/sources';
import type { MapAndLinkOptions } from '../../src/parsers/map-and-link';
import type { RawResource } from '../../src/parsers/types';

export const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
export type House = (typeof HOUSES)[number];

export const houseFile = (house: string, file: string): string =>
  fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/${file}`, import.meta.url));

export interface AnswerKey {
  entryPoints: Array<{ node: string; edgeKind: string }>;
  crownJewels: string[];
  attackPaths: Array<{ id: string; nodes: string[]; edgeKinds: string[]; totalWeight: number }>;
  chokePoints: Array<{ from: string; to: string; kind: string; closesPaths: string[]; fixCost: number }>;
  minimalFixSet: Array<{ from: string; to: string; kind: string; closesPaths: string[]; fixCost: number }>;
  requiredAccess?: RequiredAccess[];
}

export const answerKey = (house: string): AnswerKey => JSON.parse(readFileSync(houseFile(house, 'expected.json'), 'utf8')) as AnswerKey;

export interface LoadedHouse {
  house: string;
  raw: RawResource[];
  edgeSources: EdgeSources;
  findingSources: EdgeSources;
  mapOptions: MapAndLinkOptions;
  scan: AnalyzedScanResult;
  requiredAccess: RequiredAccess[];
  /** The text of `main.tf`, read from disk (the tests never write it). */
  tf: { name: string; text: string };
}

/** A remediation context for raw resources the test built or changed (map, link, scan, as the loader does). */
export function contextFromRaw(raw: RawResource[], base: Pick<LoadedHouse, 'mapOptions'>, requiredAccess: RequiredAccess[] = [], tf?: { name: string; text: string }): RemediationContext {
  const mapped = mapAndLink(raw, base.mapOptions);
  const result = scan({ resources: mapped.resources, requiredAccess });
  return buildRemediationContext({ raw, edgeSources: mapped.edgeSources, findingSources: mapped.findingSources, mapOptions: base.mapOptions, scan: result, sourceFiles: tf === undefined ? [] : [tf] });
}

/** Load a haunted house the way the web app does: plan source, then scan with the key's required access. */
export function loadHouse(house: string): LoadedHouse {
  const loaded = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: readFileSync(houseFile(house, 'plan.json'), 'utf8') }] });
  if (loaded.remediation === undefined) throw new Error(`no remediation data for ${house}`);
  const requiredAccess = answerKey(house).requiredAccess ?? [];
  return {
    house,
    raw: loaded.remediation.raw,
    edgeSources: loaded.remediation.edgeSources,
    findingSources: loaded.remediation.findingSources,
    mapOptions: loaded.remediation.mapOptions,
    scan: scan({ resources: loaded.resources, requiredAccess }),
    requiredAccess,
    tf: { name: `${house}/main.tf`, text: readFileSync(houseFile(house, 'main.tf'), 'utf8') },
  };
}
