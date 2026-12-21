import { describe, expect, it } from 'vitest';
import type { TriangleMesh } from '@data-exp-lab/formats';
import type { ColumnTable } from '@data-exp-lab/tables';
import { categoryColors, MISSING_COLOR } from './categories.ts';
import { layerDataSize } from './layer.ts';
import { featureColor, meshBounds, meshColoring, meshTriangle, meshZRange, orientTriangles, vertexNormals, type MeshColorSettings } from './meshes.ts';

/** A unit square in z = 0 as two triangles that run their shared edge the same way: inconsistent winding. */
const square = (origin: TriangleMesh['origin'] = [0, 0, 0]): TriangleMesh => ({
  origin,
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
  indices: Uint32Array.of(0, 1, 2, 0, 3, 2),
});

const settings = (s: Partial<MeshColorSettings>): MeshColorSettings => ({ color: '#123456', colorMode: 'color', property: null, colormap: 'Viridis (matplotlib)', range: null, ...s });

const table: ColumnTable = {
  rows: 3,
  columns: [
    { name: 'age', type: 'number', values: Float64Array.of(10, NaN, 30) },
    { name: 'unit', type: 'category', codes: Int32Array.of(1, 0, -1), categories: ['Shale', 'Basalt'] },
  ],
};

describe('meshes', () => {
  it('gives inconsistently wound triangles one winding and normals that agree', () => {
    const mesh = square();
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 0, 3, 2]);
    const oriented = orientTriangles(mesh.indices);
    expect(Array.from(oriented)).toEqual([0, 1, 2, 0, 2, 3]);
    const normals = vertexNormals(mesh.positions, oriented);
    for (let v = 0; v < 4; v++) expect(Array.from(normals.subarray(3 * v, 3 * v + 3))).toEqual([0, 0, 1]);
    // Unoriented, the two faces cancel at the shared vertices.
    expect(vertexNormals(mesh.positions, mesh.indices)[2]).toBe(1);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 0, 3, 2]);
  });

  it('orients a closed body with flipped faces consistently', () => {
    // A tetrahedron with outward faces, then one face turned over.
    const positions = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1);
    const outward = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
    const mixed = Uint32Array.from(outward);
    [mixed[4], mixed[5]] = [mixed[5], mixed[4]];
    const oriented = orientTriangles(mixed);
    const normals = vertexNormals(positions, oriented);
    // Every vertex normal points away from the centroid, or every one points toward it.
    const signs = [0, 1, 2, 3].map((v) => Math.sign(
      (positions[3 * v] - 0.25) * normals[3 * v] + (positions[3 * v + 1] - 0.25) * normals[3 * v + 1] + (positions[3 * v + 2] - 0.25) * normals[3 * v + 2],
    ));
    expect(new Set(signs).size).toBe(1);
  });

  it('measures meshes in scene coordinates', () => {
    const mesh = square([1_000_000, 2_000_000, -500]);
    expect(meshBounds(mesh)).toEqual([1_000_000, 1_000_001, 2_000_000, 2_000_001, -500, -500]);
    expect(meshTriangle(mesh, 1)).toEqual([
      [1_000_000, 2_000_000, -500],
      [1_000_000, 2_000_001, -500],
      [1_000_001, 2_000_001, -500],
    ]);
    expect(meshTriangle(mesh, 2)).toBeNull();
    expect(meshZRange([{ row: 0, mesh }, { row: 1, mesh: square([0, 0, 100]) }])).toEqual([-500, 100]);
    expect(meshZRange([])).toBeNull();
    expect(layerDataSize({ kind: 'mesh', features: [{ row: 0, mesh }, { row: 1, mesh }], table: null })).toBe(4);
  });

  it('resolves each color mode against the table', () => {
    const color = meshColoring(settings({}), table, [0, 50]);
    expect(featureColor(color, 0)).toBe('#123456');

    expect(meshColoring(settings({ colorMode: 'elevation' }), table, [0, 50])).toMatchObject({ kind: 'elevation', range: [0, 50] });
    expect(meshColoring(settings({ colorMode: 'elevation', range: [5, 6] }), table, [0, 50])).toMatchObject({ range: [5, 6] });

    const age = meshColoring(settings({ colorMode: 'property', property: 'age' }), table, null);
    expect(age).toMatchObject({ kind: 'number', column: 'age' });
    expect(age.kind === 'number' && age.range[0]).toBeCloseTo(10.4);
    expect(featureColor(age, 0)).toBeNull();

    const unit = meshColoring(settings({ colorMode: 'property', property: 'unit' }), table, null);
    const colors = categoryColors(['Shale', 'Basalt']);
    expect(featureColor(unit, 0)).toBe(colors.get('Basalt'));
    expect(featureColor(unit, 1)).toBe(colors.get('Shale'));
    expect(featureColor(unit, 2)).toBe(MISSING_COLOR);

    expect(meshColoring(settings({ colorMode: 'property', property: 'nope' }), table, null).kind).toBe('color');
    expect(meshColoring(settings({ colorMode: 'property', property: 'age' }), null, null).kind).toBe('color');
  });
});
