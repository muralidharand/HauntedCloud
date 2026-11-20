/**
 * A part is one resource (or data source) a decoy generator adds, described once and turned into BOTH the
 * `RawResource` the patched model gets and the text plan the `.tf` renderer writes, so the model and the text
 * cannot drift. A data source has no `RawResource` (a plan with the decoy data source cannot be produced offline);
 * the patched model carries its effect as the redaction sentinel on the secret value. Pure; no Node-only APIs.
 */
import type { RawResource, RawValue } from '../parsers/types';
import type { SourceRef } from '../graph/model';
import type { TextPlan } from '../remediation/types';
import { hclLiteral } from './hcl';
export const DECOY_TAGS: Readonly<Record<string, string>> = { 'hauntedcloud:decoy': 'true' };
export type PartValue = string | boolean | number | { ref: string };
export interface PartAttr {
  name: string;
  /** The value in the model (a JSON policy is the JSON string, as a plan holds it). */
  model: RawValue;
  /** The value written in Terraform. */
  hcl: PartValue;
  /** Plan addresses the attribute references (for the linker). */
  refs?: string[];
}
export interface Part {
  block: 'resource' | 'data';
  awsType: string;
  label: string;
  attrs: PartAttr[];
}
export const partAddress = (p: Pick<Part, 'block' | 'awsType' | 'label'>): string => (p.block === 'data' ? `data.${p.awsType}.${p.label}` : `${p.awsType}.${p.label}`);
export interface Anchor {
  source: SourceRef;
  providerRegion?: string;
  providerVersion?: string;
}
export function partToRaw(part: Part, anchor: Anchor): RawResource | undefined {
  if (part.block === 'data') return undefined;
  const attributes: Record<string, RawValue> = {};
  const refs: Record<string, string[]> = {};
  for (const a of part.attrs) {
    attributes[a.name] = a.model;
    if (a.refs !== undefined && a.refs.length > 0) refs[a.name] = [...a.refs];
  }
  return {
    address: partAddress(part),
    awsType: part.awsType,
    attributes,
    refs,
    source: anchor.source,
    ...(anchor.providerRegion === undefined ? {} : { providerRegion: anchor.providerRegion }),
    ...(anchor.providerVersion === undefined ? {} : { providerVersion: anchor.providerVersion }),
  };
}
export function partToTextPlan(part: Part, afterAddress: string): TextPlan {
  return {
    kind: 'append-block',
    afterAddress,
    resourceType: part.awsType,
    ...(part.block === 'data' ? { blockKind: 'data' as const } : {}),
    name: part.label,
    attributes: part.attrs.map((a) => ({ name: a.name, value: a.hcl })),
  };
}
/** `tags = { "hauntedcloud:decoy" = "true" }` */
export const tagsAttr = (): PartAttr => ({ name: 'tags', model: { ...DECOY_TAGS }, hcl: { ref: hclLiteral(DECOY_TAGS, '  ') } });
export const constAttr = (name: string, value: string | boolean | number): PartAttr => ({ name, model: value, hcl: value });
export const refAttr = (name: string, address: string, expression: string): PartAttr => ({ name, model: { unknown: true, ref: expression, refs: [address] }, hcl: { ref: expression }, refs: [address] });
