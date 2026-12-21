import { crsDefinition, crsName, fetchSceneTransform, type SceneTransform } from '@data-exp-lab/geo';
import { encodePath, type Fetch } from '../data/dataset.ts';
import type { DatasetLayout } from '../data/layout.ts';

/** The scene's CRS definition: the layout's `crs` (an EPSG code becomes its proj4 string), else the text of the `.prj` it names. */
export async function loadSceneCrs(layout: DatasetLayout, baseUrl: string, fetchFn: Fetch = fetch): Promise<string> {
  if (layout.crs !== undefined) return crsDefinition(layout.crs);
  if (!layout.prjPath) throw new Error('the layout names no coordinate system');
  const url = `${baseUrl}${encodePath(layout.prjPath)}`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  return res.text();
}

/** The layout's scene transform, downloading the datum grid if its CRS needs one. */
export async function loadSceneTransform(layout: DatasetLayout, baseUrl: string, fetchFn: Fetch = fetch): Promise<SceneTransform> {
  return fetchSceneTransform(await loadSceneCrs(layout, baseUrl, fetchFn), fetchFn);
}

/** A short name for a CRS definition, for messages. */
export function crsLabel(definition: string): string {
  return crsName(definition) || (/^EPSG:\d+$/i.test(definition.trim()) ? definition.trim() : 'its own CRS');
}
