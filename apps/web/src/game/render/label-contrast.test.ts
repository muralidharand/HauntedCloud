import { describe, expect, it } from 'vitest';
import { colors } from '../../analyst/tokens';
import { LABEL_PX, MIN_FITTED_ZOOM, MIN_LABEL_SCREEN_PX } from './labels';
import { VIGNETTE_ALPHA } from './motion';

const channel = (hex: string, i: number): number => {
  const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

// Room names, type labels and corridor labels are drawn as `text` on a `surface` plate (never on the tile art, a fill or the red fog),
// so their contrast does not depend on what is behind them.
describe('room and corridor labels are readable', () => {
  it('text on its plate meets WCAG AA for small text (4.5:1)', () => {
    expect(contrast(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
  });
  it('is at least 11 px on screen at the smallest zoom the maze is fitted at', () => {
    expect(LABEL_PX * MIN_FITTED_ZOOM).toBeGreaterThanOrEqual(MIN_LABEL_SCREEN_PX);
  });
  it('the plate stays distinct from the page behind it (surface is not the background)', () => {
    expect(colors.surface).not.toBe(colors.background);
  });
});

/** `top` drawn over `base` at `alpha` (sRGB, the way the browser composites the vignette). */
const over = (base: string, top: string, alpha: number): string =>
  `#${[0, 1, 2].map((i) => Math.round(parseInt(base.slice(1 + i * 2, 3 + i * 2), 16) * (1 - alpha) + parseInt(top.slice(1 + i * 2, 3 + i * 2), 16) * alpha).toString(16).padStart(2, '0')).join('')}`;

describe('the ambient vignette never makes a label unreadable', () => {
  it('at the darkest corner, label text on its plate still meets 4.5:1', () => {
    const text = over(colors.text, colors.background, VIGNETTE_ALPHA);
    const plate = over(colors.surface, colors.background, VIGNETTE_ALPHA);
    expect(contrast(text, plate)).toBeGreaterThanOrEqual(4.5);
  });
});