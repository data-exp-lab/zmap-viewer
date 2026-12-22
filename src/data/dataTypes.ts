/**
 * Data types: how a kind of data (a table of sample points, an octree point cloud, ...) is read
 * into a layer and offered for analysis. Plugins contribute them (`ViewerPlugin.dataTypes`); a
 * dataset names one per entry of its layout's `data`. See docs/data-plugins.md.
 *
 * Every data type gives its rows as a {@link ColumnTable}, the common form for analysis: it
 * becomes an Apache Arrow table with `toArrow`, which DuckDB, deck.gl and Python read.
 */
import type { Bounds, Fetch } from '@data-exp-lab/core';
import type { Selection, SceneTransform } from '@data-exp-lab/geo';
import type { TriangleMesh } from '@data-exp-lab/formats';
import type { LayerData, LayerKind, MeshFeature } from '@data-exp-lab/layers';
import { rowRecord, type ColumnTable } from '@data-exp-lab/tables';
import type { LayerSettings } from '../model/document.ts';
import type { DataLayout } from './layout.ts';

export interface DataReadContext {
  /** Reads a file of the dataset, by its path inside the dataset directory. */
  read(path: string, init?: Parameters<Fetch>[1]): Promise<Response>;
  /** The scene's coordinate system, or null if the dataset has none (or it did not load). */
  transform: SceneTransform | null;
  /** The definition (proj4 or WKT) of the scene's coordinate system, to compare with a file's. */
  sceneCrs(): Promise<string>;
  /** The same object for every entry of one dataset, for a data type to share what it reads between them. */
  scope?: object;
}

export interface OpenedData {
  /** What the layer draws. */
  data: LayerData;
  /** Every row read, including any not drawn. */
  table: ColumnTable;
  /** The table row each drawn item (point) comes from, in order. */
  rowOf: Int32Array;
  /** A mask over the drawn items: 1 where `selection` contains the item. */
  mask(selection: Selection): Uint8Array;
  /** What was read but left out, and why; for the console. */
  warnings: string[];
  /** Where all of it lies, as `DataType.extent` gives it, for data that `stream` has yet to bring. */
  bounds?: Bounds | null;
  /**
   * Brings the rest of a mesh layer's features after it is attached, adding each to `data.features`
   * before telling `sink`. Resolves when there is nothing left or `signal` aborts; a later call
   * brings only what is still missing. Rejects when it cannot go on.
   */
  stream?(sink: StreamSink, signal: AbortSignal): Promise<void>;
  /**
   * For a mesh layer whose features are drawn simplified: the feature at table row `row` as
   * published. Rejects when it cannot be read or `signal` aborts.
   */
  fullDetail?(row: number, signal: AbortSignal): Promise<TriangleMesh>;
}

export interface StreamSink {
  feature(feature: MeshFeature): void;
  /** How many of the layer's features have been dealt with, drawn or not. */
  progress(done: number, total: number): void;
  /** A feature that failed, or something left out; shown with the layer. */
  warn(message: string): void;
}

export interface DataType {
  /** What layouts name in `type`; [a-z0-9-]+. */
  id: string;
  title: string;
  description?: string;
  /** How its layers are drawn: the layer kind its data is. */
  kind: LayerKind;
  /** File extensions it reads, lower case without the dot; for offering it for files. */
  extensions?: string[];
  /**
   * Settings its layers start with, over the kind's defaults. As a function, derived from the entry's
   * `options`, which are untrusted and not yet checked; `index` counts the entries of this type
   * before this one in the layout.
   */
  defaults?: Partial<LayerSettings> | ((options: Readonly<Record<string, unknown>>, index: number) => Partial<LayerSettings>);
  /** Told of each entry before any is read, with the `ctx` it is later given; must not throw. */
  prepare?(files: readonly string[], options: Readonly<Record<string, unknown>>, ctx: DataReadContext): void;
  /**
   * Where the data lies, found more cheaply than by drawing it: scene x/y and elevation in feet, as
   * [xmin, xmax, ymin, ymax, zmin, zmax], or null. Frames a dataset with no grid surfaces. `open`
   * is later given the same `ctx`.
   */
  extent?(files: readonly string[], options: Readonly<Record<string, unknown>>, ctx: DataReadContext): Promise<Bounds | null>;
  /** Reads `files` (paths in the dataset) with the layout's `options`, which it must check: they are untrusted. */
  open(files: readonly string[], options: Readonly<Record<string, unknown>>, ctx: DataReadContext): Promise<OpenedData>;
}

/** The settings the layer of a `data` entry starts with; `entries` are all of the layout's. */
export function entryDefaults(type: DataType, entry: DataLayout, entries: readonly DataLayout[]): Partial<LayerSettings> | undefined {
  const index = entries.filter((o) => o.type === entry.type).indexOf(entry);
  const defaults = typeof type.defaults === 'function' ? type.defaults(entry.options ?? {}, index) : type.defaults;
  return entry.visible === undefined ? defaults : ({ ...defaults, visible: entry.visible } as Partial<LayerSettings>);
}

/** The record of drawn item `index`: its table row, by column name. Null when there is no such item. */
export function itemRecord(opened: OpenedData, index: number): Record<string, number | string | null> | null {
  if (!Number.isInteger(index) || index < 0 || index >= opened.rowOf.length) return null;
  return rowRecord(opened.table, opened.rowOf[index]);
}
