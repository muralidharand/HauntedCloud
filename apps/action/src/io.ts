/** File reading for the action (it is an app, so it may use `fs`). Errors name the input and never carry absolute paths. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { MAX_FILE_BYTES } from '@hauntedcloud/engine';
import { InputError } from './inputs';

export interface InputFile {
  name: string;
  text: string;
}

/** Hidden directories (.git, provider caches) and 
ode_modules are not source. */
const skipDir = (name: string): boolean => name.startsWith('.') || name === 'node_modules';

const displayName = (path: string, cwd: string): string => {
  const rel = relative(cwd, resolve(cwd, path)).replace(/\\/g, '/');
  return rel === '' || rel.startsWith('..') ? path.replace(/\\/g, '/') : rel;
};

const messageOf = (err: unknown): string => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') return 'no such file or directory';
  if (code === 'EACCES' || code === 'EPERM') return 'permission denied';
  return code ?? (err instanceof Error ? err.name : 'unknown error');
};

export function readPlanFile(input: string, path: string, cwd: string): InputFile {
  const name = displayName(path, cwd);
  try {
    const full = resolve(cwd, path);
    const s = statSync(full);
    if (!s.isFile()) throw new InputError(input, `${name} is not a file.`);
    if (s.size > MAX_FILE_BYTES) throw new InputError(input, `${name} is larger than the limit of ${MAX_FILE_BYTES / (1024 * 1024)} MB.`);
    return { name, text: readFileSync(full, 'utf8') };
  } catch (err) {
    if (err instanceof InputError) throw err;
    throw new InputError(input, `cannot read ${name}: ${messageOf(err)}`);
  }
}

/** Every `.tf` file under `dir`, sorted, skipping hidden directories and `node_modules`. */
export function readTfFiles(input: string, dir: string, cwd: string): InputFile[] {
  const root = resolve(cwd, dir);
  const base = dir.replace(/\\/g, '/').replace(/\/+$/, '') || '.';
  const out: InputFile[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!skipDir(entry.name)) walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.tf')) {
        if (statSync(full).size > MAX_FILE_BYTES) throw new InputError(input, `${displayName(full, cwd)} is larger than the limit.`);
        out.push({ name: `${base}/${relative(root, full).replace(/\\/g, '/')}`.replace(/^\.\//, ''), text: readFileSync(full, 'utf8') });
      }
    }
  };
  try {
    if (!statSync(root).isDirectory()) throw new InputError(input, `${displayName(dir, cwd)} is not a directory.`);
    walk(root);
  } catch (err) {
    if (err instanceof InputError) throw err;
    throw new InputError(input, `cannot read ${displayName(dir, cwd)}: ${messageOf(err)}`);
  }
  return out;
}
