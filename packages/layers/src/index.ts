export { CATEGORY_PALETTE, categoryColors, MISSING_COLOR } from './categories.ts';
export { hexToRgb } from './color.ts';
export { COLORMAPS, DEFAULT_COLORMAP, type ColormapName } from './colormaps.ts';
export { colorRanges, formatFeet, unionRange, type Range, type ScaleMember } from './colorScale.ts';
export {
  drapeLines,
  FLAT_TARGET_ID,
  flatDrapeTarget,
  projectLines,
  type DrapedLines,
  type DrapeGrid,
  type DrapeOptions,
  type DrapeTarget,
  type Line2,
} from './drape.ts';
export { LAYER_KINDS, layerDataSize, type LayerData, type LayerKind } from './layer.ts';
export { holeGeometry, type HoleColoring, type HoleGeometry } from './holes.ts';
export {
  formatDistance,
  formatElevation,
  horizontalUnit,
  niceStep,
  scaleBarGeometry,
  scaleBarLabels,
  scaleBarSpec,
  thinLabels,
  type HorizontalUnit,
  type PlacedLabel,
  type ScaleBarGeometry,
  type ScaleBarLabel,
  type ScaleBarSpec,
} from './scaleBar.ts';
export { formatFeetOrMetres, formatLength, measure, measurePath, measurementRows, segmentLength, type Measurement, type PathMeasurement } from './measure.ts';
export {
  drapeImage,
  MAX_TEXTURE_SIZE,
  MAX_VALUE_NODES,
  rasterTexture,
  rasterValueRange,
  rasterValues,
  sampleValues,
  type DrapedImageMesh,
  type DrapeImageOptions,
  type ImageTexture,
} from './imageDrape.ts';
export { MAX_HEIGHT_NODES, rasterHeightField, type HeightFieldOptions } from './heightField.ts';
export {
  featureColor,
  meshBounds,
  meshColoring,
  meshTriangle,
  meshZRange,
  orientTriangles,
  triangleCount,
  unionBounds,
  vertexNormals,
  type MeshColoring,
  type MeshColorMode,
  type MeshColorSettings,
  type MeshFeature,
} from './meshes.ts';
export { MAX_MESH_CONDITIONS, meshFilter, type MeshCondition, type MeshFilterResult } from './meshFilter.ts';
export { createMeshHandler, type MeshWorkerRequest, type MeshWorkerResponse } from './meshWorker.ts';
export { simplifyMesh, type SimplifiedMesh } from './simplifyMesh.ts';
export { lineTriangle } from './pick.ts';
export { nearestSegment, segmentDistance, type ScreenSegment } from './pickSegments.ts';
export { percentileRange, percentiles, pointBounds, TOP_PERCENTILE, vertexCells, type PointCloudData } from './points.ts';
export { TileMosaic, type MosaicGeometry, type TileLookup } from './tileMosaic.ts';
