/**
 * Apply patch ops to `RawResource` attributes. The input is never mutated: only the resources an op
 * touches are copied. The op rules of `remediation.md` are enforced here (no delete, no statement
 * removal or flip, only a narrower statement may be added).
 *
 * No Node-only APIs.
 */
import { GraphBuildError } from '../graph/errors';
import { compareStrings } from '../graph/ids';
import type { RawResource, RawValue } from '../parsers/types';
import type { Op } from './types';

const fail = (message: string): never => {
  throw new GraphBuildError('INVALID_RESOURCE', message);
};

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------------------------------------------------------------------------
// Op rules
// ---------------------------------------------------------------------------

const OP_RANK: Record<Op['op'], number> = {
  'add-resource': 0,
  set: 1,
  unset: 2,
  'remove-item': 3,
  'add-item': 4,
  'json-remove-item': 5,
  'json-set': 6,
  'json-add-statement': 7,
};

export function decodePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return fail(`JSON pointer ${JSON.stringify(pointer)} must start with "/"`);
  return pointer
    .slice(1)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

export const encodePointerSegment = (segment: string): string => segment.replace(/~/g, '~0').replace(/\//g, '~1');

/** Throws when an op breaks the rules (these ops are produced by generators; a violation is a bug in one). */
export function assertOpAllowed(op: Op): void {
  if (op.op === 'json-set') {
    const parts = decodePointer(op.pointer);
    if (parts[0] !== 'Statement' || parts.length < 3 || !/^\d+$/.test(parts[1] ?? '')) {
      fail(`json-set ${op.address}: pointer ${op.pointer} must point inside a statement (/Statement/<i>/<field>...)`);
    }
    if (parts[2] === 'Effect') fail(`json-set ${op.address}: a statement's Effect is never changed`);
  } else if (op.op === 'json-remove-item') {
    const parts = decodePointer(op.pointer);
    if (parts.length !== 3 || parts[0] !== 'Statement' || !/^\d+$/.test(parts[1] ?? '') || parts[2] !== 'Action') {
      fail(`json-remove-item ${op.address}: only /Statement/<i>/Action is allowed, got ${op.pointer}`);
    }
  } else if (op.op === 'json-add-statement') {
    const s = op.statement as unknown;
    if (!isObject(s) || s.Effect !== 'Allow') fail(`json-add-statement ${op.address}: only an Allow statement may be added`);
    const st = s as Record<string, unknown>;
    if ('NotAction' in st || 'NotResource' in st || 'NotPrincipal' in st) fail(`json-add-statement ${op.address}: NotAction, NotResource and NotPrincipal are not allowed`);
    const entries = (field: string): unknown[] => {
      const value = st[field];
      return Array.isArray(value) ? value : value === undefined ? [] : [value];
    };
    if (entries('Action').length === 0 || entries('Action').some((a) => typeof a !== 'string' || a === '*')) fail(`json-add-statement ${op.address}: Action must be named actions, never "*"`);
    if (entries('Resource').length === 0 || entries('Resource').some((r) => typeof r !== 'string' || r === '*')) fail(`json-add-statement ${op.address}: Resource must be named resources, never "*"`);
  } else if (op.op === 'set' || op.op === 'unset' || op.op === 'add-item' || op.op === 'remove-item') {
    if (op.path === 'policy' || op.path === 'assume_role_policy') fail(`${op.op} ${op.address}: a policy document is edited with json ops, never replaced whole`);
  }
}

// ---------------------------------------------------------------------------
// Dotted paths on RawValue trees
// ---------------------------------------------------------------------------

function walk(root: RawValue, segments: readonly string[], context: string): { parent: Record<string, RawValue> | RawValue[]; key: string } {
  let node: RawValue = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i] as string;
    const next: RawValue | undefined = Array.isArray(node) ? node[Number(seg)] : isObject(node) ? (node as Record<string, RawValue>)[seg] : undefined;
    if (next === undefined || next === null || typeof next !== 'object') return fail(`${context}: path segment "${seg}" does not exist`);
    node = next;
  }
  if (node === null || typeof node !== 'object') return fail(`${context}: the parent is not an object or list`);
  return { parent: node as Record<string, RawValue> | RawValue[], key: segments[segments.length - 1] as string };
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function getList(attributes: Record<string, RawValue>, path: string, context: string): { list: RawValue[]; parent: Record<string, RawValue> | RawValue[]; key: string } {
  const { parent, key } = walk(attributes, path.split('.'), context);
  const current = Array.isArray(parent) ? parent[Number(key)] : (parent as Record<string, RawValue>)[key];
  if (!Array.isArray(current)) return fail(`${context}: ${path} is not a list`);
  return { list: current, parent, key };
}

