import type { Line2 } from '@data-exp-lab/layers';

/** The shape of `il-boundaries.json`, written by `npm run boundaries`. */
export interface BoundaryData {
  source: string;
  vintage: number;
  state: Line2[];
  county: Line2[];
}
