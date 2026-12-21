import { expect, it } from 'vitest';
import { readArchive } from '../src/shared/archive.ts';
import { writeArchive } from '../tools/startup/encode.ts';

it('packs paths and points without changing their precision, shape, or identity', () => {
  const path = [Math.PI, 0, -0, 1e-303, 2 ** 48, -3.3, NaN, Infinity];
  const point = { x: -0, y: 32.12 }, raised = { x: -202.555, y: 0.45, h: -1.2 };
  const sparse = [1.25, , 0.2, 4, 0.8];
  const other = [{ y: 10, x: 0 }, { x: 1, y: 'here' }, { x: 2, y: 3, h: undefined }, { ...raised, side: 1 }];
  const scene = {
    path, point, raised, sparse, other,
    byPoint: new Map([[point, path], [raised, sparse]]),
    nested: [path, point, raised],
    views: [new Float64Array([Math.PI, -0]), new Uint8Array([255]), new Int32Array([-81])],
  };
  const bytes = Uint8Array.from(writeArchive(scene, [Object], 3)).buffer;
  const copy = readArchive(bytes, [Object]).root as typeof scene;
  expect(copy).toStrictEqual(scene);
  expect(copy.byPoint.get(copy.point)).toBe(copy.path);
  expect(copy.byPoint.get(copy.raised)).toBe(copy.sparse);
  expect(copy.nested[1]).toBe(copy.point);
  expect(copy.nested[2]).toBe(copy.raised);
  expect(Object.keys(copy.other[0])).toEqual(['y', 'x']);
  expect(1 in copy.sparse).toBe(false);
  expect(copy.views.every(v => v.buffer === bytes)).toBe(true);
  expect(() => readArchive(bytes.slice(0, -4), [Object])).toThrow();
});
