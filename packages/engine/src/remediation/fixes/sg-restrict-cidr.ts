/**
 * sg-restrict-cidr (FC-10, FC-11): a security group rule that lets the whole internet in (`0.0.0.0/0` or `::/0`) is
 * limited to a range the user names. One proposal per world-open entry that feeds the edge: other rules and other
 * entries of the group stay as they are. The value (an office or VPN range) is something the engine cannot know,
 * so it is a parameter with a placeholder and no suggestion.
 *
 * Handled: inline `ingress` blocks of `aws_security_group`, `aws_security_group_rule`, `aws_vpc_security_group_ingress_rule`.
 */
import type { Edge } from '../../graph/model';
import type { RawValue } from '../../parsers/types';
import type { ParameterSpec } from '../parameters';
import type { Op, TextPlan } from '../types';
import { entriesOf, isObject, replacedEntries, toList } from './common';
import type { FixGenerator, GeneratorResult } from './types';

const WORLD_V4 = '0.0.0.0/0';
const WORLD_V6 = '::/0';

const parameterFor = (family: 4 | 6): ParameterSpec => ({
  name: 'cidr',
  label: family === 6 ? 'Allowed IPv6 range' : 'Allowed IPv4 range',
  description: `The ${family === 6 ? 'IPv6' : 'IPv4'} range (for example your office or VPN network) that may reach these ports. The world-open range is removed.`,
  placeholder: family === 6 ? '<OFFICE_IPV6_CIDR>' : '<OFFICE_CIDR>',
  kind: 'cidr',
  required: true,
  family,
});

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const portText = (v: unknown): string | undefined => (typeof v === 'number' ? String(v) : typeof v === 'string' && /^\d+$/.test(v) ? v : undefined);

export const sgRestrictCidr: FixGenerator = {
  id: 'sg-restrict-cidr',
  rules: ['FC-10', 'FC-11'],
  resourceTypes: ['aws_security_group', 'aws_security_group_rule', 'aws_vpc_security_group_ingress_rule'],
  parameters: [parameterFor(4)],
  hardening: false,
  category: 'fix',
  change: 'Replace the world-open source range of the ingress rule with a range you name.',

  applies(edge: Edge): boolean {
    return edge.from === 'internet' && edge.kind === 'network';
  },

  propose({ rule, source, raw }): GeneratorResult {
    const world = source.detail?.startsWith('cidr:') === true ? source.detail.slice('cidr:'.length) : undefined;
    if (world !== WORLD_V4 && world !== WORLD_V6) return { ok: false, why: 'not-editable' };
    const family: 4 | 6 = world === WORLD_V6 ? 6 : 4;
    const address = source.address;
    const site = ['sg-restrict-cidr', address, source.attributePath, world] as const;

    let attribute: string; // the attribute that holds the list (or the single value) with the world range
    let path: string;
    let isList = true;
    let blockMatch: Record<string, string | number> | undefined;
    let original: RawValue | undefined; // the list the world range is in

    if (raw.awsType === 'aws_security_group') {
      const match = /^ingress\.(\d+)$/.exec(source.attributePath);
      const entry = match === null ? undefined : (Array.isArray(raw.attributes.ingress) ? raw.attributes.ingress[Number(match[1])] : undefined);
      if (match === null || !isObject(entry)) return { ok: false, why: 'not-editable' };
      attribute = family === 6 ? 'ipv6_cidr_blocks' : 'cidr_blocks';
      path = `ingress.${match[1] as string}.${attribute}`;
      if (!entriesOf(entry[attribute]).includes(world)) return { ok: false, why: 'not-editable' };
      original = entry[attribute] as RawValue;
      const from = portText(entry.from_port);
      const to = portText(entry.to_port);
      const protocol = str(entry.protocol);
      if (from === undefined || to === undefined || protocol === undefined) return { ok: false, why: 'not-editable' };
      blockMatch = { from_port: from, to_port: to, protocol };
    } else if (raw.awsType === 'aws_security_group_rule') {
      attribute = family === 6 ? 'ipv6_cidr_blocks' : 'cidr_blocks';
      path = attribute;
      if (!entriesOf(raw.attributes[attribute]).includes(world)) return { ok: false, why: 'not-editable' };
      original = raw.attributes[attribute];
    } else if (raw.awsType === 'aws_vpc_security_group_ingress_rule') {
      attribute = family === 6 ? 'cidr_ipv6' : 'cidr_ipv4';
      path = attribute;
      isList = false;
      if (raw.attributes[attribute] !== world) return { ok: false, why: 'not-editable' };
    } else return { ok: false, why: 'not-applicable' };


    return {
      ok: true,
      draft: {
        site,
        target: address,
        rule: rule.rule,
        parameters: [parameterFor(family)],
        build(values) {
          const value = toList(values.cidr)[0] ?? '';
          const ops: Op[] = [{ op: 'set', address, path, value: isList ? replacedEntries(original, [world], [value]) : value }];
          const textPlan: TextPlan[] = [
            isList
              ? {
                  kind: 'replace-list-entry',
                  address,
                  ...(blockMatch === undefined ? {} : { block: { name: 'ingress', match: blockMatch } }),
                  attribute,
                  from: world,
                  to: [{ literal: value }],
                }
              : { kind: 'set-attribute', address, attribute, from: world, to: { literal: value } },
          ];
          return { ops, textPlan, summary: `In ${address}${source.attributePath === '' ? '' : ` (${source.attributePath})`}, replace the world-open source ${world} with ${value}.` };
        },
      },
    };
  },
};
