/**
 * A scale bar standing in the scene: a striped post, like a drilled hole, with its elevations
 * labelled, and two striped arms along the ground at its top that measure distance along x and y.
 * Scene x and y; elevations in feet.
 */
import type { Bounds, Vec3 } from '@data-exp-lab/core';

/** Where the bar stands and how it is divided. */
export interface ScaleBarSpec {
  /** The post's foot on the ground, scene x and y. */
  x: number;
  y: number;
  /** The post's ends, feet: multiples of `step`. */
  bottom: number;
  top: number;
  /** Feet between the post's stripes. */
  step: number;
  /** The arms' length and their stripes' length, scene units; the arms run along +x and +y at `top`. */
  arm: number;
  armStep: number;
  /** What a scene unit is called, and how many of them make one of that unit. */
  unit: HorizontalUnit;
}

export interface HorizontalUnit {
  /** Metres in one scene unit; 0 when it is not known. */
  metres: number;
  /** `m`, `ft` or `units` (unknown). */
  name: 'm' | 'ft' | 'units';
}

export interface ScaleBarLabel {
  /** Where it is, scene coordinates, feet. */
  at: Vec3;
  text: string;
  /** `post` labels sit beside the post, `arm` labels past an arm's end. */
  kind: 'post' | 'arm';
}

const FOOT = 0.3048;
const US_FOOT = 1200 / 3937;
const MILE = 5280;

/** The unit to measure distances along the ground in, from the metres in a scene unit (0 or NaN if unknown). */
export function horizontalUnit(metresPerUnit: number): HorizontalUnit {
  if (!(metresPerUnit > 0)) return { metres: 0, name: 'units' };
  if (Math.abs(metresPerUnit - FOOT) < 1e-6 || Math.abs(metresPerUnit - US_FOOT) < 1e-6) return { metres: metresPerUnit, name: 'ft' };
  return { metres: metresPerUnit, name: 'm' };
}

/** The smallest of 1, 2 or 5 times a power of ten that divides `span` into at most `most` parts. */
export function niceStep(span: number, most: number): number {
  if (!(span > 0) || !(most >= 1)) return 0;
  const raw = span / most;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * power >= raw * (1 - 1e-9)) return m * power;
  return 10 * power;
}

