/**
 * Plain strings for display. React escapes text, and `dangerouslySetInnerHTML` is banned by lint,
 * so this only decides WHAT is shown: objects are never rendered, and anything shaped like a
 * redacted value is shown as "[redacted]".
 */
export const REDACTED_TEXT = '[redacted]';

export function displayText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object' && value !== null && (value as { redacted?: unknown }).redacted === true) return REDACTED_TEXT;
  return '';
}

/** "line unknown" for 0 or missing, otherwise the number. */
export function displayLine(line: number | undefined): string {
  return line === undefined || line <= 0 ? 'line unknown' : `line ${line}`;
}

export function formatScore(value: number): string {
  return value.toFixed(2);
}
