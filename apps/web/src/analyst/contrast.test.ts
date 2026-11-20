import { describe, expect, it } from 'vitest';
import { colors, decoyNodeStyle, nodeTypeStyles } from './tokens';

/** WCAG 2.x relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('WCAG 2.2 AA contrast of the tokens', () => {
  const text: Array<[string, string, string]> = [
    ['text', 'background', ''],
    ['text', 'surface', ''],
    ['text', 'surface-raised', ''],
    ['text-muted', 'background', ''],
    ['text-muted', 'surface', ''],
    ['text-muted', 'surface-raised', ''],
    ['accent-hover', 'surface', ''],
    ['accent-hover', 'surface-raised', ''],
  ];
  for (const [fg, bg] of text) {
    it(`${fg} on ${bg} is at least 4.5:1`, () => {
      expect(contrast(colors[fg as keyof typeof colors], colors[bg as keyof typeof colors])).toBeGreaterThanOrEqual(4.5);
    });
  }

  const nonText = ['accent', 'critical', 'crown-jewel', 'blast', 'choke-point'] as const;
  for (const fg of nonText) {
    for (const bg of ['background', 'surface'] as const) {
      it(`${fg} on ${bg} is at least 3:1`, () => {
        expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(3);
      });
    }
  }

  for (const [type, style] of Object.entries(nodeTypeStyles)) {
    it(`node fill ${type} on background is at least 3:1`, () => {
      expect(contrast(style.fill, colors.background)).toBeGreaterThanOrEqual(3);
    });
  }

  it('node fill decoy on background is at least 3:1', () => {
    expect(contrast(decoyNodeStyle.fill, colors.background)).toBeGreaterThanOrEqual(3);
  });

  it('border is visible against the background (informational lower bound 1.1:1)', () => {
    expect(contrast(colors.border, colors.background)).toBeGreaterThan(1.1);
  });
});
