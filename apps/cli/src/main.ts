/** Command line wiring. `runCli` returns the exit code; the bin (`haunted.ts`) sets it. stdout: results; stderr: diagnostics. */
import { Command, CommanderError } from 'commander';
import pkg from '../package.json';
import { EXIT_OK, EXIT_USAGE, UsageError } from './exit-codes';
import { parseFailOn } from './fail-on';
import { parseFormat } from './formats';
import { readPlan, readTfDir } from './io';
import { parseMinRisk, parseTop } from './min-risk';
import { runScan, type RunResult } from './run-scan';
import { makeStyle } from './style';

export const VERSION: string = pkg.version;

export interface CliEnv {
  cwd: string;
  env: Record<string, string | undefined>;
  stdoutIsTTY: boolean;
  write: (stream: 'stdout' | 'stderr', text: string) => void;
}

interface ScanFlags {
  tf?: string;
  json?: boolean;
  markdown?: boolean;
  sarif?: boolean;
  failOn?: string;
  minRisk?: string;
  top?: string;
  color?: boolean;
}

export function runCli(argv: readonly string[], cli: CliEnv): number {
  let exitCode: number = EXIT_OK;
  const emit = (r: RunResult): void => {
    if (r.stdout !== '') cli.write('stdout', r.stdout);
    if (r.stderr !== '') cli.write('stderr', r.stderr);
    exitCode = r.exitCode;
  };
  const program = new Command();
  program
    .name('haunted')
    .description('Find attack paths in a Terraform plan. Read-only: it needs no cloud credentials and never runs terraform.')
    .version(VERSION)
    .exitOverride()
    .configureOutput({
      writeOut: (s) => cli.write('stdout', s),
      writeErr: (s) => cli.write('stderr', s),
    });
  program
    .command('scan')
    .description('Scan a plan.json: entry points, attack paths, choke point and fixes')
    .argument('<plan>', 'plan.json from `terraform show -json`')
    .option('--tf <dir>', 'directory with the .tf files, so fixes are shown as diffs')
    .option('--json', 'print the full result as JSON')
    .option('--markdown', 'print Markdown')
    .option('--sarif', 'print a SARIF 2.1.0 log')
    .option('--fail-on <condition>', 'exit 1 when met: critical, high or never (default never)')
    .option('--min-risk <0-100>', 'leave out paths below this risk score')
    .option('--top <n>', 'attack paths to list (default 5)')
    .option('--no-color', 'turn colour off')
    .action((planPath: string, flags: ScanFlags) => {
      const format = parseFormat(flags);
      const failOn = parseFailOn(flags.failOn, 'scan');
      const minRisk = parseMinRisk(flags.minRisk);
      const top = parseTop(flags.top, 5);
      const plan = readPlan(planPath, cli.cwd);
      const tfFiles = flags.tf === undefined ? [] : readTfDir(flags.tf, cli.cwd);
      const color = flags.color !== false && cli.stdoutIsTTY && (cli.env.NO_COLOR ?? '') === '';
      emit(runScan(plan, tfFiles, { format, failOn, top, version: VERSION, style: makeStyle(color), ...(minRisk === undefined ? {} : { minRisk }) }));
    });
  try {
    program.parse([...argv], { from: 'user' });
  } catch (err) {
    if (err instanceof UsageError) {
      cli.write('stderr', `haunted: ${err.message}\n`);
      return EXIT_USAGE;
    }
    if (err instanceof CommanderError) {
      return err.exitCode === 0 ? EXIT_OK : EXIT_USAGE;
    }
    throw err;
  }
  return exitCode;
}
