// A profile is made once per wardrobe, in millimetres around the eye line.
// The outfit's pigmentation is independent of its facial proportions.
import base from './traveller-anatomy.json' with { type: 'json' };
import profiles from './traveller-profiles.json' with { type: 'json' };
import { clamp, spot } from './tailor.ts';

const table = new Map<string,Int8Array>();
function offsets(key:string): Int8Array {
  let shape = table.get(key);
  if (!shape) {
    const data: Record<string,string> = profiles.shapes;
    shape = Int8Array.from(atob(data[key]),c=>c.charCodeAt(0));
    if (shape.length !== base.head.points.length) throw Error('Missing portrait points in '+key);
    table.set(key,shape);
  }
  return shape;
}

export function character(id:string, child:boolean) {
  let state = 173;
  for (const c of id) state = Math.imul(439,state) + c.charCodeAt(0);
  const draw = () => {
    state = (Math.imul(1664525,state)+1013904223)>>>0;
    return state / 4294967296;
  };
  const beard = /salaryman|business-flyer|visitor-with|photographer|athlete/.test(id);
  const age = child ? 0 : id.startsWith('senior') ? 1 : .56*draw()**2;
  const fullness = child ? .51 : .035+.88*draw()**2;
  const type = beard ? 1 : draw() < .52 ? 0 : 1;
  const main = Math.floor(3*draw()), second = (main+1+Math.floor(2*draw()))%3;
  const parts: [string,number][] = [
    ['form'+(3*type+main),.86*(1-age)*(child ? .12 : 1)],
    ['form'+(3*type+second),.17*(1-age)*(child ? .1 : 1)],
    ['old'+type,.94*age], ['age-incr',age*.79], ['fat-incr',fullness],
    [['diamond','oval','square','round'][Math.floor(4*draw())],.14+.6*draw()],
    ['smile',.045+.255*draw()],['lip',draw()*.055],['brows',.04+.36*draw()],
    ['part',draw()*.037],
  ];
  if (child) parts.push(['child'+type,.65]);
  const hairline = draw(), expression = draw(), dimple = draw(), iris = draw();
  const male = type===1 && !child;
  return { beard,age,male,fullness,hairline,expression,dimple,iris,parts };
}

export type Character = ReturnType<typeof character>;
const smooth = (v:number) => clamp(v)**2 * (3-2*clamp(v));

/** Round the original cut at the neck. Shoulder tissue flares near
 * the base of the scan. The live collar sits several centimetres farther
 * down, so the flaring must happen there, not just behind the ear. */
function nape(x:number,y:number,z:number, build:Character) {
  const a = smooth((-y-76)/50) * smooth((78-z)/31);
  const w = 46 + 7*build.fullness + (build.male ? 4 : 0);
  const u=x/w, v=(z+21)/52;
  const norm = Math.max(.42,Math.hypot(u,v));
  const front = Math.max(0,v/norm);
  return [x + a*(x/norm-x), y + a*(-136-y)*smooth((-y-111)/17),
    z + a*(v*53/norm + 1 + front*3 - z)];
}

export function sculpt(build: Character) {
  const points = base.head.points;
  const shape = Float32Array.from(points,x=>x*.01);
  const weights = new Float32Array(points.length);
  for (let k=0; k<points.length; k+=3) {
    const x = shape[k], y = shape[k+1], z = shape[k+2], ear = Math.abs(x);
    if (y < -76 && z < 78) shape.set(nape(x,y,z,build),k);
    // Keep a spherical lid surface relative to the fixed eyeball. The
    // shape can still change socket depth, brow arch and outer canthus.
    const eye = smooth((z-60)/22) * spot((ear-30.78)/19.5,y/12);
    const weight = (.98 - .918*eye) * smooth((75-ear)/18);
    weights[k] = weights[k+1] = weights[k+2] = .25*weight;
  }
  for (const [key, amount] of build.parts) {
    if (!amount) continue;
    const shapeKey = offsets(key);
    for (let k=0;k<points.length;k++) shape[k]+=shapeKey[k]*weights[k]*amount;
  }
  // Vary soft tissue independently of the underlying skull. Work in
  // the original coordinates so both halves meet at the lip seam.
  for (let k=0; k<points.length; k+=3) {
    const x=points[k]*.01, y=points[k+1]*.01, z=points[k+2]*.01;
    if (z<49 || y>10) continue;
    const width=Math.abs(x), front=smooth((z-49)/32);
    const cheek = spot((width-43)/20,(y+42)/25);
    shape[k+2] += front*((build.dimple-.45)*11*spot(x/28,(y+97)/14) +
      (build.expression-.5)*9*cheek + (build.iris-.48)*5*spot(x/14,(y+21)/20));
    shape[k] += Math.sign(x)*smooth(width/28) * front * (build.hairline-.5)*7*cheek;
  }
  const close = offsets('close'), smile = offsets('smile'), brows = offsets('brows');
  return { shape,close,smile,brows };
}

// Cast a ray through the final triangles. A nearest-vertex estimate places
// the tail of one brow in mid-air on a sloping forehead.
export function browSurface(points: Float32Array) {
  const tris: number[] = [];
  const faces = base.head.faces;
  for (let k=0; k<faces.length; k+=3) {
    const i=3*faces[k], j=3*faces[k+1], h=3*faces[k+2];
    if (Math.max(points[i+1],points[j+1],points[h+1])<2 || Math.min(points[i+1],points[j+1],points[h+1])>32
      || Math.max(points[i+2],points[j+2],points[h+2])<42) continue;
    tris.push(i,j,h);
  }
  return (x:number,y:number) => {
    let best=-Infinity;
    for (let k=0; k<tris.length; k+=3) {
      const i=tris[k], j=tris[k+1], h=tris[k+2];
      const x0=points[i], y0=points[i+1], u=points[j]-x0, v=points[j+1]-y0, a=points[h]-x0, b=points[h+1]-y0;
      const det=u*b-a*v;
      if (Math.abs(det)<1e-6) continue;
      const q=((x-x0)*b-(y-y0)*a)/det, r=(u*(y-y0)-v*(x-x0))/det;
      if (q>=-1e-6 && r>=-1e-6 && q+r<=1.000001)
        best = Math.max(best, points[i+2]*(1-q-r)+points[j+2]*q+points[h+2]*r);
    }
    if (!Number.isFinite(best)) throw Error('Unattached brow at '+x+','+y);
    return best;
  };
}
