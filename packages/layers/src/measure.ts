/**
 * Measuring between two points in the scene: scene x and y in the CRS's unit, elevations in feet.
 */
import type { Vec3 } from '@data-exp-lab/core';
import type { HorizontalUnit } from './scaleBar.ts';

const FOOT = 0.3048;
const MILE = 5280;

export interface Measurement {
  /** Along the ground, scene units. */
  horizontal: number;
  /** From the first point to the second, feet: negative when the second is lower. */
  vertical: number;
  /** Straight between them, feet; null when the scene's unit is not known. */
  slant: number | null;
  /** Grid bearing from the first to the second, degrees clockwise from grid north (+y); null when one is above the other. */
  bearing: number | null;
  /** Degrees from the horizontal, down positive (a plunge); null when the scene's unit is not known or they are one point. */
  plunge: number | null;
}

export function measure(a: Vec3, b: Vec3, unit: HorizontalUnit): Measurement {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const vertical = b[2] - a[2];
  const horizontal = Math.hypot(dx, dy);
  const bearing = horizontal > 0 ? ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 : null;
  if (!(unit.metres > 0)) return { horizontal, vertical, slant: null, bearing, plunge: null };
  const groundFeet = (horizontal * unit.metres) / FOOT;
  const slant = Math.hypot(groundFeet, vertical);
  const plunge = slant > 0 ? (Math.atan2(-vertical, groundFeet) * 180) / Math.PI : null;
  return { horizontal, vertical, slant, bearing, plunge };
}

/** Three significant figures, which is as close as a click on a surface can be trusted. */
function figures(n: number): string {
  return Number(n.toPrecision(3)).toLocaleString();
}

/** A ground length in scene units: m or km, ft or mi, or plain units. */
export function formatLength(length: number, unit: HorizontalUnit): string {
  if (unit.name === 'units') return `${figures(length)} units`;
  return formatFeetOrMetres((length * unit.metres) / FOOT, unit);
}

/** A length in feet, written in the scene's system: m or km for a scene in metres, ft or mi for one in feet. */
export function formatFeetOrMetres(feet: number, unit: HorizontalUnit): string {
  if (unit.name === 'ft') return Math.abs(feet) >= MILE ? `${figures(feet / MILE)} mi` : `${figures(feet)} ft`;
  const m = feet * FOOT;
  return Math.abs(m) >= 1000 ? `${figures(m / 1000)} km` : `${figures(m)} m`;
}

/** The rows of a measurement's readout, label and value. */
export function measurementRows(m: Measurement, unit: HorizontalUnit): [string, string][] {
  const rows: [string, string][] = [['Along the ground', formatLength(m.horizontal, unit)]];
  rows.push(['Elevation change', `${m.vertical > 0 ? '+' : ''}${figures(m.vertical)} ft`]);
  if (m.slant !== null) rows.push(['Straight line', formatFeetOrMetres(m.slant, unit)]);
  if (m.bearing !== null) rows.push(['Grid bearing', `${Math.round(m.bearing) % 360}°`]);
  if (m.plunge !== null) rows.push(['Plunge', `${Math.abs(m.plunge).toFixed(1)}° ${m.plunge > 0 ? 'down' : m.plunge < 0 ? 'up' : ''}`.trim()]);
  return rows;
}
