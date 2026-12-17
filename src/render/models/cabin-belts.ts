import { Color, DynamicDrawUsage, InstancedMesh, Matrix4, MeshLambertMaterial, Vector3 } from 'three';
import { ease } from './cabin-rig.ts';
import { CabinParts } from './cabin-seats.ts';
import { placement, uploadInstances, type Model } from './library.ts';

export const beltAngle = 46 * Math.PI / 180;
const s = Math.sin(beltAngle), c = Math.cos(beltAngle);
export const beltRadius = 0.255;

// A belt has a 50 mm band and a central lift lever (EASA 2007.C.28,
// §3.2.2.2). Local +Y points up and forward over the lap. Ease the
// band around the jacket, from an anchor just under each pan edge.
const arc = [[0.186, -0.032], [0.186, 0.126], [0.178, 0.201],
  [0.168, 0.237], [0.155, 0.250], [0.121, beltRadius], [0.035, beltRadius]];

type Block = (x: number, y: number, length: number, width: number, thick: number, colour: number, angle?: number) => void;
export interface Clasp {
  progress: number;
  gap: number;
  raised: number;
  lever: number;
  fit: number;
}

// Both ends lie separately on the lap until the hands meet. On arrival
// the wearer lifts the lever before pulling the tongue back out.
function shape(block: Block, gap: number, raised: number, lever: number): void {
  for (const side of [1, -1]) {
    for (let i = 1; i < arc.length; i++) {
      const [x, y] = arc[i - 1], [u, v] = arc[i];
      const a = y + (i === 6 ? raised : 0), b = v + (i >= 5 ? raised : 0);
      const end = u + (i === 6 ? gap : 0);
      const turn = Math.atan2(b - a, side * (end - x));
      block(side * (x + end) / 2, (a + b) / 2, Math.hypot(end - x, b - a) + 0.0014, 0.050, 0.0024, 0x324968, turn);
    }
  }
  claspParts(block, gap, raised, lever);
}

/** The grip solver uses the same moving metal and keeper as the mesh. */
export function claspParts(block: Block, gap: number, raised: number, lever: number): void {
  const top = beltRadius + raised;
  // Keep the lever and its traction ribs rigid about the hinge.
  const lift = (x: number, y: number, l: number, w: number, h: number, colour: number) => {
    const cos = Math.cos(lever), sin = Math.sin(lever);
    block(-gap - 0.033 + cos * (x + 0.033) - sin * (y - 0.011),
      top + 0.011 + sin * (x + 0.033) + cos * (y - 0.011), l, w, h, colour, lever);
  };
  block(-gap, top + 0.005, 0.081, 0.058, 0.010, 0x8797a0);
  lift(-0.011, 0.011, 0.056, 0.056, 0.005, 0xd9e1e4);
  block(-gap - 0.033, top + 0.014, 0.008, 0.059, 0.004, 0x788690);
  block(-gap + 0.023, top + 0.010, 0.010, 0.048, 0.002, 0x354352);
  block(-gap + 0.031, top + 0.012, 0.006, 0.052, 0.005, 0xd8d9da);
  // The adjusting strap doubles back through the tongue and keeper.
  const tail = 0.063 - gap * 0.60;
  block(gap + 0.0405 + tail / 2, top + 0.002, tail, 0.046, 0.0018, 0x425a77);
  block(gap + 0.0405 + tail * 0.71, top + 0.004, 0.010, 0.050, 0.0025, 0x283853);
  for (const x of [0.006, 0.011]) lift(x, 0.014, 0.002, 0.044, 0.0016, 0xa9b6bf);
  if (gap > 0) {
    block(gap + 0.026, top + 0.004, 0.033, 0.034, 0.003, 0xcbd2d6);
    block(gap + 0.040, top + 0.005, 0.006, 0.053, 0.007, 0x829099);
    block(gap + 0.020, top + 0.0056, 0.010, 0.017, 0.0005, 0x354352);
  }
}

function restraint(gap: number) {
  const b = new CabinParts();
  shape((x, y, l, w, h, tint, angle) => b.block(x, 0, y, l, w, h, tint, 0, angle), gap, 0, 0);
  return b.build();
}

function unit() {
  const b = new CabinParts();
  b.block(0, 0, 0, 1, 1, 1, 0xffffff);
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
  return (Math.max(profile.lap, profile.waist * size) + 0.0025) / beltRadius;
}

const separated = 0.068;
const colour = new Color();

export class LapBelts {
  readonly mesh = new InstancedMesh(restraint(0), new MeshLambertMaterial({ vertexColors: true }), 512);
  readonly loose = new InstancedMesh(restraint(separated), this.mesh.material, 512);
  // Only passengers actively drawing or releasing the belt need moving
  // pieces. Use one draw for all of them on the visible deck.
  readonly moving = new InstancedMesh(unit(), this.mesh.material, 24 * 512);
  private readonly at = new Matrix4();
  private readonly lean = new Matrix4().makeRotationX(beltAngle);
  private readonly fit = new Vector3();
  private readonly piece = new Matrix4();

  constructor() {
    this.mesh.name = 'cabin-belts';
    this.loose.name = 'cabin-open-belts';
    this.moving.name = 'cabin-buckles';
    this.moving.setColorAt(0, colour);
    this.moving.instanceColor!.setUsage(DynamicDrawUsage);
    for (const mesh of [this.mesh, this.loose, this.moving]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = mesh.visible = false;
    }
    this.begin();
  }

  private block: Block = (x, y, l, w, h, tint, angle = 0) => {
    const m = this.piece.makeRotationZ(angle).setPosition(x, y, 0).scale(this.fit.set(l, h, w));
    this.moving.setMatrixAt(this.moving.count, m.premultiply(this.at));
    this.moving.setColorAt(this.moving.count++, colour.setHex(tint));
  };

  begin(): void {
    this.mesh.count = this.loose.count = this.moving.count = 0;
  }

  add(model: Model, size: number, x: number, y: number, h: number, face: number, progress = 1, inbound = false): Clasp | undefined {
    const fit = reach(model, size);
    const m = placement(this.at, x, y, h + 0.45, face).multiply(this.lean).scale(this.fit.set(1, fit, 1));
    const draw = ease((progress - 0.29) / 0.35);
    const gap = separated * (1 - draw), raised = 0.012 * Math.sin(Math.PI * draw);
    const lever = inbound ? 0.95 * ease((0.64 - progress) / 0.11) * ease((progress - 0.32) / 0.13) : 0;
    if (!draw) this.loose.setMatrixAt(this.loose.count++, m);
    else if (draw === 1) this.mesh.setMatrixAt(this.mesh.count++, m);
    else shape(this.block, gap, raised, lever);
    if (progress > 0 && progress < 1) return { gap, raised, lever, fit, progress };
  }

  end(): void {
    for (const mesh of [this.mesh, this.loose, this.moving]) {
      mesh.visible = mesh.count > 0;
      uploadInstances(mesh.instanceMatrix, mesh.count);
      uploadInstances(mesh.instanceColor, mesh.count);
    }
  }
}