/** The longest of 1, 2 or 5 times a power of ten no longer than `max`. */
function niceLength(max: number): number {
  if (!(max > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(max) + 1e-9);
  for (const m of [5, 2, 1]) if (m * power <= max * (1 + 1e-9)) return m * power;
  return power;
}

/** Most stripes on the post. */
const POST_STRIPES = 10;

/**
 * The bar for a scene `domain` (scene x/y, feet), standing at `at` or else at the domain's
 * south-west corner. Its post spans the domain's elevations; each arm is a round length about
 * half the domain's narrower side, in metres, or in feet or miles for a scene in feet.
 */
export function scaleBarSpec(domain: Bounds, at: readonly [number, number] | null, unit: HorizontalUnit): ScaleBarSpec {
  const [x0, x1, y0, y1, z0, z1] = domain;
  const step = niceStep(Math.max(z1 - z0, 1), POST_STRIPES);
  let bottom = Math.floor(z0 / step) * step;
  let top = Math.ceil(z1 / step) * step;
  if (top <= bottom) top = bottom + step;
  // Rounding can add a stripe at each end; keep at most POST_STRIPES.
  while ((top - bottom) / step > POST_STRIPES + 1e-9) {
    if (top - z1 > z0 - bottom) top -= step;
    else bottom += step;
  }
  let perUnit = unit.metres > 0 ? (unit.name === 'ft' ? unit.metres / FOOT : unit.metres) : 1;
  const across = Math.max(Math.min(x1 - x0, y1 - y0), Math.max(x1 - x0, y1 - y0) / 10, 1e-9);
  // Feet past a mile are measured in round miles.
  if (unit.name === 'ft' && (across / 2) * perUnit >= MILE) perUnit /= MILE;
  const lengthInUnit = niceLength((across / 2) * perUnit);
  const arm = lengthInUnit / perUnit;
  const lead = Math.round(lengthInUnit / 10 ** Math.floor(Math.log10(lengthInUnit) + 1e-9));
  const armStep = arm / (lead === 2 ? 4 : 5);
  return { x: at ? at[0] : x0, y: at ? at[1] : y0, bottom, top, step, arm, armStep, unit };
}

/** A distance in a unit, as it is written on the bar: km past 1000 m, miles at whole miles past a mile. */
export function formatDistance(length: number, unit: HorizontalUnit): string {
  if (unit.name === 'units') return `${trim(length)} units`;
  if (unit.name === 'm') {
    const m = length * unit.metres;
    return m >= 1000 ? `${trim(m / 1000)} km` : `${trim(m)} m`;
  }
  const ft = (length * unit.metres) / FOOT;
  const miles = ft / MILE;
  return miles >= 1 && Math.abs(miles - Math.round(miles)) < 1e-6 ? `${Math.round(miles)} mi` : `${trim(ft)} ft`;
}

const trim = (n: number): string => Number(n.toPrecision(6)).toLocaleString();

/** Feet, as the post's labels write them. */
export function formatElevation(z: number): string {
  return `${trim(z)} ft`;
}

export interface ScaleBarGeometry {
  /** xyz, scene coordinates less `origin`. */
  points: Float32Array;
  /** vtk line cells: 2, a, b for each stripe. */
  lines: Uint32Array;
  /** Per stripe: 0 for a dark stripe, 1 for a light one. */
  shades: Uint8Array;
  origin: Vec3;
}

/** The stripes of the post and the two arms, as line segments. */
export function scaleBarGeometry(spec: ScaleBarSpec): ScaleBarGeometry {
  const origin: Vec3 = [spec.x, spec.y, spec.top];
  const segments: [Vec3, Vec3, number][] = [];
  const posts = Math.round((spec.top - spec.bottom) / spec.step);
  for (let k = 0; k < posts; k++) {
    const a = spec.top - k * spec.step;
    segments.push([[0, 0, a - spec.top], [0, 0, a - spec.step - spec.top], k % 2]);
  }
  const arms = spec.armStep > 0 ? Math.round(spec.arm / spec.armStep) : 0;
  for (let k = 0; k < arms; k++) {
    const a = k * spec.armStep;
    const b = (k + 1) * spec.armStep;
    segments.push([[a, 0, 0], [b, 0, 0], k % 2]);
    segments.push([[0, a, 0], [0, b, 0], k % 2]);
  }
  const points = new Float32Array(segments.length * 6);
  const lines = new Uint32Array(segments.length * 3);
  const shades = new Uint8Array(segments.length);
  segments.forEach(([a, b, shade], k) => {
    points.set([...a, ...b], 6 * k);
    lines.set([2, 2 * k, 2 * k + 1], 3 * k);
    shades[k] = shade;
  });
  return { points, lines, shades, origin };
}

/** The post's elevations at each stripe boundary, and each arm's length at its end. */
export function scaleBarLabels(spec: ScaleBarSpec): ScaleBarLabel[] {
  const labels: ScaleBarLabel[] = [];
  const posts = Math.round((spec.top - spec.bottom) / spec.step);
  for (let k = 0; k <= posts; k++) {
    const z = spec.top - k * spec.step;
    labels.push({ at: [spec.x, spec.y, z], text: formatElevation(z), kind: 'post' });
  }
  const text = formatDistance(spec.arm, spec.unit);
  labels.push({ at: [spec.x + spec.arm, spec.y, spec.top], text, kind: 'arm' });
  labels.push({ at: [spec.x, spec.y + spec.arm, spec.top], text, kind: 'arm' });
  return labels;
}

export interface PlacedLabel {
  text: string;
  /** A scale bar's label, or a measurement's length. */
  kind: ScaleBarLabel['kind'] | 'measure';
  /** CSS pixels from the viewport's top-left. */
  x: number;
  y: number;
}

/**
 * The labels that fit: post labels closer than `gap` pixels to one already kept are dropped, the
 * ends of the post kept first, so the post stays readable seen from above or far away.
 */
export function thinLabels(labels: readonly PlacedLabel[], gap: number): PlacedLabel[] {
  const posts = labels.filter((l) => l.kind === 'post');
  const order = posts.length > 1 ? [0, posts.length - 1, ...posts.keys()].filter((k, i, a) => a.indexOf(k) === i) : [...posts.keys()];
  const kept: PlacedLabel[] = [];
  for (const k of order) {
    const l = posts[k];
    if (kept.every((m) => Math.hypot(m.x - l.x, m.y - l.y) >= gap)) kept.push(l);
  }
  const sorted = posts.filter((l) => kept.includes(l));
  return [...sorted, ...labels.filter((l) => l.kind !== 'post')];
}
