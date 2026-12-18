/** Entwine Point Tile (EPT) metadata and lazy hierarchy loading. */
import type { Vec3 } from '@data-exp-lab/core';
import type { RemoteFetch } from '../types';

/** [xmin, ymin, zmin, xmax, ymax, zmax]: x/y in EPSG:3857, z in meters. */
export type Bounds3 = [number, number, number, number, number, number];

/** The fields of `ept.json` that are read. */
export interface EptJson {
  bounds: Bounds3;
  boundsConforming: Bounds3;
  span: number;
  points: number;
  dataType: string;
  hierarchyType: string;
  srs: { horizontal?: string };
  schema: { name: string; size?: number; scale?: number; offset?: number }[];
}

export interface EptMetadata {
  /** The cube that the octree divides. */
  cube: Bounds3;
  boundsConforming: Bounds3;
  /** Grid cells along each edge of a node. */
  span: number;
  points: number;
  /** A raw X/Y/Z value times `scale` plus `offset` is the coordinate. */
  scale: Vec3;
  offset: Vec3;
  /** Uncompressed bytes per point: the sum of the schema's dimension sizes, if all are given. */
  pointBytes?: number;
}

export interface EptNode {
  /** `D-X-Y-Z`: depth and position in the octree. */
  key: string;
  points: number;
}

export const ROOT_KEY = '0-0-0-0';

function isBounds(value: unknown): value is Bounds3 {
  return (
    Array.isArray(value) &&
    value.length === 6 &&
    value.every((v) => Number.isFinite(v)) &&
    [0, 1, 2].every((i) => value[i] < value[i + 3])
  );
}

export function parseEptMetadata(value: unknown): EptMetadata {
  const fail = (reason: string) => new Error(`Unsupported ept.json: ${reason}.`);
  if (typeof value !== 'object' || value === null) throw fail('not an object');
  const json = value as Partial<EptJson>;
  if (json.dataType !== 'laszip') throw fail(`dataType is ${JSON.stringify(json.dataType)}, not "laszip"`);
  if (json.hierarchyType !== 'json') {
    throw fail(`hierarchyType is ${JSON.stringify(json.hierarchyType)}, not "json"`);
  }
  if (json.srs?.horizontal !== '3857') {
    throw fail(`srs.horizontal is ${JSON.stringify(json.srs?.horizontal)}, not "3857"`);
  }
  const { bounds, boundsConforming, span, points, schema } = json;
  if (!isBounds(bounds)) throw fail('bad bounds');
  if (!isBounds(boundsConforming)) throw fail('bad boundsConforming');
  if (typeof span !== 'number' || !Number.isInteger(span) || span <= 0) throw fail('bad span');
  if (typeof points !== 'number' || !Number.isFinite(points) || points < 0) throw fail('bad points');
  if (!Array.isArray(schema)) throw fail('no schema');

  const axes = ['X', 'Y', 'Z'].map((name) => {
    const dimension = schema.find((d) => d.name === name);
    if (!dimension) throw fail(`no ${name} dimension in the schema`);
    // EPT leaves out a scale of 1 and an offset of 0.
    const { scale = 1, offset = 0 } = dimension;
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(offset)) {
      throw fail(`bad scale or offset for ${name}`);
    }
    return { scale, offset };
  });

  const sizes = schema.map((d) => d.size);
  const pointBytes = sizes.every((v) => typeof v === 'number' && Number.isInteger(v) && v > 0)
    ? (sizes as number[]).reduce((a, b) => a + b, 0)
    : undefined;

  return {
    cube: bounds,
    boundsConforming,
    span,
    points,
    scale: [axes[0].scale, axes[1].scale, axes[2].scale],
    offset: [axes[0].offset, axes[1].offset, axes[2].offset],
    ...(pointBytes !== undefined && { pointBytes }),
  };
}

function parseKey(key: string): [number, number, number, number] {
  const match = /^(\d+)-(\d+)-(\d+)-(\d+)$/.exec(key);
  if (match) {
    const [depth, x, y, z] = match.slice(1).map(Number);
    if ([x, y, z].every((v) => v < 2 ** depth)) return [depth, x, y, z];
  }
  throw new Error(`Bad EPT node key: ${JSON.stringify(key)}`);
}

export function nodeBounds(cube: Bounds3, key: string): Bounds3 {
  const [depth, ...position] = parseKey(key);
  const [x, y, z] = [0, 1, 2].map((i) => {
    const width = (cube[i + 3] - cube[i]) / 2 ** depth;
    const min = cube[i] + position[i] * width;
    return [min, min + width];
  });
  return [x[0], y[0], z[0], x[1], y[1], z[1]];
}

/** Point spacing in EPSG:3857 units; ground distance is about this times cos(latitude). */
export function nodeSpacing(cube: Bounds3, span: number, depth: number): number {
  return (cube[3] - cube[0]) / span / 2 ** depth;
}

interface Load<T> {
  promise: Promise<T>;
  controller: AbortController;
  waiters: number;
  settled: boolean;
}

/**
 * Loads each URL once and keeps the result. Concurrent callers share one request, which is aborted
 * only when all of them have given up. Failed and aborted loads are forgotten.
 */
class SharedLoads<T> {
  private readonly loads = new Map<string, Load<T>>();
  private readonly fetchFn: RemoteFetch;
  private readonly parse: (json: unknown, url: string) => T;

