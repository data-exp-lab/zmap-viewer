/** Plans an `exportImage` request against the ISGS statewide lidar DEM for a view footprint. */
import type { SceneTransform } from '../../geo/crs';
import type { Footprint } from '../../scene/footprint';
import type { RemotePlan } from '../types';

export const DEM_SERVICE_URL =
  'https://data.isgs.illinois.edu/arcgis/rest/services/Elevation/IL_Statewide_Lidar_DEM_WGS/ImageServer';

/** [xmin, ymin, xmax, ymax], EPSG:3857. */
export type Bbox = [number, number, number, number];

export const DEM_EXTENT: Bbox = [-10189002.6, 4434615.0, -9737541.8, 5239029.6];

/** In EPSG:3857 units, which are larger than ground meters by 1/cos(latitude). */
export const DEM_NATIVE_PIXEL = 0.3048;

export const DEM_MAX_WIDTH = 15000;
export const DEM_MAX_HEIGHT = 4100;

const BYTES_PER_PIXEL = 4;

export interface DemSettings {
  /** Pixels above which fetching needs a confirmation. */
  budgetPixels: number;
  /** DEM pixel size relative to the size of a screen pixel on the ground. */
  resolutionFactor: number;
}

export const DEFAULT_DEM_SETTINGS: DemSettings = { budgetPixels: 1_000_000, resolutionFactor: 1 };

export interface DemRequest {
  url: string;
  bbox: Bbox;
  width: number;
  height: number;
}

export interface DemPlan extends RemotePlan {
  /** Null when the view is outside the DEM's extent. */
  request: DemRequest | null;
}

export function exportImageUrl(bbox: Bbox, width: number, height: number): string {
  const params = new URLSearchParams({
    bbox: bbox.join(','),
    bboxSR: '3857',
    imageSR: '3857',
    size: `${width},${height}`,
    format: 'tiff',
    pixelType: 'F32',
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  });
  return `${DEM_SERVICE_URL}/exportImage?${params}`;
}

function outsideCoverage(): DemPlan {
  return {
    estimate: { points: 0, bytes: 0, requests: 0, note: 'outside coverage' },
    overBudget: false,
    summary: 'The view is outside the coverage of the DEM.',
    request: null,
  };
}

export function planDem(
  footprint: Footprint,
  transform: Pick<SceneTransform, 'fromScene' | 'sceneToLonLat'>,
  settings: DemSettings = DEFAULT_DEM_SETTINGS,
): DemPlan {
  const corners = footprint.corners
    .map(([x, y]) => transform.fromScene(x, y))
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const latitude = transform.sceneToLonLat(...footprint.center)[1];
  if (corners.length === 0 || !Number.isFinite(latitude)) return outsideCoverage();

  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const bbox: Bbox = [
    Math.max(Math.min(...xs), DEM_EXTENT[0]),
    Math.max(Math.min(...ys), DEM_EXTENT[1]),
    Math.min(Math.max(...xs), DEM_EXTENT[2]),
    Math.min(Math.max(...ys), DEM_EXTENT[3]),
  ];
  const spanX = bbox[2] - bbox[0];
  const spanY = bbox[3] - bbox[1];
  if (spanX <= 0 || spanY <= 0) return outsideCoverage();

  const mercatorPerGround = 1 / Math.cos((latitude * Math.PI) / 180);
  let pixel = Math.max(DEM_NATIVE_PIXEL, footprint.groundMetersPerPixel * settings.resolutionFactor * mercatorPerGround);
  pixel *= Math.max(1, spanX / pixel / DEM_MAX_WIDTH, spanY / pixel / DEM_MAX_HEIGHT);

  const width = Math.max(1, Math.round(spanX / pixel));
  const height = Math.max(1, Math.round(spanY / pixel));
  const points = width * height;
  const groundPixel = pixel / mercatorPerGround;

  return {
    estimate: { points, bytes: BYTES_PER_PIXEL * points, requests: 1 },
    overBudget: points > settings.budgetPixels,
    summary: `${width} × ${height} DEM pixels, ${Number(groundPixel.toPrecision(3))} m on the ground`,
    request: { url: exportImageUrl(bbox, width, height), bbox, width, height },
  };
}
