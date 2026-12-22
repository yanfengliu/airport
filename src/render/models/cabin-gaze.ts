import { CONFIG } from '../../sim/config.ts';
import { ease } from './cabin-rig.ts';
import type { Model } from './library.ts';

export interface Gaze {
  /** In the seated frame, positive yaw is left and positive pitch is down. */
  yaw: number;
  pitch: number;
}

/** On arrival the same clock counts down to standing. Start looking
 * before reaching for the belt and come back up after putting it down. */
export function beltLook(atSeat: number, wait: number): Gaze | undefined {
  const t = atSeat - wait, duration = CONFIG.turnaround.cabin.belt.motion;
  const down = ease(atSeat / 0.70) * ease((t + 0.56) / 0.79) * ease((duration + 0.56 - t) / 0.79);
  if (!down) return;
  return { yaw: 0.065 * down * (1 - 2 * ease(t / duration)), pitch: 0.34 * down };
}

/** The clips are baked with +Z facing the nose. Turn the face and
 * accessories together about the top of the neck. Measure the swept
 * brim against the same bay and sloping headrest as the seated mesh. */
export class SeatedHead {
  private readonly continuous: boolean;
  private readonly top: number;
  private readonly brim: number;
  private readonly points: Float32Array;
  private readonly count: number;

  constructor(model: Model) {
    this.continuous = !!model.neck;
    this.top = model.info.poses!.sit[1] === 1 ? 1.02 : 1.15;
    this.count = model.info.bones!;
    const { position, bone } = model.geometry.attributes;
    const points: number[] = [];
    let brim = 0;
    for (const i of new Set(model.geometry.index!.array)) {
      const b = bone.getX(i);
      if (b !== 5 && b < 22) continue;
      brim = Math.max(brim, Math.abs(position.getX(i)));
      points.push(position.getX(i), position.getY(i) - this.top, position.getZ(i) - 0.125);
    }
    this.brim = brim;
    this.points = Float32Array.from(points);
  }

  turn(row: Float32Array, size: number, width: number, { yaw, pitch }: Gaze): void {
    const p = this.points;
    const limit = (width / 2 - 0.007) / size;
    // The widest hat needs 20 mm each way to finish a 28 degree turn.
    // If space is tight, turn less instead of compressing the hat.
    yaw *= Math.min(1, Math.max(0, (limit - this.brim) / 0.020));
    const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    // At cushion height the wings project to -23 mm. They recede 1 in 10
    // with height. Keep another 5 mm of air at the closest point.
    const rest = -0.018 / size - 0.10 * (this.top - 0.45);
    let left = 0, right = 0, lean = 0.06 * Math.max(0, pitch);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i+1], z = p[i+2];
      const f = sp * y + cp * z, across = cy * x + sy * f;
      left = Math.max(left, across - limit);
      right = Math.max(right, -across - limit);
      lean = Math.max(lean, rest - 0.10 * (cp * y - sp * z) - (0.125 + cy * f - sy * x));
    }
    // The child's neck is joined to the jaw. The adult heads pivot
    // separately and the neck joint also carries the jacket collar.
    const neck = !this.continuous && this.top === 1.02 ? 0.45 : 0.10;
    const lift = row[7];
    for (let b = 4; b < this.count; b++) {
      if (b > 5 && b < 22) continue;
      const k = b * 12, w = b === 4 ? neck : this.continuous && b>=22 && b<=30 ? (31-b)/10 : 1;
      const s = w === 1 ? sy : Math.sin(yaw * w), c = w === 1 ? cy : Math.cos(yaw * w);
      const a = w === 1 ? sp : Math.sin(pitch * w), d = w === 1 ? cp : Math.cos(pitch * w);
      const centre = a * this.top + d * 0.125;
      row[k] = c;
      row[k+1] = s * a;
      row[k+2] = s * d;
      row[k+3] = w * (right - left) - s * centre;
      row[k+4] = 0;
      row[k+5] = d;
      row[k+6] = -a;
      row[k+7] = lift + (1 - d) * this.top + a * 0.125;
      row[k+8] = -s;
      row[k+9] = c * a;
      row[k+10] = c * d;
      row[k+11] = w * lean + 0.125 - c * centre;
    }
  }
}
