/** Decodes one EPT LAZ node. No DOM access, so it runs in a Web Worker and in Node. */
import type { LazPerf } from 'laz-perf';
import type { Vec3 } from '../../scene/layers';

const GROUND_CLASS = 2;
/** Low and high noise. */
const NOISE_CLASSES = new Set([7, 18]);

export interface DecodeOptions {
  /** X/Y/Z scale and offset from `ept.json`. */
  scale: Vec3;
  offset: Vec3;
  groundOnly: boolean;
}

export interface DecodedPoints {
  /** EPSG:3857. */
  x: Float64Array;
  y: Float64Array;
  /** Meters. */
  z: Float64Array;
}

export function decodeLaz(
  lazPerf: LazPerf,
  data: ArrayBuffer,
  { scale, offset, groundOnly }: DecodeOptions,
): DecodedPoints {
  const laz = new lazPerf.LASZip();
  let filePointer = 0;
  let pointPointer = 0;
  try {
    filePointer = lazPerf._malloc(data.byteLength);
    lazPerf.HEAPU8.set(new Uint8Array(data), filePointer);
    laz.open(filePointer, data.byteLength);

    const count = laz.getCount();
    const length = laz.getPointLength();
    // Point formats 6 and up give the class a byte of its own; older ones pack flags above it.
    const [classByte, classMask] = (laz.getPointFormat() & 0x3f) >= 6 ? [16, 0xff] : [15, 0x1f];
    pointPointer = lazPerf._malloc(length);

    const x = new Float64Array(count);
    const y = new Float64Array(count);
    const z = new Float64Array(count);
    let kept = 0;
    let record = new DataView(lazPerf.HEAPU8.buffer, pointPointer, length);
    for (let i = 0; i < count; i++) {
      laz.getPoint(pointPointer);
      // Growing the wasm memory replaces its buffer.
      if (record.buffer !== lazPerf.HEAPU8.buffer) record = new DataView(lazPerf.HEAPU8.buffer, pointPointer, length);
      const classification = record.getUint8(classByte) & classMask;
      if (NOISE_CLASSES.has(classification) || (groundOnly && classification !== GROUND_CLASS)) continue;
      x[kept] = record.getInt32(0, true) * scale[0] + offset[0];
      y[kept] = record.getInt32(4, true) * scale[1] + offset[1];
      z[kept] = record.getInt32(8, true) * scale[2] + offset[2];
      kept++;
    }
    return { x: x.subarray(0, kept), y: y.subarray(0, kept), z: z.subarray(0, kept) };
  } finally {
    if (pointPointer) lazPerf._free(pointPointer);
    if (filePointer) lazPerf._free(filePointer);
    laz.delete();
  }
}
