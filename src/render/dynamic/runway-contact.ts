// Flight altitude is wheel height. The model origin can be several metres
// ahead of the rear tyres, and the lowest point of a tyre changes as the nose comes up.
import type { BufferGeometry } from 'three';
import { hull } from '../../shared/airframe.ts';
import { CONFIG } from '../../sim/config.ts';

const CONTACT = 0.002; // Just above the runway and its coplanar markings, in metres.
const TREAD = 0.35; // Only the landing gear reaches this low on the fitted airliners.
const TAIL_MARGIN = 0.15;

/** Measured once on each type's own geometry in the aircraft layer (+x forward, +y up). */
export class RunwayContact {
  private readonly wheels: number[];
  private readonly groundLimit: number;
  private readonly reach: number;

  constructor(body: BufferGeometry, length: number, livery?: BufferGeometry) {
    const p = body.getAttribute('position');
    const split = length / 5; // Between the nose wheel and the main bogies.
    let main = Infinity, nose = Infinity;
    for (let i = 0; i < p.count; i++) {
      if (p.getX(i) > split) nose = Math.min(nose, p.getY(i));
      else main = Math.min(main, p.getY(i));
    }
    // The imported tyres end 4–6 cm above the ground. Extend only the bottom of the
    // tread on the layer's private mesh. Keep the axles, door sills and cabin fixed.
    const wheels: [number, number][] = [];
    let heel = Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      if (y >= TREAD) continue;
      const base = x > split ? nose : main;
      const h = CONTACT + (TREAD - CONTACT) * (y - base) / (TREAD - base);
      p.setY(i, h);
      if (x > split) continue;
      wheels.push([x, h]);
      if (y === main) heel = Math.min(heel, x);
    }
    body.computeBoundingSphere();
    if (body.boundingBox) body.computeBoundingBox();
    this.wheels = hull(wheels);
    // About the last wheel on the ground, the first point to strike sets the rotation
    // limit. If another tyre corner becomes lower, the whole aircraft only rises.
    let limit = Math.PI / 2, reach = 0;
    for (const geometry of livery ? [body, livery] : [body]) {
      const vertices = geometry.getAttribute('position');
      for (let i = 0; i < vertices.count; i++) {
        const behind = heel - vertices.getX(i);
        if (behind <= 0 || vertices.getY(i) < TREAD) continue;
        const h = vertices.getY(i) - CONTACT;
        const radius = Math.hypot(behind, h);
        limit = Math.min(limit, Math.atan2(h, behind) - Math.asin(TAIL_MARGIN / radius));
        reach = Math.max(reach, radius);
      }
    }
    this.groundLimit = limit;
    this.reach = reach;
  }

  /** Ease out of the pitch limit as the wheels lift. For an extra angle d the tail can
   * drop at most reach*d. Allow that angle once the wheels have risen this far plus
   * the height gained accelerating into the climb over d/pitchRate seconds. */
  pitch(requested: number, alt: number): number {
    if (requested <= this.groundLimit) return requested;
    const k = CONFIG.flight.pitchRate ** 2 / CONFIG.climb.build;
    const start = this.reach * k;
    return Math.min(requested, this.groundLimit + Math.sqrt(start * start + 2 * alt * k) - start);
  }

  /** Height of the body origin above the simulated wheel plane, at the displayed pitch. */
  lift(pitch: number): number {
    if (!pitch) return 0;
    const s = Math.sin(pitch), c = Math.cos(pitch);
    let low = Infinity;
    for (let i = 0; i < this.wheels.length; i += 2) low = Math.min(low, this.wheels[i] * s + this.wheels[i + 1] * c);
    return CONTACT - low;
  }
}
