// Made-to-measure outerwear. Positions here and in the walking rig are
// metres, +X to the passenger's left, +Z forward. The arm and head
// openings overlap the next surface on the inside of the garment.
import type { Vector3 } from 'three';
import type { Model } from './library.ts';
import { TAU, Surface, clamp, spot, type Tint } from './tailor.ts';
import { sleeve } from './traveller-arms.ts';
import { trousers } from './traveller-legs.ts';

export interface Cut {
  bind: Vector3[];
  grip: Vector3[];
  id: string;
  skin: number;
  top: number;
  coat: number;
  pants: number;
  feet: number;
  short: boolean;
  formal: boolean;
  quilt: boolean;
  child: boolean;
  height: number;
  width: number;
  weight: number;
  detail: number;
}

export function wardrobe(model: Model, bind: Vector3[], grip: Vector3[]): Cut {
  const { parts, id } = model.info;
  // The largest surface establishes the original garment colour. Metal
  // toggles, piping and badges can use different slots with the same name.
  function cloth(name: string, fallback: number) {
    let index = -1;
    for (const [i,part] of parts!.entries()) {
      if (part===name && (index<0 || model.slotCounts[i]>model.slotCounts[index])) index=i;
    }
    return index<0 ? fallback : index;
  }
  const skin = parts!.indexOf('body');
  const top = cloth('top',-1);
  const coat = cloth('Catalog cloth',cloth('coat',top));
  const child = id.includes('child');
  const height = bind[4].y/1.42, width = bind[7].x/.193;
  let key = 0;
  for (const char of id) key = (Math.imul(key,67) + char.charCodeAt(0)) >>> 0;
  return { bind, grip, id, skin, coat, top:top<0 ? coat : top, pants:cloth('bottom',-1), feet:cloth('feet',-1), child,
    short: /backpacker|athlete|child|tourist/.test(id), formal: /salaryman|business|luxury|visitor|commuter-52/.test(id),
    quilt: /ski-|family|student|spectator|traveller-92/.test(id), height, width,
    weight: .932+(key%17)*.0078, detail: (key%83)/83 };
}

const seam: Tint = [.52,.54,.57];
const silver: Tint = [.33,.38,.4];

type Course = [height:number, width:number, depth:number, centre:number, joint:number, shade:number];

