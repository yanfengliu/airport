import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3, type BufferGeometry } from 'three';
import { airframe } from '../../src/shared/airframe.ts';
import { cabinOf } from '../../src/shared/cabin.ts';
import type { AircraftType } from '../../src/sim/fleet.ts';

interface Panel {
  lo: number;
  hi: number;
  bottom: number;
  top: number;
  outward: number;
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
  const shell = new Mesh(geometry,new MeshBasicMaterial({side:DoubleSide}));
  const ray = new Raycaster(), a = new Vector3(), b = new Vector3(), c = new Vector3();
  const visible = (x: number, y: number, sign: number) => {
    ray.ray.origin.set(x,y,sign*(f.ry+.25));
    ray.ray.direction.set(0,0,-sign);
    const face = ray.intersectObject(shell,false)[0]?.faceIndex;
    return face!=null && glass(face*3);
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
        bottom:Math.min(a.y,b.y,c.y),top:Math.max(a.y,b.y,c.y),outward});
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
        }
      }
      const panes = apertures.filter(p=>p.hi-p.lo>.13 && p.hi-p.lo<.49 && p.top-p.bottom>.24 && p.top-p.bottom<.62 &&
        visible((p.lo+p.hi)/2,(p.bottom+p.top)/2,side));
      const deck = cabin.decks[level];
      const seats = [...new Set(deck.seats.map(seat=>seat.x))];
      const offsets = seats.map(x=>Math.min(...panes.map(p=>Math.abs(x-(p.lo+p.hi)/2))));
      return { panes: panes.length, rows: seats.length, near:offsets.filter(d=>d<=.64).length };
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
  shell.material.dispose();
  const belts=sides.flatMap(s=>s.rows);
  return { cockpit:Math.min(...sides.map(s=>s.cockpit)), panels:belts.map(r=>r.panes),
    reach:Math.min(...belts.map(r=>r.near/r.rows)), density:Math.min(...belts.map(r=>r.panes/r.rows)) };
}
