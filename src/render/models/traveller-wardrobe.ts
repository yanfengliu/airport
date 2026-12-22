// Made-to-measure outerwear. Positions here and in the walking rig are
// metres, +X to the passenger's left, +Z forward. The arm and head
// openings overlap the next surface on the inside of the garment.
import type { Vector3 } from 'three';
import { uniformFor, type Uniform } from './foundry-wardrobe.ts';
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
  uniform?: Uniform;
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
  const child = id.includes('child'), uniform = uniformFor(id);
  if (uniform) {
    // A radio, pitcher or broom may be welded to the palm joint.
    // Locate the empty hand on skin or glove vertices only. The
    // attachment is carried separately in this wardrobe.
    const { position,slot,bone }=model.geometry.attributes;
    grip=grip.map((p,side)=>{
      const joint=side?13:9;
      const mid=p.clone().setScalar(0), point=mid.clone();
      let count=0;
      for (let j=0;j<bone.count;j++) if (bone.getX(j)===joint) {
        const part=parts![slot.getX(j)];
        if (part!=='body' && part!=='hands') continue;
        mid.add(point.fromBufferAttribute(position,j));
        count++;
      }
      return count ? mid.divideScalar(count) : p;
    });
  }
  // The ramp vest and cabin jacket come without a trouser slot.
  const trouser = uniform === 'ramp' ? top : uniform === 'cabin' ? coat : -1;
  const formal = uniform === 'desk' || uniform === 'pilot' || uniform === 'cabin' ||
    uniform === 'store' || /salaryman|business|luxury|visitor|commuter-52/.test(id);
  const height = bind[4].y/1.42, width = bind[7].x/.193;
  let key = 0;
  for (const char of id) key = (Math.imul(key,67) + char.charCodeAt(0)) >>> 0;
  return { bind, grip, id, skin, coat, uniform, top:top<0 ? coat : top, pants:cloth('bottom',trouser), feet:cloth('feet',-1), child,
    short: /backpacker|athlete|child|tourist/.test(id), formal,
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
  const high = child ? 1438 : formal ? 1455 : quilt ? 1464 : short ? 1442 : 1451;
  // Roll over the shoulders into the sleeve cap. Bring in the waist, then
  // let out a little at the fastening and turn the hem back into the lining.
  const pattern: Course[] = [
    [high-25,57,58,1,3,.37],[high,69,70,0,3,.81],[high+1,75,74,0,3,1.16],
    [high-6,80,81,0,3,.97],[high-21,84,83,1,3,.82],
    [1425,111,83,1,3,.81],[1405,151,95,5,3,.96],[1383,184,104,7,3,.99],
    [1333,198,119,10,3,.97],[1289,195,125,13,3,.99],[1245,184,125,13,3,.96],
    [1192,175,117,11,2,.94],[1131,163,107,9,2,.91],[1093,162,108,10,1,.97],
    [1052,168,116,9,1,1.02],[1037,174,116,8,1,.85],[1022,182,123,8,0,.98],
    [990,181,119,6,0,.91],[low+23,186,120,3,0,.86],[low+14,184,117,2,0,.68],
    [low+12,187,119,2,0,.94],[low+2,187,119,2,0,.87],[low,182,117,2,0,.63],[low+18,139,93,3,0,.42],
  ];
  // The roll of a blazer lies below the rear collar and widens towards
  // the shoulders. The two sides mirror one another at the centre front.
  const collarDrop = formal ? 42 : quilt ? 17 : short ? 47 : 28;
  const n = 64;
  let previous = -1;
  const front: number[] = [];
  for (let k=0;k<pattern.length;k++) {
    const [y,x,z,centre,joint,value] = pattern[k], start=s.slots.length;
    front.push(start);
    const body = k>=5 && k<=18;
    // Keep the shirt, turned edge, lapel and sleeve on the same fitted
    // courses. Straight strips laid across an ellipse cut through the
    // chest and detach from a rolled collar during a deep bend.
    const lapel = formal ? clamp((y-1057)/316) : 0;
    const band = formal ? .023 + .54*lapel : short ? .084 : .028;
    const edge = band + (formal ? .066 + .315*Math.sqrt(lapel) : .061);
    for (let i=0;i<n;i++) {
      const j=Math.min(i,n-i);
      // The centre panel has its own six columns each side. Distribute
      // the rest across the jacket to keep the side and back round.
      const t = j<=3 ? j*band/3 : j===4 ? band+.013 : j===5 ? band+.034 :
        j===6 ? edge-.012 : j===7 ? edge : edge+(Math.PI-edge)*(j-7)/(n/2-7);
      const a=i<=n/2 ? t : -t, across=Math.sin(a), frontward=Math.cos(a);
      const fold = .009*Math.cos(13*a+2.7*k/9+detail) + .009*Math.cos(7*a+k*.4);
      const puff = quilt && body ? Math.sin(k*2.1)*.029 : 0;
      const bag = k<5 ? 1 : shell;
      const side = Math.sign(across)*Math.abs(across)**.94;
      const wave = k<5 ? 0 : Math.sin(4*a+detail)*2.4 + k/24*Math.sin(3*a)*4.8;
      const dip = (k<5 ? collarDrop : k<8 ? collarDrop*(8-k)/3 : 0) * (1+frontward)*.5;
      const arm = .4*spot((Math.abs(across)-1)/.19,(y-1240)/136);
      const depth = 1+fold+puff;
      // Leave space for the nape and the ends of a longer cut. Sweep
      // the high front of the collar down at the side of the neck.
      const relief = (quilt ? 16 : 25)*clamp((8-k)/4)*clamp((.88-frontward)/.87);
      const cap = 20*spot((k-6.64)/1.52,frontward/.7);
      const h = v(y+wave-dip-relief+cap);
      let rib = (.971+fold*3.1+puff*.4)*(1-arm);
      let slot = coat, dye:Tint|undefined, raise=0;
      if (j<=7 && k>0 && k<22) {
        if (formal) {
          if (j<=3 && lapel>0) {
            slot=top;
            if (top===coat) {slot=-1;dye=[.84,.80,.73];}
            rib*=j===0?.84:j===3?.64:1;
            raise=-.001;
          } else if (j>=4) {
            raise=[0,.0035,.0084,.004,.001][j-3] * (.37+.63*lapel);
            rib*=[1,.66,1.14,.94,.71][j-3];
          }
        } else if (!short) {
          raise=[.0033,.0041,.0046,.002,.001,.0038,.0025,0][j];
          if (j<2) { slot=-1; dye=seam; }
          rib*=[.64,.78,1.12,.53,.71,1.07,.91,.97][j];
        }
      }
      s.vertex(.001*width*side*x*bag*depth + raise*across,h,
        .001*width*(frontward*z*bag*depth+centre)+raise*frontward,joint,slot,value*rib,dye);
    }
    if (previous>=0) s.stitch(previous,start,n);
    previous=start;
  }
  // Shallow round buttons with a raised rim, or the slider at the
  // meeting of the two zipper tapes. Follow the actual shell depth.
  if (!short && !child) {
    for (const k of formal ? [7,9,11,14,16] : [6]) {
      const at=3*front[k], shirt=formal&&k<14, r=shirt?.004:formal?.006:.005;
      const x=s.xyz[at], y=s.xyz[at+1], z=s.xyz[at+2];
      const hue:Tint = shirt ? [.67,.65,.58] : formal ? [.086,.068,.047] : silver;
      const joint=pattern[k][4];
      let last=-1;
      for (const [radius,lift,tone] of [[1.04,-.001,.33],[1,.0023,.84],[.76,.0034,1.42],[.53,.0033,.70]]) {
        const ring = s.slots.length;
        for (let m=0;m<12;m++) {
          const a=m*TAU/12;
          s.vertex(x+radius*r*Math.cos(a), y+radius*r*Math.sin(a), z+lift, joint,-1,tone,hue);
        }
        if (last>=0) s.stitch(last,ring,12,true);
        last=ring;
      }
      s.cap(s.vertex(x,y,z+.0034,joint,-1,.8,hue),last,12);
      if (!formal) {
        const tab = s.slots.length;
        for (let m=0;m<14;m++) {
          const a=m*TAU/14;
          s.vertex(x+.004*Math.cos(a)+.002,y+.011*Math.sin(a)-.009,
            z+.0056-.002*Math.sin(a),joint,-1,.81+.2*Math.cos(a),silver);
        }
        s.cap(s.vertex(x+.002,y-.009,z+.0063,joint,-1,1.18,silver),tab,14);
      }
    }
  }
  return { front, n };
}

export function dress(s: Surface, cut: Cut) {
  const jacket = body(s,cut);
  trousers(s,cut);
  for (const side of [-1,1]) sleeve(s,cut,side);
  return jacket;
}
