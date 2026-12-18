/** USGS 3DEP lidar over the committed index of Illinois projects (`scripts/make-3dep-index.ts`). */
import { createEptFetcher, createEptSource, EptCache, measuredBytesPerPoint, type EptProject } from '@data-exp-lab/remote';
import ilIndex from './il-index.json';

const fetchEptPoints = createEptFetcher(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));

export const eptSource = createEptSource(
  { projects: ilIndex as unknown as EptProject[], cache: new EptCache((url, init) => fetch(url, init)), bytesPerPoint: measuredBytesPerPoint },
  fetchEptPoints,
);
