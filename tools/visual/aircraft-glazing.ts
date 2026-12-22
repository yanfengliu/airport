import { Vector3, type BufferGeometry } from 'three';
import { airframe } from '../../src/shared/airframe.ts';
import { cabinOf } from '../../src/shared/cabin.ts';
import type { AircraftType } from '../../src/sim/fleet.ts';

interface Panel {
  lo: number;
  hi: number;
  bottom: number;
  top: number;
  outward: number;
  area: number;
}

/** Inspect geometry and paint independently of model or livery slot numbers.
 * The current fleet uses a dark blue-grey glaze. A long decal, a buried
 * pane, or an unlit hole without any glass fails these tests. */
export function measureGlazing(geometry: BufferGeometry, type: AircraftType) {
  const f = airframe(type), cabin = cabinOf(type);
  const p = geometry.getAttribute('position'), colour = geometry.getAttribute('color');
  const tris = geometry.index!;
  const dark = (i: number) => colour.getX(i)<.09 && colour.getZ(i)<.25 && colour.getZ(i)>1.25*colour.getX(i);
  const glass = (i: number) => dark(tris.getX(i)) && dark(tris.getX(i+1)) && dark(tris.getX(i+2));
  // Every sight line is normal to the side elevation. Bin triangles
  // along X and intersect the projected facets only in the queried strip.
  const strips: number[][]=Array.from({length:Math.ceil(type.length*2)+22},()=>[]);
  const strip=(x:number)=>Math.floor(x*2)+Math.ceil(type.length)+10;
  for (let i=0;i<tris.count;i+=3) {
    const u=strip(p.getX(tris.getX(i))), v=strip(p.getX(tris.getX(i+1))), w=strip(p.getX(tris.getX(i+2)));
    for(let k=Math.min(u,v,w);k<=Math.max(u,v,w);k++) strips[k]?.push(i);
  }
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const first = (x:number,y:number,sign:number)=>{
    let depth=-Infinity,hit=-1;
    for (const i of strips[strip(x)]??[]) {
      a.fromBufferAttribute(p,tris.getX(i));
      b.fromBufferAttribute(p,tris.getX(i+1)).sub(a);
      c.fromBufferAttribute(p,tris.getX(i+2)).sub(a);
      const det=b.x*c.y-c.x*b.y;
      if (Math.abs(det)<1e-10) continue;
      const u=((x-a.x)*c.y-(y-a.y)*c.x)/det, v=(b.x*(y-a.y)-b.y*(x-a.x))/det;
      if (u<0 || v<0 || u+v>1) continue;
      const z=sign*(a.z+u*b.z+v*c.z);
      if (z<=f.ry+.25 && z>depth) { depth=z;hit=i; }
    }
    return {hit,depth};
  };
  const visible = (x:number,y:number,side:number)=>{
    const {hit,depth}=first(x,y,side);
    return hit>=0 && depth>0 && glass(hit);
  };
  const sides = [];
  for (const side of [-1,1]) {
    const flight: Vector3[] = [];
    const belts: Panel[][] = cabin.decks.map(()=>[]);
    for (let i=0;i<tris.count;i+=3) {
      if (!glass(i)) continue;
      a.fromBufferAttribute(p,tris.getX(i));
      b.fromBufferAttribute(p,tris.getX(i+1));
      c.fromBufferAttribute(p,tris.getX(i+2));
      const x = (a.x+b.x+c.x)/3, y = (a.y+b.y+c.y)/3, outward = side*(a.z+b.z+c.z)/3;
      if (outward<=0 || outward>f.ry+.15) continue;
      if (x>.39*type.length && y>f.zc-.5 && y<f.zc+1.8) {
        flight.push(new Vector3(x,y,outward));
        continue;
      }
      if (x<cabin.aft || x>cabin.door-.38 || outward<f.ry*.59) continue;
      const deck = cabin.decks.findIndex(d=> Math.abs(y-d.floor-.98)<.4);
      if (deck<0) continue;
      belts[deck].push({lo:Math.min(a.x,b.x,c.x),hi:Math.max(a.x,b.x,c.x),
        bottom:Math.min(a.y,b.y,c.y),top:Math.max(a.y,b.y,c.y),outward,
        area:Math.abs((b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y))*.5});
    }
    // Projected areas of triangles overlap on a pane. Merge those ranges
    // before counting so a finely tessellated stripe is still just a stripe.
    const rows = belts.map((pieces,level) => {
      const apertures: Panel[] = [];
      for (const q of pieces.sort((a,b)=>a.lo-b.lo)) {
        const last = apertures.at(-1);
        if (!last || q.lo>last.hi+.005) apertures.push(q);
        else {
          last.hi=Math.max(last.hi,q.hi);
          last.bottom=Math.min(last.bottom,q.bottom);
          last.top=Math.max(last.top,q.top);
          last.area+=q.area;
        }
      }
      const panes = apertures.filter(p=>p.hi-p.lo>.13 && p.hi-p.lo<.49 && p.top-p.bottom>.24 && p.top-p.bottom<.62 &&
        visible((p.lo+p.hi)/2,(p.bottom+p.top)/2,side));
      const deck = cabin.decks[level];
      const seats = [...new Set(deck.seats.map(seat=>seat.x))];
      const offsets = seats.map(x=>Math.min(...panes.map(p=>Math.abs(x-(p.lo+p.hi)/2))));
      const pitches=panes.slice(1).map((p,i)=>(p.lo+p.hi-panes[i].lo-panes[i].hi)*.5).sort((a,b)=>a-b);
      const pitch=pitches[Math.floor(pitches.length/2)];
      // A single blank panel leaves a two-frame gap. A full door and
      // its jambs already occupy at least three frame spaces.
      const gaps=pitches.filter(d=>d>1.68*pitch && d<2.32*pitch).length;
      const fill=panes.map(p=>p.area/((p.hi-p.lo)*(p.top-p.bottom)));
      const missing=panes.filter(p=>first((p.lo+p.hi)/2,p.top+.012,side).depth<p.outward-.15).length;
      return { panes:panes.length,rows:seats.length,near:offsets.filter(d=>d<=.64).length,
        gaps, missing, min:Math.min(...fill), max:Math.max(...fill) };
    });
    // Sample each side of the windscreen from outside, not through the
    // nose. Include the rear side light as well as the centre pillar.
    let cockpit = 0;
    for (let i=0; i<flight.length; i+=Math.max(1,Math.floor(flight.length/16))) {
      const q = flight[i];
      if (visible(q.x,q.y,side)) cockpit=Math.max(cockpit,q.z);
    }
    sides.push({ cockpit:cockpit/f.ry, rows });
  }
  const belts=sides.flatMap(s=>s.rows);
  return { cockpit:Math.min(...sides.map(s=>s.cockpit)), panels:belts.map(r=>r.panes),
    gaps:belts.reduce((sum,r)=>sum+r.gaps,0), missing:belts.reduce((sum,r)=>sum+r.missing,0),
    min:Math.min(...belts.map(r=>r.min)), max:Math.max(...belts.map(r=>r.max)),
    reach:Math.min(...belts.map(r=>r.near/r.rows)), density:Math.min(...belts.map(r=>r.panes/r.rows)) };
}
