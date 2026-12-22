import { Matrix4 } from 'three';
import { lowerArm } from './cabin-elbows.ts';
import type { Model } from './library.ts';
import { cabinSit } from './cabin-pose.ts';

// Five motion scales keep the texture small. All original seated size factors remain intact.
const sizes = [0.94, 0.97, 1, 1.03, 1.059];
const RISE = 32, STEP = 24, DISTANCE = 0.24;
const ease = (p: number, begin = 0, end = 1) => {
  const t = Math.max(0, Math.min(1, (p - begin) / (end - begin)));
  return t * t * (3 - 2 * t);
};

/** Keep the crowd at seat.x facing +X. Rise goes from zero on the cushion to one
 * when moving. Across is the signed distance in metres from the destination seat. */
export function cabinMotion(model: Model, size: number, rise: number, across = 0): { frame: number; size: number } {
  const poses = model.info.poses!;
  if (rise <= 0 || !poses.rise) return { frame: cabinSit(model, size), size };
  const child = poses.sit[1] === 1;
  const group = child ? 0 : Math.max(0, Math.min(sizes.length - 1, Math.round((size - 0.94) / 0.03)));
  const phase = Math.round(across * STEP / DISTANCE);
  const frame = rise >= 1 ? poses.scoot[0] + group * STEP + ((phase % STEP) + STEP) % STEP :
    poses.rise[0] + group * RISE + Math.round(rise * (RISE - 1));
  return { frame, size: child ? 1 : sizes[group] };
}

export interface RowSample { frame: number; next: number; mix: number; size: number }

/** The pose atlas is sampled every centimetre. Locate the two surrounding
 * samples by signed distance. A support shoe moves exactly opposite the
 * passenger between samples, including when travelling towards the aisle. */
export function rowSample(model: Model, size: number, rise: number, across=0): RowSample {
  const clips=model.info.poses!;
  if (rise<=0 || !clips.rise) {
    const frame=cabinSit(model,size);
    return { frame,next:frame,mix:0,size };
  }
  const walk=rise>=1;
  const t=walk ? across*STEP/DISTANCE : rise*(RISE-1);
  const whole=Math.floor(t);
  const i = walk ? ((whole%STEP)+STEP)%STEP : whole;
  const child=clips.sit[1]===1;
  const group=child ? 0 : Math.max(0,Math.min(sizes.length-1,Math.round((size-.94)/.03)));
  const start=walk ? clips.scoot[0]+group*STEP : clips.rise[0]+group*RISE;
  return { frame:start+i, next:start+(walk ? (i+1)%STEP : i+1), mix:t-whole, size:child ? 1 : sizes[group] };
}

export function sampleRow(model: Model, {frame,next,mix}: RowSample, out: Float32Array, offset=0): void {
  const stride=12*model.info.bones!, atlas=model.poses!;
  const a=stride*frame, b=stride*next;
  for (let i=0;i<stride;i++) out[i+offset] = atlas[a+i]+mix*(atlas[b+i]-atlas[a+i]);
}

/** Attach to the seat model once. Its coordinates already describe the fitted
 * seated surface, including the fold of the coat. Keep the original seated poses. */
