import type { Vec3 } from '@data-exp-lab/core';

/** `#rrggbb` as RGB in [0, 1]. */
export function hexToRgb(hex: string): Vec3 {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
