import { fetchSceneTransform, type SceneTransform } from '@data-exp-lab/geo';
import { encodePath, type Fetch } from '../data/dataset.ts';
import type { DatasetLayout } from '../data/layout.ts';

/** Fetches the `.prj` text the layout names. */
export async function loadSceneCrs(layout: DatasetLayout, baseUrl: string, fetchFn: Fetch = fetch): Promise<string> {
  const url = `${baseUrl}${encodePath(layout.prjPath)}`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  return res.text();
}

/** The layout's scene transform, downloading the datum grid if its CRS needs one. */
export async function loadSceneTransform(layout: DatasetLayout, baseUrl: string, fetchFn: Fetch = fetch): Promise<SceneTransform> {
  return fetchSceneTransform(await loadSceneCrs(layout, baseUrl, fetchFn), fetchFn);
}
