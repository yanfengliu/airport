// One boarding pass per person, shown in sequence by the party leader.
// Dimensions follow a 71.5 x 146.7 x 7.8 mm handset (Apple tech specs 111850).
import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import type { PassScan } from '../../sim/terminal/people.ts';
import { box, MeshBuilder, rgb } from '../builder.ts';
import { placement, uploadInstances, type Model } from '../models/library.ts';
import { PASS, placeHeld } from '../models/register-motion.ts';
import { readerGlass } from '../static/boarding-reader.ts';

const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

/** Step closer at a wide reader. Finish turning before reaching, and take
 * the phone back clear of the stand before facing the bridge again. */
export function presentPass(scan: PassScan, size: number, time: number, approach: number) {
  const { lane, arrivedAt, until } = scan;
  if (time < arrivedAt || time >= until) return;
  const glass = readerGlass(lane);
  const delta = glass.heading + Math.PI - PASS.yaw - approach;
  const twist = Math.atan2(Math.sin(delta), Math.cos(delta));
  const elapsed = time - arrivedAt, remaining = until - time, edge = Math.min(elapsed, remaining);
  const period = (until - arrivedAt) / size;
  const move = Math.min(0.77, period * 0.46);
  // Give the hand room to swing past the corner of a short lane (A2).
  // Back off first, turn in, then cover the last five centimetres.
  const set = 0.16;
  const phase = Math.max(0, (edge - set) / (move - set));
  const turn = smooth(phase / 0.67);
  const extend = smooth((phase - 0.58) / 0.42);
  const d = Math.hypot(lane.x - glass.x, lane.y - glass.y);
  const wait = PASS.reach + 0.05;
  const distance = d + Math.max(0, wait - d) * smooth(edge / set)
    - Math.max(0, d - wait) * turn - (wait - PASS.reach) * extend;
  const pull = elapsed % period;
  const next = 0.56 + 0.44 * Math.min(1, Math.min(pull, period - pull) / (move * 0.58));
  return {
    x: glass.x + distance * Math.cos(glass.heading),
    y: glass.y + distance * Math.sin(glass.heading),
    face: approach + twist * turn,
    phase: edge < set ? -1 : Math.min(Math.max(0, (phase - 0.26) / 0.74), next),
  };
}

function phone() {
  const b = new MeshBuilder(), { width, length, depth, code } = PASS;
  const w = width / 2, l = length / 2, d = depth / 2;
  const rim = rgb(0x8badc5), back = rgb(0x3f6280), ink = rgb(0x162330), white = rgb(0xe6f6fa);
  box(b, 0, 0, -d, d, w, l, 0, rim, back);
  // The camera cluster is on the back. The bright face with its ticket
  // rectangle and code is underneath, towards the glass.
  box(b, -0.016, -0.055, d, d + 0.001, 0.014, 0.014, 0, rim, rim);
  for (const u of [-0.006, 0.006]) box(b, -0.016 + u, -0.055 + u, d + 0.001, d + 0.0018, 0.005, 0.005, 0, ink, ink);
  const face = (a: number, length: number, z: number, depth: number, c: typeof white) => {
    const at = (x: number, y: number) => b.vertex(x * a, y * length - z, -d - depth, 0, 0, -1, c);
    b.quad(at(-1, -1), at(-1, 1), at(1, 1), at(1, -1));
  };
  face(w, l, 0, 0, ink);
  face(w - 0.006, l - 0.015, 0.009, 0.0003, white);
  face(0.019, 0.019, code, 0.0006, ink);
  return b.build();
}

export class MobilePasses {
  readonly mesh: InstancedMesh;
  private readonly local = new Matrix4();
  private readonly world = new Matrix4();

  constructor(capacity: number) {
    this.mesh = new InstancedMesh(phone(), new MeshLambertMaterial({ vertexColors: true }), capacity);
    this.mesh.name = 'mobile-passes';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  present(model: Model, frame: number, scale: number, x: number, y: number, h: number, face: number) {
    if (!placeHeld(this.local, model, frame, scale)) return;
    this.mesh.setMatrixAt(this.mesh.count++, placement(this.world, x, y, h, face).multiply(this.local));
  }

  end() {
    this.mesh.visible = this.mesh.count > 0;
    if (this.mesh.visible) uploadInstances(this.mesh.instanceMatrix, this.mesh.count);
  }
}
