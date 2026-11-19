/** The only file that reads the file system. Names in the result are relative to the working directory and use `/`. */
import { readdirSync, readFileSync, statSync, watch } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { MAX_FILE_BYTES } from '@hauntedcloud/engine';
import { UsageError } from './exit-codes';

export interface InputFile {
  name: string;
  text: string;
}

const SKIP_DIRS = new Set(['.terraform', '.git', 'node_modules']);

const displayName = (path: string, cwd: string): string => {
  const rel = relative(cwd, resolve(cwd, path)).replace(/\\/g, '/');
  return rel === '' || rel.startsWith('..') ? path.replace(/\\/g, '/') : rel;
};

/** Error text without the absolute path node puts in its messages. */
const messageOf = (err: unknown): string => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') return 'no such file or directory';
  if (code === 'EACCES' || code === 'EPERM') return 'permission denied';
  return code ?? (err instanceof Error ? err.name : 'unknown error');
};

/** Read a plan file. Throws `UsageError` when it is missing, not a file or too large. */
export function readPlan(path: string, cwd: string = process.cwd()): InputFile {
  const full = resolve(cwd, path);
  const name = displayName(path, cwd);
  try {
    const s = statSync(full);
    if (!s.isFile()) throw new UsageError(`${name} is not a file.`);
    if (s.size > MAX_FILE_BYTES) throw new UsageError(`${name} is larger than the limit of ${MAX_FILE_BYTES / (1024 * 1024)} MB and was not read.`);
    return { name, text: readFileSync(full, 'utf8') };
  } catch (err) {
    if (err instanceof UsageError) throw err;
    throw new UsageError(`Cannot read ${name}: ${messageOf(err)}`);
  }
}

/** `fs.watch` on one path (non-recursive). Throws when it cannot start; `onError` is called when it fails later. */
export function nativeWatch(path: string, onChange: () => void, onError: () => void): () => void {
  const watcher = watch(path, { persistent: true }, () => onChange());
  watcher.on('error', onError);
  return () => watcher.close();
}

/** Modification time in ms, or null when the path cannot be read. */
export function mtimeOf(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** Every `.tf` file under `dir`, sorted by name, skipping `.terraform`, `.git` and `node_modules`. */
export function readTfDir(dir: string, cwd: string = process.cwd()): InputFile[] {
  const root = resolve(cwd, dir);
  const base = dir.replace(/\\/g, '/').replace(/\/+$/, '') || '.';
  const out: InputFile[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.tf')) {
        if (statSync(full).size > MAX_FILE_BYTES) throw new UsageError(`${displayName(full, cwd)} is larger than the limit and was not read.`);
        out.push({ name: `${base}/${relative(root, full).replace(/\\/g, '/')}`.replace(/^\.\//, ''), text: readFileSync(full, 'utf8') });
      }
    }
  };
  try {
    if (!statSync(root).isDirectory()) throw new UsageError(`${displayName(dir, cwd)} is not a directory.`);
    walk(root);
  } catch (err) {
    if (err instanceof UsageError) throw err;
    throw new UsageError(`Cannot read ${displayName(dir, cwd)}: ${messageOf(err)}`);
  }
  return out;
}


