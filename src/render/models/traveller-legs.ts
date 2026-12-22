import { TAU, Surface, type Tint } from './tailor.ts';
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

/** A continuous leg, with enough fabric across the knee to pull it
 * around the front of the seat without opening a seam at the hinge. */
function leg(s: Surface, cut: Cut, sign: number) {
  const thigh = sign>0?14:18;
  const { bind, pants, skin, width, weight, short, child } = cut;
  const r=width * weight, hip=bind[thigh], knee=bind[thigh+1], ankle=bind[thigh+2];
  const height=(h: number) => h>470 ? knee.y+(hip.y-knee.y)*(h-470)/430 :
    ankle.y+(knee.y-ankle.y)*(h-90)/380;
  const size = (bind[thigh+3].z-bind[thigh+2].z)/.10;
  const z = (mm: number) => mm*.001*size;
  const cuts = [
    [953,75,75,-13,.61],[902,96,103,-15,.82],[842,97,107,-14,.93],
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
  const n=20;
  let previous = -1;
  const top=s.vertex(hip.x,height(962),-.012,thigh,pants,.7,pants<0?jeans:undefined);
  for (const [k,[h,rx,rz,cz,l]] of cuts.entries()){
    const first = s.slots.length;
    const joint = h>=470 ? thigh : thigh+1;
    const calf = short && h<565 && h>151;
    const sock = h<102 || short && h<=151;
    for (let i=0;i<n;i++) {
      const a=i*TAU/n, side=Math.sin(a), front=Math.cos(a);
      const bunch=(k>17&&k<24 || k>=9&&k<=13) && !short;
      const wave = bunch ? Math.sin(2*a+.84*k)*.028 : .011*Math.cos(7*a+k*.52);
      const taper = short && h<=565 ? .77 : 1;
      const seam = !sock&&!calf && side*sign>.985 ? .65 : 1;
      const shade = .86+.14*sign*side+.064*front;
      s.vertex(knee.x+.001*rx*side*(1+wave)*r*taper, height(h) + (bunch?.006*Math.sin(a*3+k):0)*size,
        z(cz+rz*front*(1+wave)*weight*taper),joint,sock?-1:calf?skin:pants,l*shade*seam*(1+wave*2),
        sock ? (child ? cotton : webbing) : calf || pants>=0 ? undefined : jeans);
    }
    if (previous>=0) s.stitch(previous,first,n);
    else s.cap(top,first,n);
    previous=first;
  }
  shoes(s,cut,sign);
}

export function trousers(s: Surface, cut: Cut) {
  const { bind, pants, weight, width } = cut;
  // Round the seat below the waistband so the legs meet the jacket even
  // during a high step. The crotch stops above the seat pan.
  let prior=-1;
  for (const [h,rx,rz,l] of [[986,141,85,.78],[959,155,96,.92],[918,173,106,.88],
      [875,162,101,.75],[846,108,83,.64],[839,58,54,.56]]) {
    const first = s.slots.length;
    for (let i=0;i<24;i++) {
      const a=TAU*i/24;
      s.vertex(rx*.001*width*weight*Math.sin(a),bind[0].y+(h-950)*.001*cut.height,
        (rz*Math.cos(a)-3)*.001*width,0,pants,l,pants<0?jeans:undefined);
    }
    if (prior>=0) s.stitch(prior,first,24);
    prior=first;
  }
  s.cap(s.vertex(0,bind[0].y-.105*cut.height,0,0,pants,.5,pants<0?jeans:undefined),prior,24,true);
  leg(s,cut,1);leg(s,cut,-1);
}
