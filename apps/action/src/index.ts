/** Entry point of the bundled action (`dist/index.js`): wires `run` to @actions/core and the Octokit client. */
import * as core from '@actions/core';
import { createOctokitClient, pullRequestNumber } from './github';
import { InputError } from './inputs';
import { run, type Host } from './main';
import { writeStepSummary } from './summary';

/** core.getInput reads INPUT_BASE-PLAN, a name most shells cannot set; the underscore form INPUT_BASE_PLAN works too. */
const readInput = (name: string): string => core.getInput(name) || (process.env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`] ?? '').trim();

const dryRun = ['1', 'true', 'yes'].includes((readInput('dry-run') || process.env.HAUNTEDCLOUD_DRY_RUN || '').trim().toLowerCase());

/** Dry-run keeps stdout for the comment body only: everything else goes to stderr, and no output file is touched. */
const host: Host = {
  read: readInput,
  env: process.env,
  cwd: process.cwd(),
  setOutput: (name, value) => (dryRun ? process.stderr.write(`output ${name}=${value}\n`) : core.setOutput(name, value)),
  setFailed: (message) => {
    if (dryRun) {
      process.stderr.write(`failed: ${message}\n`);
      process.exitCode = 1;
    } else core.setFailed(message);
  },
  info: (message) => (dryRun ? process.stderr.write(`${message}\n`) : core.info(message)),
  notice: (message) => (dryRun ? process.stderr.write(`notice: ${message}\n`) : core.notice(message)),
  stdout: (text) => void process.stdout.write(text),
  summary: (markdown) => writeStepSummary(process.env, markdown),
  pullRequest: pullRequestNumber,
  client: createOctokitClient,
};

run(host).catch((err: unknown) => {
  const message = err instanceof InputError ? err.message : err instanceof Error ? err.message : String(err);
  host.setFailed(message);
});
