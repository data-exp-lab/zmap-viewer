/** Fetches a planned DEM image and decodes it into a positioned grid. */
import { fromArrayBuffer } from 'geotiff';
import type { RemoteFetch } from '@data-exp-lab/remote';
import type { DemPlan, DemRequest } from './plan';

/** Pixel (column, row) is centered at (x0 + (column + 0.5) dx, y0 - (row + 0.5) dy). */
export interface DemGrid {
  width: number;
  height: number;
  /** West edge, EPSG:3857. */
  x0: number;
  /** North edge, EPSG:3857. */
  y0: number;
  dx: number;
  /** Positive: rows run north to south. */
  dy: number;
  /** Elevations in feet, row-major; NaN where there is no data. */
  values: Float32Array;
}

async function serviceError(response: Response): Promise<Error> {
  const text = await response.text();
  let detail: string | undefined;
  try {
    const { error } = JSON.parse(text) as { error?: { message?: string; details?: string[] } };
    detail = [error?.message, ...(error?.details ?? [])].filter(Boolean).join(' ');
  } catch {
    // Not JSON: the status or content type has to do.
  }
  const reason = response.ok
    ? `returned ${response.headers.get('content-type') ?? 'an unknown content type'} instead of a TIFF`
    : `failed with HTTP ${response.status}`;
  return new Error(`The DEM request ${reason}${detail ? `: ${detail}` : '.'}`);
}

async function decode(data: ArrayBuffer, request: DemRequest, signal: AbortSignal): Promise<DemGrid> {
  const image = await (await fromArrayBuffer(data, signal)).getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const [band] = await image.readRasters({ samples: [0], signal });
  const values = Float32Array.from(band as ArrayLike<number>, (v) => (Number.isFinite(v) && v > 0 ? v : NaN));

  const [tie] = await image.getTiePoints();
  const scale = image.fileDirectory.hasTag('ModelPixelScale')
    ? await image.fileDirectory.loadValue('ModelPixelScale')
    : undefined;
  if (tie && scale) {
    const [dx, dy] = scale;
    return { width, height, x0: tie.x - tie.i * dx, y0: tie.y + tie.j * dy, dx, dy, values };
  }
  const [xmin, ymin, xmax, ymax] = request.bbox;
  return { width, height, x0: xmin, y0: ymax, dx: (xmax - xmin) / width, dy: (ymax - ymin) / height, values };
}

export async function fetchDemGrid(
  plan: Pick<DemPlan, 'request'>,
  fetchFn: RemoteFetch,
  signal: AbortSignal,
): Promise<DemGrid> {
  const { request } = plan;
  if (!request) throw new Error('The view is outside the coverage of the DEM.');
  signal.throwIfAborted();
  const response = await fetchFn(request.url, { signal });
  if (!response.ok || !/tiff/i.test(response.headers.get('content-type') ?? '')) {
    throw await serviceError(response);
  }
  const data = await response.arrayBuffer();
  signal.throwIfAborted();
  const grid = await decode(data, request, signal);
  signal.throwIfAborted();
  return grid;
}