// ---------------------------------------------------------------------------
// JSON documents inside policy attributes
// ---------------------------------------------------------------------------

function readDocument(raw: RawResource, path: string, context: string): { doc: Record<string, Json>; wasString: boolean } {
  const value = raw.attributes[path];
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (isObject(parsed)) return { doc: parsed as Record<string, Json>, wasString: true };
    } catch {
      /* fall through */
    }
    return fail(`${context}: ${path} is not a JSON document`);
  }
  if (isObject(value)) return { doc: clone(value) as unknown as Record<string, Json>, wasString: false };
  return fail(`${context}: ${path} is not a JSON document`);
}

function writeDocument(raw: RawResource, path: string, doc: Record<string, Json>, wasString: boolean): void {
  raw.attributes[path] = wasString ? JSON.stringify(doc) : (doc as unknown as RawValue);
}

/** `Statement` as a list (a single statement object is wrapped; the document keeps the list form afterwards). */
function statementsOf(doc: Record<string, Json>, context: string): Json[] {
  const s = doc.Statement;
  if (Array.isArray(s)) return s;
  if (isObject(s)) {
    const list = [s as Json];
    doc.Statement = list;
    return list;
  }
  return fail(`${context}: the policy has no Statement`);
}

function jsonSet(doc: Record<string, Json>, pointer: string, value: Json, context: string): void {
  const parts = decodePointer(pointer);
  statementsOf(doc, context);
  let node: Json = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i] as string;
    const next: Json | undefined = Array.isArray(node) ? node[Number(seg)] : isObject(node) ? (node as Record<string, Json>)[seg] : undefined;
    if (next === undefined || next === null || typeof next !== 'object') return fail(`${context}: pointer ${pointer} does not exist (at "${seg}")`);
    node = next;
  }
  const last = parts[parts.length - 1] as string;
  if (Array.isArray(node)) {
    if (node[Number(last)] === undefined) fail(`${context}: pointer ${pointer} does not exist`);
    node[Number(last)] = value;
  } else if (isObject(node)) {
    if (!(last in node)) fail(`${context}: pointer ${pointer} does not exist`);
    (node as Record<string, Json>)[last] = value;
  } else fail(`${context}: pointer ${pointer} does not exist`);
}

// ---------------------------------------------------------------------------
// applyOps
// ---------------------------------------------------------------------------

const opSortKey = (op: Op): string => {
  if (op.op === 'add-resource') return `${String(OP_RANK[op.op])}\u0000${op.resource.address}`;
  const where = 'pointer' in op ? `${op.path}\u0000${op.pointer}` : 'path' in op ? op.path : '';
  const what = 'value' in op ? JSON.stringify(op.value) : 'statement' in op ? JSON.stringify(op.statement) : '';
  return `${String(OP_RANK[op.op])}\u0000${op.address}\u0000${where}\u0000${what}`;
};

/**
 * Returns a new `RawResource[]` with the ops applied, in the order of the input (new resources last, sorted by address).
 * Ops are applied in a fixed order (by kind, address, path), so the result does not depend on the order they are given in.
 */
