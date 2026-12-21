/**
 * Files opened one by one (or dropped), not as a dataset folder (#101): CSV tables that a hole
 * schema recognises become a hole set (one per schema), other delimited text becomes tables, and
 * grids (ZMAP, ESRI ASCII, Surfer, GeoTIFF) become surfaces, with a `.prj` opened beside one as its
 * CRS. Everything else is reported and left alone.
 */
import { csvHeader, schemaMatches, sniffGridFormat, type HoleSchema, type RegularGrid } from '@data-exp-lab/formats';
import { auxXmlCrs, inFeet, readHeightField, surfaceUnit } from '@data-exp-lab/geo';
import { checkSameCrs } from './dataset';
import { readDelimited, type ColumnTable } from '@data-exp-lab/tables';
import { PALETTE } from './palette';
import { MAX_TABLE_FILE_BYTES, TABLE_FILE, tableFileId } from './tableFiles';

export interface FileTarget {
  holeSchemas: readonly HoleSchema[];
  /** Ids in use: layers, hole sets, tables and modifiers. */
  taken: ReadonlySet<string>;
  putTable(id: string, label: string, table: ColumnTable): void;
  putHoles(id: string, label: string, files: { name: string; text: string }[], schema: string): { summary: string; warnings: string[] };
  putSurface(id: string, label: string, color: string, grid: RegularGrid): void;
  /** The scene's CRS definition, to check a grid that names its own; null before it has loaded. */
  sceneCrs: string | null;
}

const stemOf = (name: string): string => name.replace(/\.[^.]*$/, '');

/** What happened to each file (or group of files), a line each. */
export async function openFiles(files: readonly File[], target: FileTarget): Promise<string[]> {
  const said: string[] = [];
  const taken = new Set(target.taken);
  const idFor = (name: string): string => {
    const id = tableFileId(name, taken);
    taken.add(id);
    return id;
  };
  const tables: { name: string; text: string }[] = [];
  let surfaces = 0;
  // A .prj or .aux.xml opened with a grid gives its CRS: `a.prj` or `a.asc.prj` for `a.asc`.
  const sidecars = new Map<string, File>();
  for (const file of files) if (/\.(prj|aux\.xml)$/i.test(file.name)) sidecars.set(file.name.toLowerCase(), file);
  const used = new Set<string>();
  const crsFor = async (name: string): Promise<string | undefined> => {
    for (const key of [`${name}.prj`, `${stemOf(name)}.prj`]) {
      const f = sidecars.get(key.toLowerCase());
      if (f) {
        used.add(f.name);
        return (await f.text()).trim();
      }
    }
    const aux = sidecars.get(`${name}.aux.xml`.toLowerCase());
    if (aux) {
      used.add(aux.name);
      return auxXmlCrs(await aux.text()) ?? undefined;
    }
    return undefined;
  };
  for (const file of files) {
    if (file.size > MAX_TABLE_FILE_BYTES) {
      said.push(`${file.name}: larger than ${MAX_TABLE_FILE_BYTES / 1024 / 1024} MB, not opened.`);
      continue;
    }
    if (sidecars.has(file.name.toLowerCase()) || /\.(tfw|ovr|xml)$/i.test(file.name)) continue;
    if (/\.json$/i.test(file.name) || file.name.startsWith('.')) {
      said.push(`${file.name}: not opened (a view goes with Open view, a layout with a dataset folder).`);
      continue;
    }
    const bytes = await file.arrayBuffer();
    const format = sniffGridFormat(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4096)));
    if (TABLE_FILE.test(file.name) && format !== 'zmap' && format !== 'esri-ascii') {
      tables.push({ name: file.name, text: new TextDecoder().decode(bytes) });
      continue;
    }
    if (!format) {
      said.push(`${file.name}: not a table or a grid the viewer reads (ZMAP, ESRI ASCII, Surfer or GeoTIFF).`);
      continue;
    }
    try {
      const read = await readHeightField(bytes, format, file.name);
      if ((read.bands ?? 1) > 2) throw new Error(`a colour image of ${read.bands} bands; images open with a dataset folder`);
      const crs = (await crsFor(file.name)) ?? read.crs;
      if (crs !== undefined) {
        if (target.sceneCrs === null) throw new Error('it names its coordinate system, and the scene has none yet to check it against');
        checkSameCrs(crs, target.sceneCrs, read.grid);
      }
      const unit = surfaceUnit(format, read.unit, undefined);
      const id = idFor(file.name);
      target.putSurface(id, stemOf(file.name), PALETTE[surfaces++ % PALETTE.length], inFeet(read.grid, unit));
      const unitNote = format === 'zmap' || read.unit ? '' : ' Elevations taken as metres.';
      said.push(`${file.name}: a surface, ${id}.${unitNote}`);
    } catch (err) {
      said.push(`${file.name}: not opened (${err instanceof Error ? err.message : String(err)}).`);
    }
  }
  for (const f of sidecars.values()) {
    if (!used.has(f.name)) said.push(`${f.name}: not opened (a .prj goes with a dataset folder, or beside a grid of the same name).`);
  }

  // Tables a hole schema recognises, by schema: a collar and its interval tables make one set.
  const bySchema = new Map<HoleSchema, { name: string; text: string }[]>();
  const plain: { name: string; text: string }[] = [];
  for (const t of tables) {
    const header = csvHeader(t.text);
    const schema = target.holeSchemas.find((s) => schemaMatches(s, [header]));
    if (schema) bySchema.set(schema, [...(bySchema.get(schema) ?? []), t]);
    else plain.push(t);
  }
  for (const [schema, set] of bySchema) {
    const id = idFor(schema.id);
    try {
      const made = target.putHoles(id, schema.title, set, schema.id);
      said.push(`${set.map((t) => t.name).join(', ')}: ${schema.title}, ${made.summary}${made.warnings.length ? ` ${made.warnings.slice(0, 3).join(' ')}` : ''}`);
    } catch (err) {
      said.push(`${set.map((t) => t.name).join(', ')}: ${err instanceof Error ? err.message : String(err)}`);
      plain.push(...set);
    }
  }
  for (const t of plain) {
    try {
      const id = idFor(t.name);
      const table = readDelimited(t.text);
      target.putTable(id, t.name, table);
      said.push(`${t.name}: a table, ${id} (${table.rows.toLocaleString()} rows); make it points or holes with a modifier.`);
    } catch (err) {
      said.push(`${t.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return said;
}
