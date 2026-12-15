import { BufferGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, type Material } from 'three';
import { ACT, POSE, type People } from '../../sim/terminal/people.ts';
import { CHAIR_OUT, type Fittings } from '../../sim/terminal/fittings.ts';
import { placement, type Model } from '../models/library.ts';
import { cafeMotion, placeCafeCup } from '../models/cafe-motion.ts';

/** The library asset comes dressed with two coffees and a spare chair. The
 * spare projects 20 cm into the aisle and can hit the next set at a table for
 * four. Use the two end chairs the airport lays out and serve each cup separately.
 * Keep the original geometry shared by all other uses of the model untouched. */
export function cafeTable(model: Model): { furniture: BufferGeometry; cup: BufferGeometry } {
  const original = model.geometry;
  const { slot, position } = original.attributes;
  const source = original.index!;
  const furniture: number[] = [], cup: number[] = [];
  for (let i = 0; i < source.count; i += 3) {
    const triangle = [source.getX(i), source.getX(i + 1), source.getX(i + 2)];
    const first = triangle[0];
    if (slot.getX(first) === 3 || slot.getX(first) === 4) {
      // Reuse the left-hand mug for either sitter, turned with their seat.
      if (position.getX(first) < 0) cup.push(...triangle);
      continue;
    }
    // The spare chair is on the +Z side. Keep the entire round tabletop
    // (39 cm radius), including the rim in front of that chair.
    if (triangle.every(j => position.getZ(j) > 0.35) &&
        triangle.some(j => Math.hypot(position.getX(j), position.getZ(j)) > 0.391)) continue;
    furniture.push(...triangle);
  }
  const part = (indices: number[]): BufferGeometry => {
    const g = new BufferGeometry();
    for (const [key, attr] of Object.entries(original.attributes)) g.setAttribute(key, attr);
    g.setIndex(indices);
    return g;
  };
  return { furniture: part(furniture), cup: part(cup) };
}

/** A reservation is not a diner. Put a cup down only when the guest has
 * actually reached their chair. Clear it when they get up. */
export class CafeCups {
  readonly mesh: InstancedMesh;
  private readonly places: (Matrix4 | undefined)[] = [];
  private lastPeople?: People;
  private lastStep = -Infinity;
  private readonly served: number[] = [];
  private readonly moving = new Map<number, { seen: number; model: Model; frame: number; scale: number }>();
  private readonly lifted = new Matrix4();
  private draw = 0;
  private changed = false;

  constructor(fittings: Fittings, cup: BufferGeometry, material: Material, height: (floor: number, x: number, y: number) => number) {
    const { seats } = fittings;
    let capacity = 0;
    for (const group of fittings.groups) {
      if (group.kind !== 'food') continue;
      for (let i = group.first; i < group.first + group.count; i++) {
        const angle = seats[i * 3 + 2];
        const x = seats[i * 3] + CHAIR_OUT * Math.cos(angle);
        const y = seats[i * 3 + 1] + CHAIR_OUT * Math.sin(angle);
        this.places[i] = placement(new Matrix4(), x, y, height(group.floor, x, y), angle - Math.PI / 2);
        capacity++;
      }
    }
    this.mesh = new InstancedMesh(cup, material, Math.max(1, capacity));
    this.mesh.name = 'cafe-cups';
    this.mesh.count = 0;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  }

  /** Only a nearby animated character can pick up a cup. The figure and
   * the cup use the same baked frame, including at fractional clock times. */
  begin(): void { this.draw++; }

  pose(p: People, id: number, member: number, model: Model, scale: number, time: number): number | undefined {
    const seat = p.seat[id] + member;
    if (!this.places[seat]) return;
    const since = p.stayStarted(id);
    if (since === undefined) return;
    const frame = cafeMotion(model, time, p.serial[id], member, scale, since, p.until[id]);
    if (frame === model.info.poses?.sit?.[0]) return;
    const last = this.moving.get(seat);
    if (last && last.model === model && last.frame === frame && last.scale === scale) last.seen = this.draw;
    else {
      this.moving.set(seat, { seen: this.draw, frame, model, scale });
      this.changed = true;
    }
    return frame;
  }

  update(p: People, step: number): void {
    for (const [seat, pose] of this.moving) {
      if (pose.seen === this.draw) continue;
      this.moving.delete(seat);
      this.changed = true;
    }
    if (p !== this.lastPeople || this.lastStep !== step) {
      this.lastPeople = p;
      this.lastStep = step;
      this.served.length = 0;
      for (let id = 0; id < p.high; id++) {
        if (!p.alive[id] || p.act[id] === ACT.away || p.pose[id] !== POSE.sitting || p.seat[id] < 0) continue;
        const first = p.seat[id];
        for (let k = 0; k < p.size[id]; k++) if (this.places[first + k]) this.served.push(first + k);
      }
      this.changed = true;
    }
    if (!this.changed) return;
    this.changed = false;
    let count = 0;
    for (const seat of this.served) {
      const at = this.places[seat]!;
      const sip = this.moving.get(seat);
      this.mesh.setMatrixAt(count++, sip ? placeCafeCup(this.lifted, at, sip.model, sip.frame, sip.scale) : at);
    }
    this.mesh.count = count;
    if (count) {
      this.mesh.instanceMatrix.clearUpdateRanges();
      this.mesh.instanceMatrix.addUpdateRange(0, count * 16);
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