export function applyOps(raw: readonly RawResource[], ops: readonly Op[]): RawResource[] {
  const sorted = [...ops].sort((a, b) => compareStrings(opSortKey(a), opSortKey(b)));
  const copies = new Map<string, RawResource>();
  const originals = new Map(raw.map((r) => [r.address, r]));
  const added: RawResource[] = [];

  const edit = (address: string, context: string): RawResource => {
    const existing = copies.get(address);
    if (existing !== undefined) return existing;
    const original = originals.get(address);
    if (original === undefined) return fail(`${context}: there is no resource ${address}`);
    const copy: RawResource = { ...original, attributes: clone(original.attributes), refs: clone(original.refs) };
    copies.set(address, copy);
    return copy;
  };

  for (const op of sorted) {
    assertOpAllowed(op);
    if (op.op === 'add-resource') {
      const address = op.resource.address;
      if (originals.has(address) || added.some((a) => a.address === address)) fail(`add-resource: ${address} already exists`);
      added.push(clone(op.resource));
      continue;
    }
    const context = `${op.op} ${op.address}`;
    const target = edit(op.address, context);
    switch (op.op) {
      case 'set': {
        const { parent, key } = walk(target.attributes, op.path.split('.'), `${context} ${op.path}`);
        if (Array.isArray(parent)) parent[Number(key)] = clone(op.value);
        else parent[key] = clone(op.value);
        break;
      }
      case 'unset': {
        const { parent, key } = walk(target.attributes, op.path.split('.'), `${context} ${op.path}`);
        if (Array.isArray(parent)) parent.splice(Number(key), 1);
        else delete parent[key];
        break;
      }
      case 'add-item': {
        const { list } = getList(target.attributes, op.path, `${context} ${op.path}`);
        list.push(clone(op.value));
        break;
      }
      case 'remove-item': {
        const { list } = getList(target.attributes, op.path, `${context} ${op.path}`);
        const index = list.findIndex((item) => sameValue(item, op.value));
        if (index < 0) fail(`${context} ${op.path}: the list has no entry ${JSON.stringify(op.value)}`);
        list.splice(index, 1);
        break;
      }
      case 'json-set': {
        const { doc, wasString } = readDocument(target, op.path, `${context} ${op.path}`);
        jsonSet(doc, op.pointer, clone(op.value) as unknown as Json, `${context} ${op.path}`);
        writeDocument(target, op.path, doc, wasString);
        break;
      }
      case 'json-remove-item': {
        const { doc, wasString } = readDocument(target, op.path, `${context} ${op.path}`);
        const statements = statementsOf(doc, `${context} ${op.path}`);
        const index = Number(decodePointer(op.pointer)[1]);
        const statement = statements[index];
        if (!isObject(statement)) return fail(`${context} ${op.path}: there is no statement ${index}`);
        const action = (statement as Record<string, Json>).Action;
        if (!Array.isArray(action)) return fail(`${context} ${op.path}: statement ${index} has a single Action; nothing can be removed from it`);
        const at = action.findIndex((a) => typeof a === 'string' && a.toLowerCase() === op.value.toLowerCase());
        if (at < 0) fail(`${context} ${op.path}: statement ${index} has no action ${op.value}`);
        if (action.length === 1) fail(`${context} ${op.path}: removing ${op.value} would leave statement ${index} with no action`);
        action.splice(at, 1);
        writeDocument(target, op.path, doc, wasString);
        break;
      }
      case 'json-add-statement': {
        const { doc, wasString } = readDocument(target, op.path, `${context} ${op.path}`);
        statementsOf(doc, `${context} ${op.path}`).push(clone(op.statement) as unknown as Json);
        writeDocument(target, op.path, doc, wasString);
        break;
      }
    }
  }

  const result = raw.map((r) => copies.get(r.address) ?? r);
  return [...result, ...added.sort((a, b) => compareStrings(a.address, b.address))];
}