export function withCabinMotion(model: Model): Model {
  const info = model.info, src = model.poses, clips = info.poses, bones = info.bones;
  if (!src || !bones || !clips?.sit || clips.rise) return model;
  const stride = bones * 12, first = src.length / stride, child = clips.sit[1] === 1;
  const scales = child ? [1] : sizes, walking = first + scales.length * RISE;
  const poses = new Float32Array((walking + scales.length * STEP) * stride);
  poses.set(src);
  const { position, bone } = model.geometry.attributes;
  const fitted = !!model.neck && !child;
  let crown = 0, coat = 0.32, camera = 0, visor = 0, sole = Infinity, gatherRoom = 0.12;
  for (const i of model.geometry.index!.array) {
    const b = bone.getX(i), z = position.getZ(i);
    crown = Math.max(crown, position.getY(i));
    if (b === 15 || b === 19) coat = Math.min(coat, z);
    if (b === 3) camera = Math.max(camera, z);
    // Keep thumbs on their own side even for the wide mittens.
    if (b === 9 || b === 13) gatherRoom = Math.min(gatherRoom, Math.abs(position.getX(i)) / 0.38);
    if (b === 5) visor = Math.max(visor, z);
    if (b === 16 || b === 17 || b === 20 || b === 21) sole = Math.min(sole, position.getY(i));
  }
  for (const [group, size] of scales.entries()) {
    const cap = (crown - 0.45) * size + 0.45;
    const headRise = child ? 0.016 : Math.min(0.225, 1.623 - cap);
    const m = new Matrix4(), t = new Matrix4();
    for (let i = 0; i < RISE + STEP; i++) {
      const walk = i >= RISE;
      const frame = walk ? walking + group * STEP + i - RISE : first + group * RISE + i;
      const time = walk ? 1 : i / (RISE - 1), phase = walk ? ((i - RISE) * 2 * Math.PI / STEP) : 0;
      const lift = ease(time, 0.16, 0.91), gather = ease(time, 0.14, 0.77), slide = child ? ease(time, 0.07, 0.80) : lift;
      const rock = Math.sin(Math.PI * ease(time, 0, 0.85));
      const bob = walk ? 0.008 * Math.sin(phase) ** 2 : 0;
      for (let b = 0; b < bones; b++) {
        const side = b < 18 ? 1 : -1;
        const step = side * Math.sin(phase);
        const shift = walk ? side * DISTANCE * Math.min(i - RISE, STEP - (i - RISE)) / STEP : 0;
        const foot = walk ? 0.028 * Math.max(0, step) ** 2 : 0;
        const rotate = (cy: number, cz: number, dy: number, dz: number, pitch: number, yaw = 0, cx = 0, roll = 0) => {
          m.makeRotationX(pitch);
          if (yaw) m.premultiply(t.makeRotationY(yaw));
          if (roll) m.multiply(t.makeRotationZ(roll));
          m.setPosition(cx, cy + dy, cz + dz).multiply(t.makeTranslation(-cx, -cy, -cz));
        };
        const squeeze = (centre: number, ratio: number) => {
          const a = m.elements;
          a[2] *= ratio; a[6] *= ratio; a[10] *= ratio; a[14] = centre + (a[14] - centre) * ratio;
        };
        if (b >= 14 && b <= 21) {
          const leg = (b - 14) % 4;
          const dy = child ? -sole * lift ** 3 : 0;
          const gatherKnees = child && side > 0 ? 0.036 * ease(lift, 0, 0.5) : 0;
          if (leg === 0) {
            // Turn the thighs around the knees and slide forward off the cushion.
            if (child) rotate(0.48, side > 0 ? 0.374 : 0.342, dy, 0.060 * lift + 0.053 * Math.sin(Math.PI * lift) - gatherKnees, 1.35 * lift);
            else {
              rotate(0.481, 0.412, bob + 0.013 * lift, -0.007 * lift, 1.165 * lift);
              squeeze(0.405, 1 - (fitted ? .08 : .28) * lift);
              // Hips stay behind the knees while the shins take the weight.
              // Pull the hem with them, clear of the hands at the waist.
              const bend = (fitted ? .243 : .286) * lift, a = m.elements;
              for (let j = 0; j < 16; j += 4) a[j + 2] -= bend * a[j + 1];
              a[14] += 0.532 * bend;
            }
          } else {
            m.makeTranslation(leg > 1 ? shift : 0, dy + foot, child ? 0.055 * lift + 0.042 * Math.sin(Math.PI * lift) - gatherKnees : leg === 1 ? -0.005 * lift : 0.018 * lift);
            if (!child && leg === 1 && coat < 0.30) squeeze(0.410, 1 - 0.67 * lift);
            // Gathering the cuffs and bringing the shoes 6 mm closer to the
            // midline leaves room for the next passenger's outstretched leg.
            if (!child && leg === 1) m.elements[0] = 1 - 0.08 * lift;
            if (!child && leg > 1) {
              m.elements[12] -= side * 0.006 * lift;
              if (fitted && foot>0) {
                // Clear the carpet at toe-off, roll through the swing and
                // flatten before loading the next step. The planted sole
                // keeps its original transform along the entire contact.
                const pitch = .124 * Math.sin(2*phase) * (foot/.028);
                m.multiply(t.makeTranslation(0, .075, .405));
                m.multiply(t.makeRotationX(pitch));
                m.multiply(t.makeTranslation(0,-.075,-.405));
              }
            }
          }
          if (walk && leg < 2) {
            // Hold each support shoe at its floor contact while the body moves past it.
            const hip = child ? 0.50 : 0.84, shear = shift / (hip - 0.09), a = m.elements;
            for (let j = 0; j < 16; j += 4) a[j] -= shear * a[j + 1];
            a[12] += hip * shear;
          }
          m.premultiply(t.makeScale(1 / size, 1 / size, 1 / size));
        } else {
          const y = (raw: number) => (raw - 0.45) * size + 0.45;
          if (b === 5 || b >= 22) {
            rotate(y(child ? 1.02 : 1.15), 0.11 * size, headRise * lift + bob - 0.029 * rock,
              (child ? 0.214 : Math.min(0.170, 0.438 - visor * size)) * slide + 0.022 * rock, 0.18 * lift + 0.09 * rock, 0.14 * lift + 0.055 * Math.sin(phase));
          } else if (b === 8 || b === 9 || b === 12 || b === 13) {
            // Fold both forearms forward before the turn. Leave space
            // between the coat and the latch on the next tray table.
            const left = b < 10;
            if (fitted) {
              // Gather the hands by turning at the elbow. Fold the right
              // a little farther so the fingers overlap in depth as the
              // passenger squeezes between the armrest and the next tray.
              const inward = (left ? -1 : 1) * Math.min(.24, gatherRoom*1.3);
              const reach = .128 + .22*(sizes[sizes.length-1]-size);
              rotate(y(.73), .18 * size, .213*slide + bob, reach*slide,
                (left ? .33 : .42)*gather, inward*gather, (left ? .163 : -.163)*size);
              squeeze(.408,1-.34*ease(time,.1,.65));
            } else {
              rotate(y(child ? 0.71 : 0.73), 0.087 * size, (child ? 0.025 : 0.189) * slide + bob,
                (child ? 0.222 : 0.092) * slide, (left ? -0.19 : -0.08) * gather, (left ? -gatherRoom : gatherRoom) * gather,
                (left ? 1 : -1) * (child ? 0.109 : 0.163) * size);
              squeeze(child ? 0.462 : 0.413, 1 - (child ? 0.74 : 0.79) * ease(time, 0.035, child ? 0.74 : 0.58));
            }
          } else {
            const hip = b === 0, spine = b === 1 || b === 2, neck = b === 4;
            const high = child ? 0.02 : hip ? 0.259 : spine ? 0.203 : neck ? headRise : headRise * 0.48 + 0.117;
            const fore = child ? (b < 2 ? 0.356 : spine ? 0.303 : neck ? 0.207 : 0.246) :
              hip ? 0.174 : spine ? 0.182 : neck ? 0.164 : b === 3 ? Math.min(0.185, 0.437 - camera * size) : 0.166;
            // Seated elbows start 18 degrees farther forward. During
            // the rise gather them before the next tray comes into reach.
            if (b === 7 || b === 11) {
              // Swing the elbow out as the hem passes underneath. Returning
              // it before the sidestep keeps the original row clearance.
              const sign = b === 7 ? 1 : -1;
              const flare = child ? 0 : 0.055 * (4 * time * (1 - time)) ** 2;
              rotate(y(child ? 0.874 : 0.974), 0.060 * size, high * lift + bob, fore * slide,
                -0.11 * slide, 0, sign * 0.165 * size, sign * flare);
            } else m.makeTranslation(0, high * lift + bob, fore * slide + (child ? 0 : 0.026 * rock));
            if (child && b < 2) squeeze(0.35, 1 - 0.47 * slide);
            if (!child && hip) squeeze(0.297, 1 - (fitted ? .18 : .43) * lift);
            if (!child && spine) squeeze(0.160, 1 - 0.17 * lift);
          }
          m.multiply(t.makeTranslation(0, 0.45 * (1 - size), 0));
          const a = m.elements;
          a[12] /= size; a[13] /= size; a[14] /= size;
          if (time < 0.33 && (b === 8 || b === 9 || b === 12 || b === 13)) {
            lowerArm(t.identity(), info.id, b, cabinSit(model, size), 1 - ease(time, 0, 0.33), model.geometry.hasAttribute('portrait'));
            m.multiply(t);
          }
        }
        const a = m.elements, k = frame * stride + b * 12;
        for (let j = 0; j < 12; j++) poses[k + j] = a[(j % 4) * 4 + Math.floor(j / 4)];
        if (model.neck && b>=22 && b<=30) {
          const w=(31-b)/10, chest=frame*stride+36, head=frame*stride+60;
          for (let j=0;j<12;j++) poses[k+j] = poses[chest+j]*(1-w) + poses[head+j]*w;
        }
      }
    }
  }
  return { ...model, poses, info: { ...info, poses: { ...clips,
    rise: [first, scales.length * RISE], scoot: [walking, scales.length * STEP] } } };
}
