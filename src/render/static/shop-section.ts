// In a close cutaway a partition or a shop header can hide the till. Take a
// low section through only the obstructing shop walls. The two existing meshes still draw the
// entire floor, with a small position upload only where the view changed the cut.
import { DynamicDrawUsage, MathUtils, Vector3, type BufferAttribute, type BufferGeometry } from 'three';
import type { Standing } from './clear-walls.ts';

export const HEADER_HEIGHT = 0.45;
const SILL = 0.16;
const SAMPLE = 0.2;
// The lip on each side of the line measured down the middle of a shop header.
const LIP = 0.1;

/** A partition, glazed wall or open entrance in the existing batches. */
export interface ShopFront extends Standing {
  frame: [number, number];
  glass?: [number, number];
  headerOnly?: boolean;
  exterior?: boolean;
}

/** Look from the eye to the people around the focus, from shoe to head. At the focus
 * allow a clerk and customer about two metres apart. At each nearer wall the view narrows
 * in proportion. Ease the last few centimetres at the edges rather than toggling on orbit. */
function across(front: ShopFront, eye: Vector3, focus: Vector3, dx: number, dy: number, run: number): number {
  const { wall: [ax, ay, bx, by], h, tall } = front;
  if (focus.y < h - 0.2 || focus.y > h + tall || Math.min(ax, bx) > Math.max(eye.x, focus.x) + 2 ||
      Math.max(ax, bx) < Math.min(eye.x, focus.x) - 2 || Math.min(ay, by) > Math.max(-eye.z, -focus.z) + 2 ||
      Math.max(ay, by) < Math.min(-eye.z, -focus.z) - 2) return 0;
  // When the eye straddles the curtain wall the centre ray starts
  // within the mullion. Include that near-plane margin, and leave
  // the far wall alone when the camera points back into the hall.
  const near=front.exterior ? .46 : 0;
  const bottom = front.headerOnly ? tall - HEADER_HEIGHT : 0;
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / SAMPLE));
  let margin = 0;
  for (let i = 0; i <= steps; ++i) {
    const x = ax - eye.x + (bx - ax) * i / steps;
    const y = ay + eye.z + (by - ay) * i / steps;
    const depth = x * dx + y * dy;
    if (depth <= -near || depth >= run) continue;
    const share = depth / run;
    const side = near+1.6 * share + SAMPLE / 2 + LIP - Math.abs(x * dy - y * dx);
    if (side <= 0) continue;
    const z = (eye.y - h) * (1 - share);
    margin = Math.max(margin, Math.min(side, depth+near, run - depth, tall - z + LIP, z + 2 * share - bottom + LIP));
    if (margin >= 0.3) return 1;
  }
  return MathUtils.smoothstep(margin, 0, 0.3);
}

/** Both endpoints come from the build, never from the previous frame. A pane keeps its
 * capped sill. A header over a doorway contracts to its top centreline, leaving no step. */
function section(position: BufferAttribute, [start, end]: [number, number], front: ShopFront) {
  const from = start * 3;
  const full = (position.array as Float32Array).slice(from, end * 3);
  const cut = full.slice();
  const { wall: [ax, ay, bx, by], h, tall } = front;
  const dx = bx - ax, dy = by - ay;
  for (let i = 0; i < cut.length; i += 3) {
    if (front.headerOnly) {
      const u = ((full[i] - ax) * dx + (-full[i + 2] - ay) * dy) / (dx * dx + dy * dy);
      cut[i] = ax + u * dx;
      cut[i + 1] = h + tall;
      cut[i + 2] = -(ay + u * dy);
    } else {
      cut[i + 1] = h + (full[i + 1] - h) * SILL / tall;
    }
  }
  return (amount: number): void => {
    if (amount === 0 || amount === 1) position.array.set(amount === 0 ? full : cut, from);
    else for (let i = 0; i < full.length; ++i) position.array[from + i] = full[i] + (cut[i] - full[i]) * amount;
    position.addUpdateRange(from, full.length);
    position.needsUpdate = true;
  };
}

export function shopSections(frame: BufferGeometry, glass: BufferGeometry, fronts: readonly ShopFront[]) {
  const positions = (g: BufferGeometry) => (g.getAttribute('position') as BufferAttribute).setUsage(DynamicDrawUsage);
  const solid = positions(frame), clear = positions(glass);
  const windows = fronts.map(front => ({
    front, amount: 0,
    frame: section(solid, front.frame, front),
    glass: front.glass ? section(clear, front.glass, front) : null,
  }));
  const lastEye = new Vector3(), lastFocus = new Vector3();
  let active = false;
  return (eye?: Vector3, focus?: Vector3): void => {
    const distance = eye && focus ? eye.distanceTo(focus) : Infinity;
    const dx = eye && focus ? focus.x - eye.x : 0, dy = eye && focus ? eye.z - focus.z : 0;
    const run = Math.hypot(dx, dy);
    const close = (1 - MathUtils.smoothstep(distance, 20, 32)) * MathUtils.smoothstep(run, 0.5, 2);
    if (close === 0 && !active) return;
    if (eye && focus && close > 0) {
      if (active && lastEye.equals(eye) && lastFocus.equals(focus)) return;
      lastEye.copy(eye);
      lastFocus.copy(focus);
    }
    active = close > 0;
    for (const pane of windows) {
      const amount = active ? close * across(pane.front, lastEye, lastFocus, dx / run, dy / run, run) : 0;
      if (pane.amount === amount) continue;
      pane.amount = amount;
      pane.frame(amount);
      pane.glass?.(amount);
    }
  };
}
