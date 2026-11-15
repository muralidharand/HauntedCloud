/**
 * Offer a text file for download. The file is built in the browser from the engine's patch text; nothing is
 * uploaded and nothing is written anywhere else.
 */
export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** `remediation-<label>.<ext>` with the label reduced to characters that are safe in a file name. */
export function patchFileName(label: string, extension: 'diff' | 'txt'): string {
  const safe = label.replace(/\.[A-Za-z0-9]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'plan';
  return `remediation-${safe}.${extension}`;
}
