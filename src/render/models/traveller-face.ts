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
import { action } from './portrait-skin.ts';
import { stitchJoint } from './cloth-skin.ts';
import { browSurface, character, sculpt, type Character } from './portrait-shape.ts';
import { hair,hat } from './traveller-hair.ts';

const cache = new WeakMap<Model, Model>();
const rim = border(data.head.faces);

function face(s: Surface, skin: number, jaw: number, build:Character, variant: number, collar: number, brim: boolean, locks: number) {
  const { shape,close,smile,brows } = sculpt(build);
  const { beard,age } = build;
  const tone = .9 + variant*.07;
  const { points, light, faces } = data.head;
  const start = s.slots.length;
  for (let i = 0, j = 0; i < points.length; i += 3, j++) {
    const x = points[i] / 100, y = points[i+1] / 100, z = points[i+2] / 100;
    const side = Math.abs(x), eye = side - 30.78;
    const lips = z > 89 ? spot(x / 22, (y + 67) / 7.1) : 0;
    const cheek = z > 0 ? spot((side-45) / 27, (y+32) / 23) : 0;
    const socket = z > 50 ? spot(eye/23, y/12) : 0;
    const stubble = beard && z > 0 ?
      clamp((-y-47+side*.42)/18) * clamp((z-23)/28) * (1-lips) * clamp((side-9-y*.45)/22) : 0;
    const forehead = (brim ? .45 : .16) * clamp((y + 11)/56) * clamp((z+58)/97);
    const mouth = z > 95 ? spot(x / 24, (y + 67) / 3.8) : 0;
    const eyelash = z > 91 ? spot(eye / 14, (y-4.9)/1.24) : 0;
    const waterline = z > 91 ? spot(eye / 15, (y+4.65)/1.3) : 0;
    const junction = z > 94 ? spot((side - 19) / 2.6,(y+67)/2) : 0;
    const nose = z > 100 ? spot((side - 7.7) / 4,(y+39.5)/2.8) : 0;
    const nasolabial = z > 63 ? spot((side - 20 - .31*(Math.abs(y)-46)) / 2.4,(y+56)/16) : 0;
    const fatigue = z > 68 ? spot(eye/17,(y+11-(eye/10)**2)/4.9) : 0;
    const line = z > 73 ? spot(x/39,(y-37)/12)*Math.sin(y*1.42) : 0;
    const texture = 1 + .024*Math.sin(x*11+y*3+z*2) + .013*Math.sin(y*6-x*17);
    const crease = clamp(.42*junction+.64*nose+.15*waterline+(.08+.26*age)*fatigue +
      (.08+.26*age)*nasolabial+.12*age*line);
    const shade = tone * (.19 + .81 * (light[j] / 255)**1.7) *
      (1 - .53*stubble - .27*socket - .39*mouth - .69*eyelash) * (1-forehead)*(1-crease)*texture;
    const flush = .114*cheek + (build.male?.31:.50)*lips + .036*fatigue;
    // Both eyelid margins close over the eye rather than scaling the eyeball.
    const lid = z > 83 && Math.abs(eye) < 15 ? clamp(1.8 - Math.abs(y)/10) * clamp((15 - Math.abs(eye))/4) : 0;
    const tip = spot(x/16,(y+33)/18) * clamp((z-101)/14);
    const temple = clamp((z-66)/35) * spot(eye/21,y/12);
    const throat = spot(x/37,(y+103)/46) * clamp((62-z)/17);
    // A fine undercoat follows the cranium underneath the parted locks.
    // Keep the outer ears and temples bare.
    const scalp = locks>=0 && (y>70 || (z<38 && y>27) || (z<-26 && y>-54));
    shape[i] *= 1 + jaw * clamp(-y/95);
    shape[i+1] -= .15*lid*y*temple;
    shape[i+2] += .73*temple + (variant-.4)*5*tip;
    // Meet on a shared curved margin even after shaping the cheekbones.
    const margin = -1.09+.004*eye*eye + Math.sign(y)*(.84*Math.max(0, Math.abs(y)-4.78)-.23);
    const lidY = lid*(margin-shape[i+1]);
    const pt = s.point(shape[i],shape[i+1],shape[i+2],scalp ? locks : skin,scalp ? .43 : shade*(1-.45*throat),
      [1+.037*cheek,.977-flush,.942-.57*flush],5,lidY*s.size*.001);
    if (!scalp) {
      if (lid) {
        // Slide the visible surface over the sphere, keeping the inner
        // lining behind it. The fold at the upper crease stays rounded.
        const dx = close[i]*.22, dy = shape[i+1]+lidY;
        const r2 = (Math.abs(shape[i]+dx)-30.78)**2 + dy*dy;
        const bulge = 79.54+Math.sqrt(Math.max(0,16.5**2-r2)) - shape[i+2];
        const dz = clamp((z-91)/3) * Math.max(Math.min(1.5,close[i+2]*.22),bulge);
        action(s,pt,1,dx,0,dz);
      }
      else if (y>5 && y<38 && z>51) action(s,pt,2,brows[i]*.25,brows[i+1]*.25,brows[i+2]*.25);
      else action(s,pt,lips>.22 ? 3 : 0,smile[i]*.25,smile[i+1]*.25,smile[i+2]*.25);
    }
  }
  for (const i of faces) s.triangles.push(start + i);
  // The border crosses three staggered rows of the source mesh. Relax
  // those edges onto the same loop so a nod cannot form a pointed nape.
  for (let pass=0; pass<4; pass++) {
    const next = rim.map((i,k) => {
      const l=start+rim[(k+rim.length-1)%rim.length], r=start+rim[(k+1)%rim.length];
      return [0,1,2].map(j=>.5*s.xyz[3*(start+i)+j]+.25*(s.xyz[3*l+j]+s.xyz[3*r+j]));
    });
    rim.forEach((i,k)=>next[k].forEach((v,j)=>{s.xyz[3*(start+i)+j]=v;}));
  }
  // Ease the silhouette, pigment and bend from the edge of the scan to
  // the collar. The throat stays in the shade of the jaw for a few rings.
  const first = s.slots.length;
  let loop = rim.map(i => start + i);
  for (let j=1;j<=11;j++) {
    const fraction = j===11 ? 1.44 : j/10, scale = 1 + .27*clamp((fraction-.3)*1.52)**2;
    const fade = clamp(fraction*1.95), transition = fade*fade*(3-2*fade);
    const joint = j<10 ? 4 : 3;
    const next = rim.map(i => {
      const id = start+i, k = 3*id;
      const w = (.048 + .004*build.fullness + (build.male ? .004 : 0))*s.wide;
      const depth = .054*s.size, centre = .003*s.size;
      const dx = s.xyz[k]/w, dz = (s.xyz[k+2]-centre)/depth;
      const side = Math.abs(dx);
      const muscle = spot((side-.69+.26*fraction)/.15,(fraction-.32)/.66)*clamp(2*dz);
      const r = 1 + (1/Math.max(.6,Math.hypot(dx,dz)) - 1 + muscle*.072)*transition;
      const y = s.xyz[k+1] + (collar - s.xyz[k+1])*fraction;
      const middle = .76 + .053*Math.sin(fraction*3.14) - .22*clamp((fraction-.57)*3.4);
      const value = s.tint[id*4]*(1-transition)+middle*transition;
      const pt = s.vertex(dx*w*r*scale, y, centre+dz*depth*r*(.33+.67*scale), joint, skin, value, [1,.97,.943]);
      const weight = 1-2*fraction;
      if (joint===4 && weight) stitchJoint(s,pt,weight>0 ? 5 : 3,Math.abs(weight));
      else action(s,pt,0);
      return pt;
    });
    for (let i=0; i<loop.length; i++) {
      const j = (i+1)%loop.length;
      s.triangles.push(loop[j],loop[i],next[i],loop[j],next[i],next[j]);
    }
    loop = next;
  }
  eyes(s, locks>=0 ? locks : skin, build, shape);
  return { first, count: rim.length };
}

