/** Checks for values that arrive untrusted (files, peers, Python). */
import type { Vec3 } from './geometry.ts';

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
export const isVec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every(isNum);