function body(s: Surface, cut: Cut) {
  const { coat, top, formal, quilt, short, detail, weight, child, bind, width } = cut;
  const v = (y: number) => bind[0].y+(bind[4].y-bind[0].y)*(y-950)/470;
  const shell = (quilt ? 1.06 : short ? .96 : 1) * weight;
  const low = short ? 949 : formal ? 889 : quilt ? 922 : 937;
  const high = formal ? 1420 : quilt ? 1450 : 1426;
  // Roll over the shoulders into the sleeve cap. Bring in the waist, then
  // let out a little at the fastening and turn the hem back into the lining.
  const pattern: Course[] = [
    [high-25,57,58,1,3,.37],[high,69,70,0,3,.81],[high+1,75,74,0,3,1.16],
    [high-6,80,81,0,3,.97],[high-21,84,83,1,3,.82],
    [1401,121,89,2,3,.74],[1394,160,94,5,3,.96],[1378,184,101,7,3,.99],
    [1333,194,116,10,3,.97],[1289,191,125,13,3,.99],[1245,183,125,13,3,.96],
    [1192,175,117,11,2,.94],[1131,163,107,9,2,.91],[1093,162,108,10,1,.97],
    [1052,168,116,9,1,1.02],[1037,174,116,8,1,.85],[1022,182,123,8,0,.98],
    [990,181,119,6,0,.91],[low+23,186,120,3,0,.86],[low+14,184,117,2,0,.68],
    [low+12,187,119,2,0,.94],[low+2,187,119,2,0,.87],[low,182,117,2,0,.63],[low+18,139,93,3,0,.42],
  ];
  // The roll of a blazer lies below the rear collar and widens towards
  // the shoulders. The two sides mirror one another at the centre front.
  const collarDrop = formal?48 : quilt?15 : short ? 51 : 34;
  const n = 40;
  let previous = -1;
  for (let k=0;k<pattern.length;k++) {
    const [y,x,z,centre,joint,value] = pattern[k], start=s.slots.length;
    const body = k>=5 && k<=18;
    for (let i=0;i<n;i++) {
      const a=i*TAU/n, across=Math.sin(a), front=Math.cos(a);
      const fold = .010*Math.cos(13*a+2.7*k/9+detail) + .011*Math.cos(7*a+k*.4);
      const puff = quilt && body ? Math.sin(k*2.1)*.026 : 0;
      const bag = k<5 ? 1 : shell;
      const side = Math.sign(across)*Math.abs(across)**.94;
      const wave = k<5 ? 0 : Math.sin(4*a+detail)*2.4 + k/24*Math.sin(3*a)*4.8;
      const dip = (k<5 ? collarDrop : k<8 ? collarDrop*(8-k)/3 : 0) * (1+front)*.5;
      const arm = .41*spot((Math.abs(across)-1)/.18,(y-1230)/126);
      const stitch = !short && front>.98 ? .61 : .98;
      const depth = 1+fold+puff;
      const h = v(y+wave-dip);
      const rib = .95+fold*3.7+puff*.4;
      s.vertex(.001*width*side*x*bag*depth,h,.001*width*(front*z*bag*depth+centre),
        joint,coat,value*(1-arm)*stitch*rib);
    }
    if (previous>=0) s.stitch(previous,start,n);
    previous=start;
  }
  // Colour and thickness on the fastener, cuffs and lapels are readable at
  // the seat camera. They bend along the same spine as the jacket front.
  const front = (k: number) => 3*(previous-(pattern.length-1-k)*n);
  const panels = formal ? [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14] : [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21];
  if (!short || quilt) {
    for (const sign of [-1,1]) {
      let prior = -1;
      for (const k of panels) {
        const joint = pattern[k][4], j = front(k);
        const h = s.xyz[j+1], z=s.xyz[j+2];
        const u = formal ? clamp((h-v(1060))/(v(1370)-v(1060))) : 0;
        const lapel = formal ? .069*u + .003 : .001;
        const w = formal ? .05 * Math.sqrt(u) + .008 : .009;
        const start = s.slots.length;
        for (const [x,lift,slot,value] of [
          [0,.002,formal?top:-1,formal?.81:.62],
          [lapel,.0023,formal?top:-1,formal?1:.68],
          [lapel+.001,.007,coat,.67],
          [lapel+.004,.008,coat,1.03],
          [lapel+w,.003,coat,.94],
          [lapel+w+.002,0,coat,.48],
        ]) {
          const drop = .12 * (1-Math.sqrt(Math.max(.05,1-(x/.192)**2)));
          s.vertex(sign*x*width,h,z+(lift-drop)*width,joint,slot,value,slot<0?seam:undefined);
        }
        if (prior>=0) for (let i=0;i<5;i++) {
          const a=prior+i,b=start+i;
          if (sign>0) s.triangles.push(a,b,a+1,a+1,b,b+1);
          else s.triangles.push(a,a+1,b,a+1,b+1,b);
        }
        prior=start;
      }
    }
    if (!formal && !child) {
      const i = front(9), x=.002, y=s.xyz[i+1], z=s.xyz[i+2]+.012;
      // Pull tab hanging a little to one side.
      const first = s.slots.length;
      for (let k=0;k<10;k++) {
        const a = k*TAU/10;
        s.vertex(x+.006*Math.cos(a),y+.013*Math.sin(a),z,3,-1,.89,silver);
      }
      s.cap(s.vertex(x,y,z+.002,3,-1,1.4,silver),first,10);
    }
  }
}

export function dress(s: Surface, cut: Cut): void {
  body(s,cut);
  trousers(s,cut);
  for (const side of [-1,1]) sleeve(s,cut,side);
}
