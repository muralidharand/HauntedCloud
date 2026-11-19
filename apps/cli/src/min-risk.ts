import { UsageError } from './exit-codes';

/** `--min-risk`: an integer from 0 to 100, or no filter. */
export function parseMinRisk(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,3}$/.test(value.trim()) || Number(value) > 100) {
    throw new UsageError(`--min-risk must be an integer from 0 to 100 (got "${value}").`);
  }
  return Number(value);
}

/** `--top`: a positive integer. */
export function parseTop(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value.trim()) || Number(value) < 1) throw new UsageError(`--top must be a positive integer (got "${value}").`);
  return Number(value);
}
