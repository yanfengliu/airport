// Keep the passenger's existing rig, wardrobe and animations. Fit a smooth
// portrait to joint 5, in the same +X left, +Y up, +Z forward frame. Work
// in mm about the eye line here, then store metres like the rest of the rig.
import { Uint8BufferAttribute } from 'three';
import data from './traveller-anatomy.json' with { type: 'json' };
import type { Model } from './library.ts';
import { TAU, Surface, border, clamp, spot, type Tint } from './tailor.ts';
import { CabinRig } from './cabin-rig.ts';
import { wardrobe, dress } from './traveller-wardrobe.ts';
import { claimRig } from './claim-motion.ts';
import { hair,hat } from './traveller-hair.ts';

const cache = new WeakMap<Model, Model>();
const rim = border(data.head.faces);

function face(s: Surface, skin: number, jaw: number, beard: boolean, variant: number, collar: number, brim: boolean, locks: number) {
  const tone = .9 + variant*.07;
  const { points, light, faces } = data.head;
  const start = s.slots.length;
  for (let i = 0, j = 0; i < points.length; i += 3, j++) {
    const x = points[i] / 100, y = points[i+1] / 100, z = points[i+2] / 100;
    const side = Math.abs(x), eye = side - 30.78;
    const lips = z > 89 ? spot(x / 22, (y + 67) / 7.2) : 0;
    const cheek = z > 0 ? spot((side-45) / 27, (y+32) / 23) : 0;
    const socket = z > 50 ? spot(eye/23, y/12) : 0;
    const stubble = beard && z > 0 ?
      clamp((-y-47+side*.42)/18) * clamp((z-23)/28) * (1-lips) * clamp((side-9-y*.45)/22) : 0;
    const forehead = (brim ? .45 : .16) * clamp((y + 11)/56) * clamp((z+58)/97);
    const mouth = z > 95 ? spot(x / 24, (y + 67) / 3.8) : 0;
    const eyelash = z > 94 ? spot(eye / 15, (y-4.9)/1.36) : 0;
    const shade = tone * (.19 + .81 * (light[j] / 255)**1.7) *
      (1 - .60*stubble - .30*socket - .38*mouth - .49*eyelash) * (1-forehead);
    const flush = .23*cheek + .63*lips;
    // Both eyelid margins close over the eye rather than scaling the eyeball.
    const lid = z > 83 && Math.abs(eye) < 15 ? clamp(1.8 - Math.abs(y)/10) * clamp((15 - Math.abs(eye))/4) : 0;
    const neck = clamp((-y - 97) / 47) * clamp((60-z) / 42);
    const tip = spot(x/16,(y+33)/18) * clamp((z-101)/14);
    const smile = z > 94 ? spot((side-19)/9,(y+67)/11) : 0;
    const temple = clamp((z-66)/35) * spot(eye/21,y/12);
    const throat = spot(x/37,(y+103)/46) * clamp((62-z)/17);
    // A fine undercoat follows the cranium underneath the parted locks.
    // Keep the outer ears and temples bare.
    const scalp = locks>=0 && (y>70 || (z<38 && y>27) || (z<-26 && y>-54));
    s.point(x * (1 + jaw * clamp(-y/95)), y + (1+variant*2.4)*smile - .24*lid*y*temple,
      z + neck*27 + .7*temple + (variant-.4)*10*tip, scalp ? locks : skin, scalp ? .43 : shade * (1-.53*throat),
      [1+.1*cheek, .96-flush, .928-.53*flush], 5, lid * (-1.1 - .76*y) * s.size * .001);
  }
  for (const i of faces) s.triangles.push(start + i);
  // Continue the cut at the base of the scanned neck all the way to the
  // collar. The upper loop follows the nod. The shoulders own the last one.
  const first = s.slots.length;
  let loop = rim.map(i => start + i);
  for (let j=1;j<=11;j++) {
    const fraction = j===11 ? 1.38 : j/10, scale = 1 + .12*clamp((fraction-.5)*2)**2;
    const joint = j<10 ? 4 : 3, value = .72 + .15*Math.sin(fraction*3.14);
    const next = rim.map(i => {
      const id = start+i, k = 3*id;
      const dx = s.xyz[k]/.053, dz = (s.xyz[k+2]-.004)/.052;
      const r = 1 + (1/Math.max(.6,Math.hypot(dx,dz)) - 1) * clamp(fraction*2.1);
      const y = s.xyz[k+1] + (collar - s.xyz[k+1]) * fraction;
      return s.vertex(dx*.053*r*scale, y, dz*.057*r*scale, joint, skin, value, [1,.95,.935]);
    });
    for (let i=0; i<loop.length; i++) {
      const j = (i+1)%loop.length;
      s.triangles.push(loop[j],loop[i],next[i],loop[j],next[i],next[j]);
    }
    loop = next;
  }
  return { first, count: rim.length };
}

