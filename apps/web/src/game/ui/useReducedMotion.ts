'use client';
import { useSyncExternalStore } from 'react';
import { reducedMotionStore } from '../render/motion';

/** True when reduced motion is on (OS setting or the in-game toggle); re-renders when either changes. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(reducedMotionStore.subscribe, reducedMotionStore.get, reducedMotionStore.getServerSnapshot);
}
