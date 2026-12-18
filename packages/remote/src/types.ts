import type { SceneTransform, Footprint } from '@data-exp-lab/geo';
import type { Point2 } from '@data-exp-lab/core';
import type { Vec3 } from '@data-exp-lab/core';
import type { LayerData } from '@data-exp-lab/layers';
import type { LayerKind } from '@data-exp-lab/layers';

interface SettingBase {
  /** Property of the source's settings object. */
  key: string;
  label: string;
  unit?: string;
}

export interface NumberSettingField extends SettingBase {
  type: 'number';
  min?: number;
  max?: number;
  step?: number;
  default: number;
}

export interface CheckboxSettingField extends SettingBase {
  type: 'checkbox';
  default: boolean;
}

export type SettingField = NumberSettingField | CheckboxSettingField;
export type SettingValue = SettingField['default'];

export type RemoteFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface RemoteContext {
  transform: SceneTransform;
  /** Scene coordinates to subtract from fetched points. */
  origin: Vec3;
  fetch: RemoteFetch;
}

export interface Progress {
  loaded: number;
  total?: number;
  /** What `loaded` and `total` count. */
  unit?: string;
  /** Points received so far. */
  points?: number;
}

/**
 * Memory one displayed point takes. `PointCloudLayer` keeps 12 B of positions, 4 B of elevations
 * and 8 B of vertex cells; the vtk.js mapper adds 4 B of mapped RGBA colors on the CPU, and the
 * GPU holds positions and colors again (16 B).
 */
export const POINT_MEMORY_BYTES = 44;

export interface RemoteEstimate {
  points: number;
  /** Download size. */
  bytes?: number;
  /** `bytes` is an upper bound (uncompressed size) rather than an estimate. */
  bytesUpperBound?: boolean;
  /** Memory the points take once shown. */
  memoryBytes?: number;
  requests?: number;
  note?: string;
}

export interface RemotePlan {
  estimate: RemoteEstimate;
  /** Over the suggested budget: fetching then needs a confirmation. */
  overBudget: boolean;
  /** The suggested budget, in points. */
  budget?: number;
  summary: string;
  /** Replaces the status line's formatting of `estimate`. */
  estimateText?: string;
  /** What the fetched data is, such as the project and spacing, for the status line once it is shown. */
  contentText?: string;
  /** Longer detail for the settings section, such as every project a plan draws from. */
  detailText?: string;
  /** What a setting resolves to in this plan, by setting key. */
  settingNotes?: Record<string, string>;
}

export interface RemoteSource<S extends object> {
  id: string;
  label: string;
  /** The kind of layer it fills: `fetch` returns data of this kind. */
  kind: LayerKind;
  settingsSchema: SettingField[];
  defaultSettings: S;
  attribution: string;
  /**
   * Plan again by itself whenever the view changes. Off for sources whose planning makes
   * requests: those plan only when asked (`check` or `fetch` on the controller).
   */
  livePlanning: boolean;
  /** The EPSG:3857 ring the plan's heuristic picks from the view, whatever data exists there. */
  fetchArea?(fp: Footprint, transform: SceneTransform): Point2[] | null;
  plan(fp: Footprint, settings: S, ctx: RemoteContext, signal: AbortSignal): Promise<RemotePlan>;
  /** `plan` and `ctx` are the pair from one `plan` call, so sources can extend `RemotePlan` with what they need here. */
  fetch(
    plan: RemotePlan,
    ctx: RemoteContext,
    signal: AbortSignal,
    onProgress: (p: Progress) => void,
  ): Promise<LayerData>;
}
