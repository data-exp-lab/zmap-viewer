import type { SceneTransform } from '../geo/crs';
import type { Footprint } from '../scene/footprint';
import type { Vec3 } from '../scene/layers';
import type { PointCloudData } from '../scene/pointCloud';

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

export interface RemotePlan {
  estimate: { points: number; bytes?: number; requests?: number; note?: string };
  /** Over the suggested budget: fetching then needs a confirmation. */
  overBudget: boolean;
  summary: string;
  /** Replaces the status line's formatting of `estimate`. */
  estimateText?: string;
  /** What a setting resolves to in this plan, by setting key. */
  settingNotes?: Record<string, string>;
}

export interface RemoteSource<S extends object> {
  id: string;
  label: string;
  settingsSchema: SettingField[];
  defaultSettings: S;
  attribution: string;
  /**
   * Plan again by itself whenever the view changes. Off for sources whose planning makes
   * requests: those plan only when asked (`check` or `fetch` on the controller).
   */
  livePlanning: boolean;
  plan(fp: Footprint, settings: S, ctx: RemoteContext, signal: AbortSignal): Promise<RemotePlan>;
  /** `plan` and `ctx` are the pair from one `plan` call, so sources can extend `RemotePlan` with what they need here. */
  fetch(
    plan: RemotePlan,
    ctx: RemoteContext,
    signal: AbortSignal,
    onProgress: (p: Progress) => void,
  ): Promise<PointCloudData>;
}