function eyes(s: Surface, hair: number, variant: number) {
  const [ex,, ez] = data.eye.map(v => v / 100);
  const iris: Tint = variant < 0.23 ? [.051,.14,.16] : variant < .37 ? [.124,.156,.082] : [.125,.055,.023];
  const segments = 24;
  for (const side of [-1,1]) {
    // A shallow cap of sclera sits behind the eyelids. The pupil, iris and
    // catchlight sit on that same sphere, with a dark limbal ring.
    const centre = s.point(side*ex, 0, ez+15.6, -1, 1,[.004,.003,.003]);
    s.attributes[centre*3+2] = 1;
    let prior = -1;
    for (const [r, colour] of [[2.66,[.006,.005,.004]], [2.9,iris], [5.4,iris],
        [5.8,[.019,.016,.016]], [6.15,[.415,.392,.347]], [9,[.365,.347,.306]], [13,[.265,.232,.215]], [15.25,[.183,.115,.113]]] as [number, Tint][]) {
      const first = s.slots.length;
      for (let i = 0; i < segments; i++) {
        const t = TAU * i / segments;
        const x = r * Math.cos(t), y = r * Math.sin(t);
        const highlight = spot((x+2.4)/1.27, (y-1.65)/1.24);
        const pt = s.point(side*ex+x, y+.3, ez + Math.sqrt(15.6**2 - r*r), -1, .83 - .035*y,
          colour.map(c => c + highlight*1.9) as Tint);
        s.attributes[pt*3+2] = clamp((13-r)/6);
      }
      if (prior >= 0) s.stitch(prior, first, segments);
      else s.cap(centre,first,segments);
      prior = first;
    }
    // Fit the brow to the actual forehead. End hairs taper towards the temple.
    const points = data.head.points;
    for (let i = 0; i <= 13; i++) {
      const u = i / 13;
      const x = 14 + 39*u, y = 12.4 + 4.9*Math.sin(3.33*u) - 2.2*u + variant*3.1;
      let z = -Infinity;
      for (let k = 0; k < points.length; k += 3) {
        const x0 = points[k]/100, y0 = points[k+1]/100;
        if (Math.abs(y0-y) < 17 && Math.abs(x0-x) < 14)
          z = Math.max(z, points[k+2]/100 - .062*((x0-x)**2+(y0-y)**2));
      }
      if (!Number.isFinite(z)) throw Error('Missing brow surface');
      const r = (2+variant*1.4) * (1-u**2) + .23;
      const a = s.point(side*x, y-r, z+2.55, hair, .34);
      s.point(side*x, y+r, z+2.65, hair, .51);
      if (i) {
        if (side > 0) s.triangles.push(a-2, a, a+1, a-2, a+1, a-1);
        else s.triangles.push(a-2, a+1, a, a-2, a-1, a+1);
      }
    }
  }
}

function glasses(s: Surface, light: boolean) {
  const frame: Tint = light ? [.18,.145,.1] : [.025,.018,.014];
  const n = 30;
  for (const side of [1,-1]) {
    const first = s.slots.length;
    for (let j=0; j<4; j++) for (let k=0; k<n; k++) {
      const t = k*TAU/n, outside = j===1 || j===2;
      const x = 34 + (outside?26:24.1)*Math.cos(t);
      const y = (outside?18.4:16.5)*Math.sin(t) - 2.5;
      s.point(side*x,y,111.8-x*x*.0026+(j<2?2.5:0), -1, j===0?2.3:.88, frame);
    }
    for (let j=0;j<4;j++) s.stitch(first+j*n, first+((j+1)%4)*n, n, side<0);
    // Full bridge over the nose, hinges, temples and curved ear tips.
    for (const points of [[[0,4,115],[4.5,3.6,114],[10,2.4,113]],[[58,1,105],[63,1.7,104],[68,2,94],[77,5,-8],[78,-9,-19]]]) {
      let prev = -1;
      for (const [x,y,z] of points) {
        const ring = s.slots.length;
        for (const k of [-1,1]) for (const h of [k,-k]) {
          const bridge = x < 20;
          s.point(side*(x+(bridge?0:k*1.34)),y+h*1.76,z+(bridge?k*1.24:0),-1,k<0?.65:1.13,frame);
        }
        if (prev>=0) s.stitch(prev,ring,4,side>0);
        prev = ring;
      }
    }
  }
}

