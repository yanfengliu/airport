import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshLambertMaterial, Vector3 } from 'three';
import { CabinParts } from './cabin-seats.ts';
import { placement, uploadInstances, type Model } from './library.ts';

const inclination = 46 * Math.PI / 180;
const s = Math.sin(inclination), c = Math.cos(inclination);
const height = 0.255;

// A belt has a 50 mm band and a central lift lever (EASA 2007.C.28,
// §3.2.2.2). Local +Y points up and forward over the lap. Ease the
// band around the jacket, from an anchor just under each pan edge.
function restraint() {
  const b = new CabinParts();
  const arc = [[0.186, -0.032], [0.186, 0.126], [0.178, 0.201],
    [0.168, 0.237], [0.155, 0.250], [0.121, height], [0.035, height]];
  for (const side of [1, -1]) {
    for (let i = 1; i < arc.length; i++) {
      const [x, y] = arc[i - 1], [u, v] = arc[i];
      const length = Math.hypot(u - x, v - y);
      const turn = Math.atan2(v - y, side * (u - x));
      b.block(side * (x + u) / 2, 0, (y + v) / 2, length + 0.0014, 0.050, 0.0024, 0x324968, 0, turn);
    }
  }
  // Satin housing, hinge, lever and recessed lip.
  b.block(0, 0, height + 0.005, 0.081, 0.058, 0.010, 0x8797a0);
  b.block(-0.011, 0, height + 0.011, 0.056, 0.056, 0.005, 0xd9e1e4);
  b.block(-0.033, 0, height + 0.014, 0.008, 0.059, 0.004, 0x788690);
  b.block(0.023, 0, height + 0.010, 0.010, 0.048, 0.002, 0x354352);
  b.block(0.031, 0, height + 0.012, 0.006, 0.052, 0.005, 0xd8d9da);
  // Short return, sewn keeper and the traction ribs on the lift lever.
  b.block(0.072, 0, height + 0.002, 0.063, 0.046, 0.0018, 0x425a77);
  b.block(0.085, 0, height + 0.004, 0.010, 0.050, 0.0025, 0x283853);
  for (const x of [0.006, 0.011]) b.block(x, 0, height + 0.014, 0.002, 0.044, 0.0016, 0xa9b6bf);
  return b.build();
}

const profiles = new WeakMap<Model, { lap: number; waist: number }>();

/** Clip the seated triangles to the width of the buckle once per model.
 * In cabinSit the legs have fixed dimensions. Only the jacket scales
 * about the cushion. Keep the extra 6% of jacket for the smallest size. */
function reach(model: Model, size: number): number {
  let profile = profiles.get(model);
  if (!profile) {
    const { position, bone } = model.geometry.attributes;
    const index = model.geometry.index!.array;
    const at = (i: number) => position.getY(i) - 0.45;
    const outward = (i: number) => c * at(i) + s * position.getZ(i);
    const across = (i: number) => c * position.getZ(i) - s * at(i);
    let waist = 0, lap = 0;
    for (let j = 0; j < index.length; j++) {
      const i = index[j], k = bone.getX(i);
      if ((k >= 7 && k <= 13) || k >= 22) continue;
      const next = index[j % 3 === 2 ? j - 2 : j + 1];
      const width = k >= 14 ? 0.029 : 0.031;
      const a = across(i), b = across(next);
      if (Math.min(a, b) > width || Math.max(a, b) < -width) continue;
      let top = Math.abs(a) <= width ? outward(i) : 0;
      if (a !== b) for (const edge of [-width, width]) {
        const t = (edge - a) / (b - a);
        if (t > 0 && t < 1) top = Math.max(top, outward(i) + t * (outward(next) - outward(i)));
      }
      if (k >= 14) lap = Math.max(lap, top);
      else waist = Math.max(waist, top);
    }
    profiles.set(model, profile = { lap, waist });
  }
  return (Math.max(profile.lap, profile.waist * size) + 0.0025) / height;
}

export class LapBelts {
  readonly mesh = new InstancedMesh(restraint(), new MeshLambertMaterial({ vertexColors: true }), 512);
  private readonly at = new Matrix4();
  private readonly lean = new Matrix4().makeRotationX(inclination);
  private readonly fit = new Vector3();

  constructor() {
    this.mesh.name = 'cabin-belts';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.count = 0;
  }

  add(model: Model, size: number, x: number, y: number, h: number, face: number): void {
    const m = placement(this.at, x, y, h + 0.45, face).multiply(this.lean);
    this.mesh.setMatrixAt(this.mesh.count++, m.scale(this.fit.set(1, reach(model, size), 1)));
  }

  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    uploadInstances(this.mesh.instanceMatrix, this.mesh.count);
  }
}
