import { MAX_FILE_BYTES } from '@hauntedcloud/engine';
import type { UiDiagnostic } from './load';

export type ReadOutcome = { ok: true; text: string } | { ok: false; diagnostics: UiDiagnostic[] };

const MB = 1024 * 1024;

export function limitMessage(): string {
  return `The file is larger than the limit of ${MAX_FILE_BYTES / MB} MB and was not read.`;
}

/**
 * Read an uploaded file in memory. A file over MAX_FILE_BYTES is refused before it is read.
 * The content is never stored anywhere.
 */
export async function readUpload(file: Pick<File, 'name' | 'size' | 'text'>): Promise<ReadOutcome> {
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, diagnostics: [{ severity: 'error', origin: 'upload', message: limitMessage(), file: file.name }] };
  }
  try {
    return { ok: true, text: await file.text() };
  } catch {
    return { ok: false, diagnostics: [{ severity: 'error', origin: 'upload', message: 'The file could not be read.', file: file.name }] };
  }
}
