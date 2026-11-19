/** Bin entry: `haunted`. Bundled to dist/haunted.js. */
import { runCli } from './main';
process.exitCode = runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  stdoutIsTTY: process.stdout.isTTY === true,
  write: (stream, text) => {
    (stream === 'stdout' ? process.stdout : process.stderr).write(text);
  },
  watch: {
    schedule: (fn, ms) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    },
    now: () => new Date(),
    onSigint: (handler) => {
      process.once('SIGINT', handler);
    },
    setExitCode: (code) => {
      process.exitCode = code;
    },
  },
});
