import { stitchJoint } from './cloth-skin.ts';
import { TAU, Surface, clamp, type Tint } from './tailor.ts';
import type { Cut } from './traveller-wardrobe.ts';

const jeans: Tint = [.026,.047,.085];
const sole: Tint = [.235,.22,.19];
const soleDark: Tint = [.025,.024,.03];
const cotton: Tint = [.47,.46,.41];
const webbing: Tint = [.215,.20,.18];

/** Shoes flex at the toe joint. The heel and ball rest on the floor at
 * neutral pitch, with clearance below the arch and a small toe spring. */
function shoes(s: Surface, cut: Cut, sign: number) {
  const { bind, feet, formal, detail } = cut;
  const heel = sign>0 ? 16 : 20;
  const size = (bind[heel+1].z-bind[heel].z)/.10;
  const cx = bind[heel].x;
  const n = 24;
  let prev=-1;
  const outsole = formal ? soleDark : detail > .43 ? sole : cotton;
  const start=s.vertex(cx,.001*size,.051*size,heel,-1,.44,soleDark);
  // Height, half-width, half-length and longitudinal centre, in mm.
  for (const [k,[y,rx,rz,cz,shade]] of [
    [0,49,124,61,.57],[4,52,129,61,.83],[14,53,130,61,.96],[17,53,130,61,.74],
    [18,51,128,61,.5],[24,51,128,61,.91],[35,51,127,61,1.05],[46,50,122,58,1],
    [55,48,109,48,.95],[66,46,89,30,.96],[81,44,73,15,1],
    [94,44,61,5,.9],[106,45,53,0,1.09],[109,42,51,0,.78],[101,35,44,0,.5],
    [78,33,41,0,.32],
  ].entries()) {
    const first=s.slots.length;
    for (let i=0;i<n;i++) {
      const a=i*TAU/n, f=Math.cos(a), w=Math.sin(a);
      const z=cz+rz*f;
      const spring=Math.max(0,(z-121)/69)**2*11;
      const x=rx*Math.sign(w)*Math.abs(w)**.73*(.987+.092*f)+Math.max(0,z-83)*.037*sign;
      const arch=y<5 ? Math.max(0,1-((z-37)/47)**2)*(formal?9:4) : 0;
      const rise = k>8 ? (formal?0:2) * f - Math.max(0,Math.abs(w)-.74)*19 : spring;
      const h=y+rise+arch;
      const trim = k<=3, bone=z>98?heel+1:heel;
      const stripe = k===10 || k===11 ? (f>.48 ? .87 : .64) : 1;
      s.vertex(cx+size*x*.001,size*h*.001,size*z*.001,bone,trim?-1:feet,
        shade*stripe, trim?outsole:undefined);
    }
    if (prev<0) s.cap(start,first,n,true);
    else s.stitch(prev,first,n,true);
    prev=first;
  }
  // Laces lie diagonally across the instep in two directions.
  for (let k=0;k<4;k++) for (const side of [-1,1]) {
    const start = s.slots.length;
    for (let j=0;j<=4;j++) for (const edge of [-1,1]) {
      const x=(j-2)*13.2;
      const z=57+15*k+side*x*.22 + 1.8*edge;
      const y=129-.474*z - (x/27)**2*8 + side*1.1;
      s.vertex(cx+x*.001*size,y*.001*size,z*.001*size,z>98?heel+1:heel,-1,
        edge===1?.75:1,formal?soleDark:k%2?webbing:cotton);
    }
    for (let i=start;i<start+8;i+=2) s.triangles.push(i,i+1,i+2,i+1,i+3,i+2);
  }
}