  constructor(fetchFn: RemoteFetch, parse: (json: unknown, url: string) => T) {
    this.fetchFn = fetchFn;
    this.parse = parse;
  }

  /** `onRequest` is called if this call is the one that makes the request. */
  async get(url: string, signal: AbortSignal, onRequest?: () => void): Promise<T> {
    signal.throwIfAborted();
    const existing = this.loads.get(url);
    const load = existing ?? this.start(url);
    if (!existing) onRequest?.();
    load.waiters++;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        if (--load.waiters === 0 && !load.settled) {
          this.loads.delete(url);
          load.controller.abort(signal.reason);
        }
        reject(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      load.promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  private start(url: string): Load<T> {
    const controller = new AbortController();
    const load: Load<T> = { promise: this.request(url, controller.signal), controller, waiters: 0, settled: false };
    this.loads.set(url, load);
    load.promise.then(
      () => (load.settled = true),
      () => {
        if (this.loads.get(url) === load) this.loads.delete(url);
      },
    );
    return load;
  }

  private async request(url: string, signal: AbortSignal): Promise<T> {
    const response = await this.fetchFn(url, { signal });
    if (!response.ok) throw new Error(`Failed to load ${url}: HTTP ${response.status}`);
    return this.parse(await response.json(), url);
  }
}

/** Point counts by node key; -1 means the node's subtree is in a file of its own. */
type HierarchyFile = Map<string, number>;

function parseHierarchyFile(json: unknown, url: string): HierarchyFile {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new Error(`Bad EPT hierarchy file: ${url}`);
  }
  const entries = Object.entries(json);
  if (!entries.every(([, count]) => Number.isInteger(count) && (count as number) >= -1)) {
    throw new Error(`Bad point count in EPT hierarchy file: ${url}`);
  }
  return new Map(entries as [string, number][]);
}

export class EptHierarchy {
  /** The project directory, with a trailing slash. */
  readonly baseUrl: string;
  private readonly files: SharedLoads<HierarchyFile>;

  constructor(baseUrl: string, fetchFn: RemoteFetch) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    this.files = new SharedLoads(fetchFn, parseHierarchyFile);
  }

  async getRoot(signal: AbortSignal): Promise<EptNode> {
    const file = await this.load(ROOT_KEY, signal);
    return { key: ROOT_KEY, points: file.get(ROOT_KEY)! };
  }

  /**
   * The existing children of a node; empty for a leaf or a node that does not exist.
   * `onSubtreeRequest` is called for each subtree file this call has to request.
   */
  async getChildren(key: string, signal: AbortSignal, onSubtreeRequest?: () => void): Promise<EptNode[]> {
    const [depth, x, y, z] = parseKey(key);

    // Follow the ancestors down from the root, switching files wherever the subtree is split off.
    let file = await this.load(ROOT_KEY, signal);
    for (let d = 0; d <= depth; d++) {
      const scale = 2 ** (depth - d);
      const ancestor = `${d}-${Math.floor(x / scale)}-${Math.floor(y / scale)}-${Math.floor(z / scale)}`;
      const count = file.get(ancestor);
      if (count === undefined) return [];
      if (count === -1) file = await this.load(ancestor, signal, onSubtreeRequest);
    }

    const keys: string[] = [];
    for (let i = 0; i < 8; i++) {
      const child = `${depth + 1}-${2 * x + (i & 1)}-${2 * y + ((i >> 1) & 1)}-${2 * z + (i >> 2)}`;
      if (file.has(child)) keys.push(child);
    }
    return Promise.all(
      keys.map(async (child) => {
        let points = file.get(child)!;
        if (points === -1) points = (await this.load(child, signal, onSubtreeRequest)).get(child)!;
        return { key: child, points };
      }),
    );
  }

  /** The hierarchy file rooted at `key`, which holds that node's own count. */
  private async load(key: string, signal: AbortSignal, onRequest?: () => void): Promise<HierarchyFile> {
    const url = `${this.baseUrl}ept-hierarchy/${key}.json`;
    const file = await this.files.get(url, signal, onRequest);
    if ((file.get(key) ?? -1) < 0) throw new Error(`EPT hierarchy file has no count for its root: ${url}`);
    return file;
  }
}

export interface EptDataset {
  metadata: EptMetadata;
  hierarchy: EptHierarchy;
}

/** Metadata and hierarchy per project, keyed by the URL of its `ept.json`. */
export class EptCache {
  private readonly metadata: SharedLoads<EptMetadata>;
  private readonly hierarchies = new Map<string, EptHierarchy>();
  private readonly fetchFn: RemoteFetch;

  constructor(fetchFn: RemoteFetch) {
    this.fetchFn = fetchFn;
    this.metadata = new SharedLoads(fetchFn, parseEptMetadata);
  }

  async open(eptUrl: string, signal: AbortSignal): Promise<EptDataset> {
    const metadata = await this.metadata.get(eptUrl, signal);
    let hierarchy = this.hierarchies.get(eptUrl);
    if (!hierarchy) {
      hierarchy = new EptHierarchy(new URL('.', eptUrl).href, this.fetchFn);
      this.hierarchies.set(eptUrl, hierarchy);
    }
    return { metadata, hierarchy };
  }
}

/** Lives as long as the page. */
export const eptCache = new EptCache((url, init) => fetch(url, init));
