/** Creates the Phaser game for one maze view. Loaded by dynamic import only (client side). */
import * as Phaser from 'phaser';
import { colors } from '../../analyst/tokens';
import { MazeScene, type Snapshot, type SceneHandlers } from './MazeScene';
import { hexToNumber } from './textures';

export interface MazeGame {
  setSnapshot(snapshot: Snapshot): void;
  screenPosition(id: string): { x: number; y: number } | null;
  cellPosition(c: number, r: number): { x: number; y: number };
  zoom(): number;
  viewAll(): void;
  /** Alpha of the player marker as last drawn (1 when there is none). */
  markerAlpha(): number;
  /** Number of Phaser tweens running now (the tests check there are none under reduced motion). */
  activeTweens(): number;
  fogState(): { room: string; hop: number; alpha: number }[];
  ambientState(): { torches: number; fogEmitting: boolean; fogParticles: number };
  destroy(): void;
}

/** Start the game inside `parent`. Rejects when the browser cannot create a canvas or WebGL context. */
export function createMazeGame(parent: HTMLElement, handlers: SceneHandlers): Promise<MazeGame> {
  return new Promise((resolve, reject) => {
    try {
      let game: Phaser.Game | null = null;
      const scene = new MazeScene({
        ...handlers,
        onError: () => reject(new Error('the maze assets could not be loaded')),
        onReady: () => {
          resolve({
            setSnapshot: (s) => scene.setSnapshot(s),
            screenPosition: (id) => scene.screenPosition(id),
            cellPosition: (c, r) => scene.cellPosition(c, r),
            zoom: () => scene.zoom,
            viewAll: () => scene.viewAll(),
            markerAlpha: () => scene.markerAlphaDrawn,
            activeTweens: () => scene.tweens.getTweens().length,
            fogState: () => scene.fogState(),
            ambientState: () => scene.ambientState(),
            destroy: () => game?.destroy(true),
          });
        },
      });
      game = new Phaser.Game({
        type: Phaser.AUTO,
        parent,
        backgroundColor: hexToNumber(colors.background),
        pixelArt: true,
        audio: { noAudio: true },
        banner: false,
        scale: { mode: Phaser.Scale.RESIZE, width: parent.clientWidth || 800, height: parent.clientHeight || 600 },
        scene: [scene],
      });
    } catch (error) {
      reject(error);
    }
  });
}