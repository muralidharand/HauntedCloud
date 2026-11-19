/** A tiny style object: identity when colour is off, `chalk` when on. */
import { Chalk } from 'chalk';

export interface Style {
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  yellow(text: string): string;
  green(text: string): string;
  cyan(text: string): string;
}

const id = (t: string): string => t;
export const PLAIN_STYLE: Style = { bold: id, dim: id, red: id, yellow: id, green: id, cyan: id };

export function makeStyle(color: boolean): Style {
  if (!color) return PLAIN_STYLE;
  const c = new Chalk({ level: 1 });
  return { bold: c.bold, dim: c.dim, red: c.red, yellow: c.yellow, green: c.green, cyan: c.cyan };
}
