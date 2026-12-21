/**
 * The files of a hole set as `readHoleTables` takes them: CSV text, and dBASE (`.dbf`) tables, each
 * of which may have a `.cpg` (its encoding) and a `.prj` (the CRS of its x and y) of the same name.
 */
import { parseDbf, type HoleTable } from '@data-exp-lab/formats';
import { normalizeWkt } from '@data-exp-lab/geo';

const PART = /^(.*)\.(dbf|cpg|prj)$/i;

export interface HoleFiles {
  tables: HoleTable[];
  /** The different CRS definitions the `.prj` files give. */
  prjs: string[];
}

export async function readHoleFiles(files: readonly string[], fetchFile: (file: string) => Promise<Response>): Promise<HoleFiles> {
  const read = async (file: string): Promise<Response> => {
    const response = await fetchFile(file);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    return response;
  };
  const parts = files.map((file) => {
    const m = PART.exec(file);
    return { file, base: m?.[1], ext: m?.[2].toLowerCase() };
  });
  const tableBases = new Set(parts.filter((p) => p.ext === 'dbf').map((p) => p.base));
  const cpgs = new Map<string, string>();
  for (const { file, base, ext } of parts) {
    if (ext !== 'cpg' && ext !== 'prj') continue;
    if (!tableBases.has(base)) throw new Error(`${file}: no .dbf of the same name is listed`);
    if (ext === 'cpg') cpgs.set(base!, file);
  }

  const readTable = async ({ file, base, ext }: (typeof parts)[number]): Promise<HoleTable> => {
    if (ext !== 'dbf') return { name: file, text: await (await read(file)).text() };
    const cpgFile = cpgs.get(base!);
    const [bytes, cpg] = await Promise.all([
      read(file).then((r) => r.arrayBuffer()),
      cpgFile === undefined ? undefined : read(cpgFile).then((r) => r.text()),
    ]);
    try {
      const { header, rows } = parseDbf(new Uint8Array(bytes), { cpg });
      return { name: file, header, rows };
    } catch (err) {
      throw new Error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const [tables, prjs] = await Promise.all([
    Promise.all(parts.filter((p) => p.ext !== 'cpg' && p.ext !== 'prj').map(readTable)),
    Promise.all(parts.filter((p) => p.ext === 'prj').map(async ({ file }) => normalizeWkt(await (await read(file)).text()))),
  ]);
  return { tables, prjs: [...new Set(prjs.filter((p) => p !== ''))] };
}
