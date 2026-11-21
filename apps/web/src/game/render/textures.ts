/**
 * Procedural pixel icons (original art, no external files). Colours come from the design tokens; darker and lighter
 * shades are computed from them. Each icon is a small bitmap: one character per pixel.
 */
import type Phaser from 'phaser';
import { colors, decoyNodeStyle, nodeTypeStyles } from '../../analyst/tokens';

export const hexToNumber = (hex: string): number => parseInt(hex.replace('#', ''), 16);

/** Scale each channel of a `#rrggbb` colour by `factor` (below 1 darkens, above 1 lightens, clamped). */
export function shade(hex: string, factor: number): number {
  const n = hexToNumber(hex);
  const ch = (shift: number): number => Math.max(0, Math.min(255, Math.round(((n >> shift) & 255) * factor)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export interface Icon {
  rows: string[];
  palette: Record<string, number>;
}

const OUTLINE = shade(colors.background, 1);
export const ICONS: Record<string, Icon> = {
  pumpkin: {
    rows: ['....gg....', '.....g....', '..oooooo..', '.ooOooOoo.', 'oooOooOooo', 'oooOooOooo', 'oooOooOooo', '.ooOooOoo.', '..oooooo..', '..........'],
    palette: { o: hexToNumber(colors['crown-jewel']), O: shade(colors['crown-jewel'], 0.65), g: hexToNumber(nodeTypeStyles.data.fill) },
  },
  door: {
    rows: ['..dddddd..', '.dDDDDDDd.', 'dDDDDDDDDd', 'dDDDDDDDDd', 'dDDDDDDkDd', 'dDDDDDDDDd', 'dDDDDDDDDd', 'dDDDDDDDDd', 'dDDDDDDDDd', 'dddddddddd'],
    palette: { d: hexToNumber(colors.critical), D: shade(colors.critical, 0.45), k: hexToNumber(colors.text) },
  },
  key: {
    rows: ['..kkk.....', '.k...k....', '.k...k....', '..kkk.....', '...k......', '...kk.....', '...k......', '...kk.....', '...k......', '..........'],
    palette: { k: hexToNumber(nodeTypeStyles.identity.fill) },
  },
  'cursed-key': {
    rows: ['..kkk.....', '.kXXXk....', '.kXXXk....', '..kkk.....', '...k......', '...kk.....', '...k......', '...kk.....', '...k......', '..........'],
    palette: { k: hexToNumber(colors.accent), X: hexToNumber(colors['accent-hover']) },
  },
  ward: {
    rows: ['....w.....', '...www....', '..wwwww...', '.wwwwwww..', '.wwwwwww..', '.wwwwwww..', '..wwwww...', '...www....', '....g.....', '..........'],
    palette: { w: hexToNumber(colors.text), g: hexToNumber(nodeTypeStyles.data.fill) },
  },
  'bridge-marker': {
    rows: ['..........', 'cccccccccc', '..........', 'c.c.c.c.c.', 'cccccccccc', 'c.c.c.c.c.', 'cccccccccc', '..........', '..........', '..........'],
    palette: { c: hexToNumber(colors['choke-point']) },
  },
  plus: {
    rows: ['....pp....', '....pp....', '....pp....', 'pppppppppp', 'pppppppppp', '....pp....', '....pp....', '....pp....', '..........', '..........'],
    palette: { p: hexToNumber(nodeTypeStyles.data.fill) },
  },
  // The decoy prop (theme: jack-o'-lantern). Unlit is dim, lit is bright with amber eyes and mouth; the text tag says the same in words.
  'lantern-unlit': {
    rows: ['....gg....', '.....g....', '..oooooo..', '.oooooooo.', 'oooxooxooo', 'oooxooxooo', 'oooooooooo', '.oxxxxxxo.', '..oooooo..', '..........'],
    palette: { o: shade(decoyNodeStyle.fill, 0.4), x: shade(decoyNodeStyle.fill, 0.15), g: shade(nodeTypeStyles.data.fill, 0.6) },
  },
  'lantern-lit': {
    rows: ['....gg....', '.....g....', '..oooooo..', '.oooooooo.', 'oooxooxooo', 'oooxooxooo', 'oooooooooo', '.oxxxxxxo.', '..oooooo..', '..........'],
    palette: { o: hexToNumber(decoyNodeStyle.fill), x: hexToNumber(colors['crown-jewel']), g: hexToNumber(nodeTypeStyles.data.fill) },
  },
  // Wall torch (ambient only, no meaning): a bracket and a flame.
  torch: {
    rows: ['....f.....', '...fFf....', '...fFf....', '....f.....', '...bbb....', '....b.....', '....b.....', '..........', '..........', '..........'],
    palette: { f: hexToNumber(colors['crown-jewel']), F: hexToNumber(colors.text), b: shade(colors['text-muted'], 0.7) },
  },
  ghost: {
    rows: ['..gggggg..', '.gggggggg.', 'ggxggggxgg', 'ggxggggxgg', 'gggggggggg', 'gggggggggg', 'gggggggggg', 'gggggggggg', 'g.gg.gg.gg', '..........'],
    palette: { g: hexToNumber(colors.text), x: hexToNumber(colors.background) },
  },
  dot: {
    rows: ['..........', '...dddd...', '..dddddd..', '.dddddddd.', '.dddddddd.', '.dddddddd.', '.dddddddd.', '..dddddd..', '...dddd...', '..........'],
    palette: { d: hexToNumber(colors.text) },
  },
  arrow: {
    rows: ['..a.......', '..aa......', '..aaa.....', '..aaaa....', '..aaaaa...', '..aaaa....', '..aaa.....', '..aa......', '..a.......', '..........'],
    palette: { a: hexToNumber(colors.text) },
  },
};

export const ICON_SIZE = 10;
export const ICON_KEYS = Object.keys(ICONS);

/** Draw every icon once into a texture named after it. Safe to call again (existing textures are kept). */
export function makeTextures(scene: Phaser.Scene): void {
  for (const [key, icon] of Object.entries(ICONS)) {
    if (scene.textures.exists(key)) continue;
    const g = scene.make.graphics({ x: 0, y: 0 }, false);
    // A one pixel dark outline keeps the icon readable on any tile: draw the silhouette shifted in four directions first.
    g.fillStyle(OUTLINE, 1);
    icon.rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (ch === '.') return;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) g.fillRect(x + dx + 1, y + dy + 1, 1, 1);
      });
    });
    icon.rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const colour = icon.palette[ch];
        if (ch === '.' || colour === undefined) return;
        g.fillStyle(colour, 1);
        g.fillRect(x + 1, y + 1, 1, 1);
      });
    });
    g.generateTexture(key, ICON_SIZE + 2, ICON_SIZE + 2);
    g.destroy();
  }
}
