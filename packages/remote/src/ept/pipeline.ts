/** Fetches EPT nodes and turns them into scene-ready points. No DOM access. */
import type { LazPerf } from 'laz-perf';
import type { SceneTransform } from '@data-exp-lab/geo';
import type { Vec3 } from '@data-exp-lab/core';
import type { PointCloudData } from '@data-exp-lab/layers';
import type { Progress, RemoteFetch } from '../types.ts';
import { decodeLaz, type DecodeOptions } from './decode.ts';
import { contains } from './geometry.ts';
import type { Ring } from './index.ts';

export const NODE_CONCURRENCY = 6;

const METERS_PER_FOOT = 0.3048;

/** Where to keep points, EPSG:3857: inside `include`, if given, and outside every polygon of `exclude`. */
export interface PointClip {
  include?: Ring;
  exclude?: Ring[][];
}

export interface NodeRequest extends PointClip {
  url: string;
  scale: Vec3;
  offset: Vec3;
}

function keeps({ include, exclude = [] }: PointClip, point: number[]): boolean {
  if (include && !contains([include], point)) return false;
  return !exclude.some((polygon) => contains(polygon, point));
}

export interface PipelineContext {
  lazPerf: LazPerf;
  transform: Pick<SceneTransform, 'toSceneBatch'>;
  /** Scene coordinates to subtract; z in feet. */
  origin: Vec3;
}

export type NodePoints = Pick<PointCloudData, 'positions' | 'elevations'>;

/** One node's points; those outside `clip` or that cannot be transformed are dropped. */
export function processNode(
  data: ArrayBuffer,
  options: DecodeOptions,
  { lazPerf, transform, origin }: PipelineContext,
  clip: PointClip = {},
): NodePoints {
  const { x, y, z } = decodeLaz(lazPerf, data, options);
  if (clip.include || clip.exclude?.length) {
    for (let i = 0; i < x.length; i++) {
      if (!keeps(clip, [x[i], y[i]])) x[i] = NaN;
    }
  }
  transform.toSceneBatch(x, y);

  const positions = new Float32Array(3 * x.length);
  const elevations = new Float32Array(x.length);
  let kept = 0;
  for (let i = 0; i < x.length; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue;
    const feet = z[i] / METERS_PER_FOOT;
    // Subtracted in double precision: scene coordinates are too large for Float32.
    positions[3 * kept] = x[i] - origin[0];
    positions[3 * kept + 1] = y[i] - origin[1];
    positions[3 * kept + 2] = feet - origin[2];
    elevations[kept] = feet;
    kept++;
  }
  return { positions: positions.subarray(0, 3 * kept), elevations: elevations.subarray(0, kept) };
}

export function concatPoints(parts: readonly NodePoints[], origin: Vec3): PointCloudData {
  const count = parts.reduce((sum, p) => sum + p.elevations.length, 0);
  const positions = new Float32Array(3 * count);
  const elevations = new Float32Array(count);
  let n = 0;
  for (const part of parts) {
    positions.set(part.positions, 3 * n);
    elevations.set(part.elevations, n);
    n += part.elevations.length;
  }
  return { positions, origin: [...origin], elevations };
}

export interface LoadedNodes {
  data: PointCloudData;
  /** Compressed size of each node, in the order of `nodes`. */
  nodeBytes: number[];
}

/** Points come out in the order of `nodes`. The first failure aborts the other requests. */
export async function loadNodes(
  nodes: readonly NodeRequest[],
  groundOnly: boolean,
  context: PipelineContext & { fetch: RemoteFetch },
  signal: AbortSignal,
  onProgress: (p: Progress) => void,
  concurrency = NODE_CONCURRENCY,
): Promise<LoadedNodes> {
  signal.throwIfAborted();
  const failed = new AbortController();
  const either = AbortSignal.any([signal, failed.signal]);
  const parts = new Array<NodePoints>(nodes.length);
  const nodeBytes = new Array<number>(nodes.length).fill(0);
  let next = 0;
  let done = 0;
  let points = 0;
  const report = () => onProgress({ loaded: done, total: nodes.length, unit: 'tiles', points });

  async function load(index: number): Promise<void> {
    const { url, scale, offset, include, exclude } = nodes[index];
    const response = await context.fetch(url, { signal: either });
    if (!response.ok) throw new Error(`Failed to load ${url}: HTTP ${response.status}`);
    const data = await response.arrayBuffer();
    either.throwIfAborted();
    nodeBytes[index] = data.byteLength;
    try {
      parts[index] = processNode(data, { scale, offset, groundOnly }, context, { include, exclude });
    } catch (err) {
      // wasm failures are not always Error instances.
      throw new Error(`Failed to decode ${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
    done++;
    points += parts[index].elevations.length;
    report();
  }

  async function lane(): Promise<void> {
    while (next < nodes.length) {
      either.throwIfAborted();
      await load(next++);
    }
  }

  report();
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, nodes.length) }, lane));
  } catch (err) {
    failed.abort();
    throw err;
  }
  return { data: concatPoints(parts, context.origin), nodeBytes };
}