// One pair of trousers. The bottom course of the waistband divides
// into two arches. A single run of stitches from the back to the fly
// supplies the inside edge of both arches, in opposite directions.
const around = 20, arch = 14;
function waist(s: Surface, cut: Cut) {
  const { bind, pants, width, weight, height } = cut;
  const colour = pants < 0 ? jeans : undefined;
  const fit = width*weight;
  const hip = bind[0].y;
  let previous = -1;
  // Height from the pelvis, half-width, front and back depth, take-up
  // by the upper leg and shade. The back stays fuller than the front.
  for (const [h,w,front,back,flex,shade] of [
    [43,140,79,85,0,.59],[19,153,90,93,0,.77],[4,158,93,100,.04,.87],
    [-21,169,92,110,.18,.93],[-48,181,90,117,.48,.97],[-87,189,91,120,.81,.94],
  ]) {
    const first = s.slots.length;
    for (let i=0;i<2*arch;i++) {
      const j = Math.min(i,2*arch-i), sign = i<=arch ? 1 : -1;
      const a = j*Math.PI/arch, across = Math.sin(a), ahead = Math.cos(a);
      const seam = Math.min(j,arch-j);
      const curve = Math.min(1,flex*1.23);
      const y = h - 7*curve*across;
      // The centre front turns inward between the two thighs. Keep
      // the outer seam straight through the widest part of the hip.
      const x = w*across + curve*15*Math.sin(2*a)*ahead;
      const z = ahead*(ahead>0 ? front : back)
        - curve*(ahead>0 ? 24 : -19)*Math.exp(-seam*seam*.26)
        - 3;
      const joint = sign>0 ? 14 : 18;
      const moving = flex>.12 && seam>0;
      const tone = 1-.20*Math.exp(-seam*seam*.46)*curve-.14*Number(j===arch/2)-.05*Math.sin(5*a+flex);
      const p=s.vertex(.001*sign*x*fit,hip+.001*y*height,.001*z*height*weight,
        moving?joint:0,pants,shade*tone,colour);
      // Give the centre seam to the pelvis. Its two sides keep one
      // shared edge even while the legs take opposite strides.
      const swing = flex*Math.min(1,seam*.62);
      stitchJoint(s,p,moving?0:joint,moving?1-swing:swing);
    }
    if (previous>=0) s.stitch(previous,first,2*arch);
    previous=first;
  }
  const under = [[-106,-80],[-129,-53],[-141,-25],[-133,8],[-114,40]].map(([h,z],i)=>{
    const p=s.vertex(0,hip+.001*h*height,.001*z*height,14,pants,.53+.05*i,colour);
    stitchJoint(s,p,18,.5);
    return p;
  });
  return (sign:number, i:number) => {
    const j=(around+2+sign*i)%around;
    return j<=arch ? previous+(2*arch+sign*j)%(2*arch) : under[j-arch-1];
  };
}

/** A continuous leg, with enough fabric across the knee to pull it
 * around the front of the seat without opening a seam at the hinge. */
