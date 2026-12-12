// Read the actual fabric in world space on every mast, through a change and back again.
// The model's authored pose slopes down even in strong winds if only its instance turns.
import { InstancedMesh, Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { airfieldFurniture, buildAirfieldProps } from '../src/render/static/airfield-props.ts';
import { CLEAR_WEST, WEATHER_PRESETS, windOnMap } from '../src/sim/weather.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('turns each windsock downwind, lifting the fabric to full extension at 15 kt without moving the mast', () => {
  const layout = loadLayoutFromDisk();
  const furniture = airfieldFurniture(layout);
  const models = loadModelsFromDisk(['windsock-d5df79']);
  const original = models.get('windsock-d5df79')!.geometry.attributes.position;
  const source = original.array.slice();
  const { group, updateWind } = buildAirfieldProps(furniture, models);
  const mesh = group.getObjectByName('airfield-socks') as InstancedMesh;
  expect(mesh.count).toBe(layout.airfield.runways.length * 2);
  const position = mesh.geometry.attributes.position;
  const base: number[] = [], mouth: number[] = [], tip: number[] = [];
  for (let i = 0; i < original.count; i += 1) {
    const z = original.getZ(i);
    if (original.getY(i) < 0.3) base.push(i);
    if (Math.abs(z - 0.55) < 0.001 && mesh.geometry.attributes.slot.getX(i) === 4) mouth.push(i);
    if (z > 3.9) tip.push(i);
  }
  expect(Math.min(base.length, mouth.length, tip.length)).toBeGreaterThanOrEqual(16);

  let previous = -1;
  const winds = [{ ...CLEAR_WEST, windKnots: 0 }, ...WEATHER_PRESETS.map(p => p.weather), { ...CLEAR_WEST, windKnots: 15 }].sort((a, b) => a.windKnots - b.windKnots);
  for (const w of winds) {
    updateWind!(windOnMap(w));
    for (const i of base) expect(new Vector3().fromBufferAttribute(position, i)).toEqual(new Vector3().fromBufferAttribute(original, i));
    const matrix = new Matrix4();
    const middle = (indices: number[]) => {
      const point = new Vector3();
      for (const i of indices) point.add(new Vector3().fromBufferAttribute(position, i));
      return point.divideScalar(indices.length).applyMatrix4(matrix);
    };
    let reach = 0;
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      const start = middle(mouth), end = middle(tip);
      const pole = furniture.socks[i];
      expect(Math.hypot(start.x - pole.x, -start.z - pole.y)).toBeCloseTo(0.55, 3);
      expect(start.y).toBeCloseTo(5.25, 3);
      // Bearing from magnetic north to true north and then toward the downwind end.
      const from = (w.windFrom + 14) * Math.PI / 180;
      const east = end.x - start.x, north = start.z - end.z;
      expect(east * Math.cos(from) - north * Math.sin(from)).toBeCloseTo(0, 4);
      reach = -east * Math.sin(from) - north * Math.cos(from);
      expect(reach).toBeGreaterThan(0);
      if (w.windKnots <= 4) expect(end.y).toBeLessThan(start.y - 2);
      if (w.windKnots >= 15) {
        expect(end.y).toBeCloseTo(start.y, 3);
        expect(reach).toBeCloseTo(3.6, 2);
      }
    }
    if (w.windKnots <= 15) expect(reach).toBeGreaterThan(previous);
    previous = reach;
    const same = position.array.slice();
    updateWind!(windOnMap(w));
    expect(position.array).toEqual(same);
    expect(Array.from(position.array).every(Number.isFinite)).toBe(true);
  }
  expect(original.array).toEqual(source);
});
