/** Input parsing and validation. Every error names the input it is about. */
import { FAIL_ON_VALUES, type FailOn } from '@hauntedcloud/engine';

export const COMMENT_MODES = ['sticky', 'summary', 'off'] as const;
export type CommentMode = (typeof COMMENT_MODES)[number];
export const THEMES = ['haunted', 'plain'] as const;
export type ThemeName = (typeof THEMES)[number];

export interface Inputs {
  basePlan: string;
  headPlan: string;
  tfDir: string | null;
  failOn: FailOn;
  minRisk: number | undefined;
  comment: CommentMode;
  sarifOutput: string | null;
  githubToken: string;
  theme: ThemeName;
  /** Print the comment body to stdout and make no network call. */
  dryRun: boolean;
}

/** A bad input; the message starts with the input name. */
export class InputError extends Error {
  constructor(
    readonly input: string,
    message: string,
  ) {
    super(`Input '${input}': ${message}`);
    this.name = 'InputError';
  }
}

export type InputReader = (name: string) => string;

const oneOf = <T extends string>(input: string, raw: string, allowed: readonly T[], fallback: T): T => {
  const value = raw.trim().toLowerCase();
  if (value === '') return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new InputError(input, `'${raw}' is not valid. Use one of: ${allowed.join(', ')}.`);
};

const isTrue = (raw: string | undefined): boolean => ['1', 'true', 'yes'].includes((raw ?? '').trim().toLowerCase());

/** `env` supplies HAUNTEDCLOUD_DRY_RUN; the `dry-run` input wins when it is set. */
export function parseInputs(read: InputReader, env: Readonly<Record<string, string | undefined>> = {}): Inputs {
  const required = (name: string): string => {
    const v = read(name).trim();
    if (v === '') throw new InputError(name, 'is required.');
    return v;
  };
  const basePlan = required('base-plan');
  const headPlan = required('head-plan');
  const minRaw = read('min-risk').trim();
  let minRisk: number | undefined;
  if (minRaw !== '') {
    if (!/^\d+$/.test(minRaw) || Number(minRaw) > 100) throw new InputError('min-risk', `'${minRaw}' must be an integer from 0 to 100.`);
    minRisk = Number(minRaw);
  }
  const dryRaw = read('dry-run').trim();
  const failOn = oneOf('fail-on', read('fail-on'), FAIL_ON_VALUES, 'new-path');
  return {
    basePlan,
    headPlan,
    tfDir: read('tf-dir').trim() === '' ? null : read('tf-dir').trim(),
    failOn,
    minRisk,
    comment: oneOf('comment', read('comment'), COMMENT_MODES, 'sticky'),
    sarifOutput: read('sarif-output').trim() === '' ? null : read('sarif-output').trim(),
    githubToken: read('github-token').trim(),
    theme: oneOf('theme', read('theme'), THEMES, 'haunted'),
    dryRun: dryRaw === '' ? isTrue(env.HAUNTEDCLOUD_DRY_RUN) : isTrue(dryRaw),
  };
}
