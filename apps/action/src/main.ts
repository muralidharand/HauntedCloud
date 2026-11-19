/**
 * The action flow: read the two plans, diff them, render one comment body, deliver it, set outputs, apply `fail-on`.
 * Read-only: no terraform, no cloud credentials. The only network call is the GitHub comment API (and not in dry-run).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  buildPrFixes,
  diffScans,
  loadPlanScan,
  PLAIN_VOCABULARY,
  prFixSections,
  renderComment,
  renderSarif,
  sarifItemFromChange,
  shouldFail,
  withSourceEvidence,
  type Diagnostic,
  type LoadPlanResult,
} from '@hauntedcloud/engine';
import { THEMED_VOCABULARY } from '@hauntedcloud/theme';
import pkg from '../package.json';
import type { GithubClient } from './github';
import { InputError, parseInputs, type InputReader } from './inputs';
import { readPlanFile, readTfFiles, type InputFile } from './io';
import { upsertStickyComment } from './sticky';

export const VERSION: string = pkg.version;

/** Everything the flow needs from its surroundings; the entry point and the tests supply it. */
export interface Host {
  read: InputReader;
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  setOutput(name: string, value: string): void;
  setFailed(message: string): void;
  info(message: string): void;
  notice(message: string): void;
  /** Dry-run only: the rendered comment body goes here (stdout), nothing else does. */
  stdout(text: string): void;
  /** Append to the job summary; false when there is none. */
  summary(markdown: string): boolean;
  /** The pull request number of the event, or null. */
  pullRequest(): number | null;
  /** Build the GitHub client (never called in dry-run). */
  client(token: string): GithubClient;
}

const errorsOf = (diagnostics: readonly Diagnostic[]): string =>
  diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => d.message)
    .join(' ');

function load(result: LoadPlanResult, input: string): Extract<LoadPlanResult, { ok: true }> {
  if (!result.ok) throw new InputError(input, `not a valid plan. ${errorsOf(result.diagnostics)}`.trim());
  return result;
}

export async function run(host: Host): Promise<void> {
  let inputs;
  let base: InputFile;
  let head: InputFile;
  let tfFiles: InputFile[] = [];
  try {
    inputs = parseInputs(host.read, host.env);
    base = readPlanFile('base-plan', inputs.basePlan, host.cwd);
    head = readPlanFile('head-plan', inputs.headPlan, host.cwd);
    if (inputs.tfDir !== null) tfFiles = readTfFiles('tf-dir', inputs.tfDir, host.cwd);
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    host.setFailed(err.message);
    return;
  }

  let loadedBase;
  let loadedHead;
  try {
    loadedBase = load(loadPlanScan({ label: base.name, plan: base.text }), 'base-plan');
    loadedHead = load(loadPlanScan({ label: head.name, plan: head.text, sourceFiles: tfFiles }), 'head-plan');
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    host.setFailed(err.message);
    return;
  }

  const report = diffScans(loadedBase.scan, loadedHead.scan);
  const { minRisk } = inputs;
  const fixes = buildPrFixes(loadedHead.remediation, report, loadedHead.scan.minimalFixSet.steps);
  if (fixes.error !== null) host.notice(`Suggested fixes could not be built: ${fixes.error}`);
  const body = renderComment(report, {
    vocabulary: inputs.theme === 'plain' ? PLAIN_VOCABULARY : THEMED_VOCABULARY,
    fixes: prFixSections(fixes),
    marker: true,
    version: VERSION,
    ...(minRisk === undefined ? {} : { minRisk }),
  });

  let sarifFile = '';
  if (inputs.sarifOutput !== null) {
    // Code scanning needs a location: results with none are never written (stated in the job summary).
    const items = report.newPaths.map((c) => withSourceEvidence(sarifItemFromChange(c), tfFiles));
    const located = items.filter((i) => i.evidence.length > 0);
    const skipped = items.length - located.length;
    if (skipped > 0) {
      const why = located.length === 0 ? 'No SARIF file was written' : 'These results were left out of the SARIF file';
      const text = `${why}: ${skipped} of ${items.length} new attack path${items.length === 1 ? ' has' : 's have'} no known file or line, and code scanning needs a location. Set tf-dir so paths can be located in the .tf files.`;
      host.notice(text);
      if (!inputs.dryRun) host.summary(`**SARIF:** ${text}\n`);
    }
    if (located.length > 0) {
      const target = resolve(host.cwd, inputs.sarifOutput);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, renderSarif(located, { version: VERSION, ...(minRisk === undefined ? {} : { minRisk }) }), 'utf8');
      sarifFile = inputs.sarifOutput;
    }
  }

  await deliver(host, inputs.comment, inputs.dryRun, inputs.githubToken, body);

  const failed = shouldFail(inputs.failOn, { kind: 'diff', report }, minRisk);
  host.setOutput('new-paths', String(report.counts.newPaths));
  host.setOutput('closed-paths', String(report.counts.closedPaths));
  host.setOutput('new-entry-points', String(report.counts.newEntryPoints));
  host.setOutput('critical', String(report.newPaths.filter((c) => c.severity === 'critical').length));
  host.setOutput('failed', String(failed));
  host.setOutput('sarif-file', sarifFile);
  if (failed) {
    const n = report.counts.newPaths;
    const j = report.newlyReachableJewels.length;
    host.setFailed(`fail-on ${inputs.failOn}: ${n} new attack path${n === 1 ? '' : 's'}${j > 0 ? ` and ${j} crown jewel${j === 1 ? '' : 's'} newly reachable` : ''}.`);
  }
}

async function deliver(host: Host, mode: 'sticky' | 'summary' | 'off', dryRun: boolean, token: string, body: string): Promise<void> {
  if (dryRun) {
    host.stdout(body.endsWith('\n') ? body : `${body}\n`);
    return;
  }
  if (mode === 'off') return;
  const toSummary = (why: string): void => {
    if (!host.summary(body)) host.info('No job summary file is available; the comment body was not written anywhere.');
    if (why !== '') host.notice(why);
  };
  if (mode === 'summary') return toSummary('');
  const pr = host.pullRequest();
  if (pr === null) return toSummary('This event is not a pull request, so the result is in the job summary.');
  if (token === '') throw new InputError('github-token', 'is required to post the comment.');
  const result = await upsertStickyComment(host.client(token), pr, body);
  if (!result.posted) toSummary(`${result.reason} The result is in the job summary.`);
}