/** A private copy for close views. Preserve the original slot counts for
 * outfit colours, including sleeve lining and Foundry outer garments. */
export function travellerFace(model: Model): Model {
  const cached = cache.get(model);
  if (cached) return cached;
  const { info, geometry } = model, rest = claimRig(model);
  if (!rest || !info.parts || !geometry.index || geometry.hasAttribute('portrait')) return model;
  const s = new Surface();
  const { position, slot, bone } = geometry.attributes, parts = info.parts;
  const headwear = new Set<number>();
  const lookup = new Int32Array(position.count).fill(-1);
  let key = 0;
  for (const c of info.id) key = (Math.imul(key,31) + c.charCodeAt(0)) >>> 0;
  const variant = (key % 997) / 997;
  const child = info.poses?.sit?.[1] === 1 && (info.humanBase ?? info.id).includes('child');
  const small = info.id.startsWith('spectator');
  const skin = parts.indexOf('body');
  if (skin < 0) return model;
  const locks = parts.findIndex(p => p === 'hair' || p === 'Silver hair');
  s.eye = child ? 1.072 : small ? 1.435 : 1.604;
  s.size = (child ? .86 : small ? .915 : 1) * (.975 + .05 * variant);
  s.wide = (child ? .90 : small ? .92 : 1) * (.965 + .087 * (key % 53) / 53);
  for (let i = 0; i < position.count; i++) {
    const joint = bone.getX(i), colour = slot.getX(i), part = parts[colour];
    if (joint === 5 || joint >= 22) {
      if (joint === 5 && part !== 'hair' && part !== 'Silver hair' && part !== 'face' && part !== 'body') headwear.add(colour);
      continue;
    }
    // Preserve carried articles and their original placement. Replace the
    // body as a whole to keep the jacket, hands and articulated legs joined.
    if (['body','coat','top','bottom','hands','feet','belt','Catalog cloth'].includes(part)) continue;
    lookup[i] = s.slots.length;
    s.xyz.push(position.getX(i),position.getY(i),position.getZ(i));
    s.bones.push(joint);
    s.slots.push(colour);
    s.lining.push(model.lining?.getX(i) ?? colour);
    s.attributes.push(0,0,0);
    s.tint.push(1,1,1,0);
  }
  const indices = geometry.index.array;
  for (let i = 0; i < indices.length; i+=3) {
    const a = lookup[indices[i]], b = lookup[indices[i+1]], c = lookup[indices[i+2]];
    if (Math.min(a,b,c) >= 0) s.triangles.push(a,b,c);
  }
  const rig = new CabinRig(model);
  dress(s, wardrobe(model,rig.bind,rig.palms));
  const brow = locks >= 0 ? locks : skin;
  const neck = face(s, skin, child ? -.075 : ((key % 89)/89-.5)*.21, /salaryman|business-flyer|visitor-with|photographer|athlete/.test(info.id),
    variant, child ? .915 : small ? 1.235 : 1.381, headwear.size > 0, locks);
  eyes(s, brow, variant);
  const long = /family|traveller-92|passenger-|hoodie|ski-|senior|luxury|business-/.test(info.id);
  const crop = /salaryman|athlete|photographer|backpacker/.test(info.id);
  const hairSlot = locks<0 ? parts[3] === 'body' ? 3 : skin : locks;
  if (locks>=0 || headwear.size) hair(s, hairSlot, long ? 57+115*variant : child ? 14 : 0,
    headwear.size || crop ? .02 : variant, key%2 ? -1 : 1, crop, !!headwear.size, info.id);
  if (/visitor-|senior-|commuter-38|family-parent|business-/.test(info.id)) glasses(s,key%2===0);
  if (headwear.size) {
    const [main, trim = main] = [...headwear];
    hat(s, info.id, main, trim);
  }
  const result = { ...model, neck, geometry: s.finish(), lining: new Uint8BufferAttribute(s.lining,1) };
  cache.set(model, result);
  return result;
}