function eyes(s: Surface, hair: number, build:Character, points:Float32Array) {
  const variant = build.iris, surface = browSurface(points);
  const [ex,, ez] = data.eye.map(v => v / 100);
  const iris: Tint = variant < 0.23 ? [.051,.14,.16] : variant < .37 ? [.124,.156,.082] : [.125,.055,.023];
  const segments = 32;
  for (const side of [-1,1]) {
    // A shallow corneal bulge over a deeper, pigmented iris. Store the
    // local meridian in the two free expression channels for the wet
    // surface normal. No white dot painted into the iris.
    const centre = s.point(side*ex, .3, ez+16.24, -1, 1,[.004,.003,.003]);
    s.attributes[centre*3+2] = 1;
    action(s,centre,4);
    let prior = -1;
    for (const [r, colour] of [[2.28,[.006,.005,.004]], [2.56,iris], [3.9,iris], [5.32,iris],
        [5.68,[.019,.016,.016]], [6.16,[.403,.369,.346]], [9,[.365,.347,.306]], [13,[.265,.232,.215]], [15.25,[.183,.115,.113]]] as [number, Tint][]) {
      const first = s.slots.length;
      for (let i = 0; i < segments; i++) {
        const t = TAU * i / segments;
        const x = r * Math.cos(t), y = r * Math.sin(t);
        const fibre = .20*Math.sin(13*t+variant*6) + .16*Math.cos(7*t-r*.28);
        const relief = r<=5.4 && r>=2.5 ? 1+fibre-(r>5?.20:0) : 1;
        const dome = .64 * Math.max(0,1-r*r/39);
        const pt = s.point(side*ex+x, y+.3, ez + Math.sqrt(15.6**2 - r*r) + dome - .68*Math.max(0,r-8.5),
          -1, (.83-.032*y)*relief, colour);
        action(s,pt,4,x,y);
        s.attributes[pt*3+2] = clamp((13-r)/6);
      }
      if (prior >= 0) s.stitch(prior, first, segments);
      else s.cap(centre,first,segments);
      prior = first;
    }
    // Fit the brow to the actual forehead. End hairs taper towards the temple.
    for (let i=0; i<=18; i++) {
      const u = i/18;
      const x = side*(12.5+40*u), y = 11.8+(.36+build.hairline*.74)*6*Math.sin(3.44*u)
        - 1.95*u + variant*3.5 + .44*side*build.expression;
      const r = (build.male ? 3.68 : 2.18+variant*.94)*(1-u**2) * (.59+.41*clamp(9*u)) + .18;
      const a = s.slots.length;
      for (const sign of [-1,1]) {
        const h = y + sign*r, z = surface(x,h);
        const b = s.point(x,h,z+.83,hair,sign<0 ? .265 : .45);
        action(s,b,2,0,2.04*(1-.52*u),.40);
      }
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
  const build = character(info.id,child);
  const neck = face(s, skin, child ? -.036 : ((key % 89)/89-.36)*.114, build,
    variant, child ? .915 : small ? 1.235 : 1.381, headwear.size > 0, locks);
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