function leg(s: Surface, cut: Cut, sign: number, seam: (sign:number,i:number)=>number) {
  const thigh = sign>0?14:18;
  const { bind, pants, skin, width, weight, short, child } = cut;
  const r=width * weight, hip=bind[thigh], knee=bind[thigh+1], ankle=bind[thigh+2];
  const height=(h: number) => h>470 ? knee.y+(hip.y-knee.y)*(h-470)/430 :
    ankle.y+(knee.y-ankle.y)*(h-90)/380;
  const size = (bind[thigh+3].z-bind[thigh+2].z)/.10;
  const z = (mm: number) => mm*.001*size;
  const cuts = [
    [820,95,106,-10,.95],
    [766,93,103,-7,.97],[713,87,99,-4,.99],[647,84,90,0,1],
    [599,80,83,1,.96],[579,78,82,2,.75],[570,80,83,3,.91],
    [565,short?64:77,short?65:80,2,short?.59:.94],[518,71,74,3,.86],
    [485,70,75,2,.99],[453,68,72,0,.93],[421,66,70,-2,.88],
    [387,66,70,-12,.92],[354,64,68,-13,1],[295,60,63,-10,.96],
    [254,55,58,-6,.96],[198,52,55,-4,.87],[169,53,56,-4,.94],
    [151,short?40:54,short?43:56,-3,short?.72:.84],
    [144,short?39:56,short?41:58,-3,.94],[119,short?38:58,short?41:61,-2,.92],
    [107,short?37:55,short?42:58,-2,.79],[103,short?37:56,short?42:58,-2,.97],
    [101,35,39,-2,.63],[77,30,36,1,.53],
  ];
  const n=around;
  let previous = -1;
  for (const [k,[h,rx,rz,cz,l]] of cuts.entries()){
    const first = s.slots.length;
    const joint = h>=470 ? thigh : thigh+1;
    // Ease the bend over the width of the knee. A hard change of
    // joint made one panel span the entire front of a bent knee.
    const t=clamp(.5+(470-h)/182);
    const flex=t*t*(3-2*t);
    const bend = joint===thigh ? flex : 1-flex;
    const phase=k+2;
    const calf = short && h<565 && h>151;
    const sock = h<102 || short && h<=151;
    for (let i=0;i<n;i++) {
      const a=i*TAU/n, side=Math.sin(a), front=Math.cos(a);
      const bunch=(h<254&&h>103 || h<=565&&h>=421) && !short;
      const wave = bunch ? Math.sin(2*a+.84*phase)*.028 : .011*Math.cos(7*a+phase*.52);
      const taper = short && h<=565 ? .77 : 1;
      const piping = !sock&&!calf && side*sign>.985 ? .73 : 1;
      const shade = .86+.14*sign*side+.064*front;
      const inseam = Math.max(0,-sign*side);
      const draw = k===0 ? 34*inseam**3 : 0;
      const x = knee.x+.001*rx*side*(1+wave)*r*taper;
      const crease = cut.formal && front>.94 ? Math.max(0,1-Math.abs(h-550)/300) : 0;
      const p=s.vertex(sign*Math.max(sign*x,.003*size), height(h-draw) + (bunch?.006*Math.sin(a*3+phase):0)*size,
        z(cz+rz*front*(1+wave)*weight*taper),joint,sock?-1:calf?skin:pants,l*shade*piping*(1+wave*2+crease*(i===0?.12:-.045)),
        sock ? (child ? cotton : webbing) : calf || pants>=0 ? undefined : jeans);
      if (k<2) stitchJoint(s,p,0,k===0 ? .08+.285*inseam*inseam : .11*inseam*inseam);
      if (bend>0) stitchJoint(s,p,joint===thigh ? thigh+1 : thigh,bend);
    }
    if (previous>=0) s.stitch(previous,first,n);
    else {
      // Let out a bias strip at the top of each leg. It takes up the
      // difference between the fixed back seam and the swinging thigh.
      const strip=s.slots.length;
      for (let i=0;i<n;i++) {
        const a=seam(sign,i), b=first+i;
        const at=(j:number)=>(s.xyz[3*a+j]+s.xyz[3*b+j])*.5;
        const side=sign*Math.sin(i*TAU/n);
        const inside=clamp((.1-side)/.85);
        const flex=.84-.49*clamp((-side+.08)/.71)**1.75;
        const p=s.vertex(at(0),at(1),at(2),flex>.5?thigh:0,pants,.84+.16*side-.13*inside,pants<0?jeans:undefined);
        stitchJoint(s,p,flex>.5?0:thigh,flex>.5?1-flex:flex);
      }
      for (let i=0;i<n;i++) {
        const j=(i+1)%n, a=seam(sign,i), b=seam(sign,j);
        s.triangles.push(a,strip+i,b,strip+i,strip+j,b);
      }
      s.stitch(strip,first,n);
    }
    previous=first;
  }
  shoes(s,cut,sign);
}

export function trousers(s: Surface, cut: Cut) {
  const seam=waist(s,cut);
  for(const side of [1,-1]) leg(s,cut,side,seam);
}
