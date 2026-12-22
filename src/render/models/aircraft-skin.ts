// Aircraft finish and the two window belts on the registered double deck.
// Body axes: nose +X, up +Y, starboard +Z. Keep the fitted hull, the flight
// deck and the cutaway referenced to the same stations and floor levels.
import * as THREE from 'three';
import { airframe } from '../../shared/airframe.ts';
import { cabinOf } from '../../shared/cabin.ts';
import type { AircraftType } from '../../sim/fleet.ts';
import { paintedMaterial } from './library.ts';
import { fitNose, noseJoint } from './aircraft-forebody.ts';
import { fitPanes } from './aircraft-panes.ts';

const GLASS = 119;
const PAINT = 0xf1f3f5, SEAL = 0x24303b, METAL = 0x87949e;

/** Use the stage's actual prefiltered sky at two different roughnesses.
 * Keep the registered livery mask common with the rest of the apron. */
export function aircraftFinish(slots: readonly number[]) {
  const paint = paintedMaterial(slots);
  const finish = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .37, metalness: .05,
  });
  finish.onBeforeCompile = (shader, renderer) => {
    paint.onBeforeCompile(shader,renderer);
    shader.vertexShader = 'varying float glazing;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n glazing = step(' + (GLASS-.25) + ', slot) * step(slot, ' + (GLASS+.25) + ');',
    );
    shader.fragmentShader = 'varying float glazing;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor,.12,glazing);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = mix(metalnessFactor,.16,glazing);');
  };
  finish.customProgramCacheKey = () => 'aircraft-enamel';
  return finish;
}

// The source meshes split vertices where two paint slots meet. Rejoin
// lighting across those joins without rounding a trailing edge or a jamb.
function finishNormals(g: THREE.BufferGeometry) {
  g.computeVertexNormals();
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  const groups = new Map<string,number[]>();
  for (let i=0;i<p.count;i++) {
    const key = [p.getX(i),p.getY(i),p.getZ(i)].map(x=>Math.round(x*10000)).join('/');
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key,[i]);
  }
  const original = n.clone(), normal = new THREE.Vector3(), sum = new THREE.Vector3(), q = new THREE.Vector3();
  for (const indices of groups.values()) if (indices.length>1) for (const i of indices) {
    normal.fromBufferAttribute(original,i);
    sum.set(0,0,0);
    for (const j of indices) {
      q.fromBufferAttribute(original,j);
      if (q.dot(normal)>.69) sum.add(q);
    }
    sum.normalize();
    n.setXYZ(i,sum.x,sum.y,sum.z);
  }
}

const contour = Array.from({ length: 16 }, (_,i) => {
  const a = i*Math.PI/8, u = Math.cos(a), v = Math.sin(a);
  const scale = 1/Math.max(Math.abs(u),Math.abs(v));
  return { u,v, x: u*scale, y: v*scale };
});

export function glazeAircraft(g: THREE.BufferGeometry, type: AircraftType) {
  const p = g.getAttribute('position'), s = g.getAttribute('slot');
  if (type.body !== 'super') {
    fitPanes(g,type,GLASS);
    finishNormals(g);
    return;
  }
  const f = airframe(type), c = cabinOf(type);
  const barrel = f.stations.filter(([,,r]) => Math.abs(r-f.ry)<.0001);
  const aft = barrel[0][0], fore = barrel[barrel.length-1][0];
  const at = (i: number) => f.zc + f.rz*Math.sin(i*Math.PI/8);
  const radius = (i: number) => f.ry*Math.cos(i*Math.PI/8);
  // Preserve the sixteen-sided hull at every seam with the original loft.
  const sideAt = (y: number) => {
    const i = Math.min(2,Math.max(-1,Math.floor(Math.asin((y-f.zc)/f.rz)*8/Math.PI)));
    return radius(i) + (radius(i+1)-radius(i))*(y-at(i))/(at(i+1)-at(i));
  };
  const positions = Array.from(p.array), slots = Array.from(s.array);
  const colours = Array.from(g.getAttribute('color').array), indices: number[] = [];
  // The two sides of the original model change paints at different
  // angles. Carry the pearl finish across the lower cargo shell.
  const bodyPaint = new THREE.Color(PAINT);
  for (let i=0;i<s.count;i++) if (slots[i]===1) bodyPaint.toArray(colours,3*i);
  const joint=noseJoint(f)[0], surround=new Set<number>();
  const orig = g.index!;
  for (let i=0;i<orig.count;i+=3) {
    const a = orig.getX(i), b = orig.getX(i+1), d = orig.getX(i+2);
    if (s.getX(a) === 0 && [a,b,d].every(v => p.getX(v) >= aft-.001 && p.getX(v) <= fore+.001 &&
      p.getY(v) >= at(-1)-.001 && p.getY(v) <= at(3)+.001)) continue;
    if (s.getX(a) === 0 && [a,b,d].every(v => p.getX(v)>=fore-.002 && p.getX(v)<=joint+.002 &&
      p.getY(v)>at(-1)-.05 && p.getY(v)<at(1)+.05)) {
      for (const v of [a,b,d]) surround.add(v);
      continue;
    }
    indices.push(a,b,d);
  }
  const shade = new THREE.Color();
  function vertex(x: number, y: number, z: number, colour: number, glass = false) {
    shade.setHex(colour);
    // A handle or moulding is no reason to consume extra stand clearance.
    // Follow the very same straight edges as the original loft in plan.
    const k = f.stations.findIndex(v => v[0]>=x);
    if (k>0) {
      const [a,,left] = f.stations[k-1], [b,,right] = f.stations[k];
      const limit = left+(right-left)*(x-a)/(b-a);
      z=Math.max(-limit,Math.min(limit,z));
    }
    if (glass) {
      const h = x>c.fore ? y-f.zc-.85 : y-c.decks[Number(y>at(1))].floor-.98;
      shade.multiplyScalar(1+Math.max(-.4,Math.min(.65,h*1.9)));
    }
    colours.push(shade.r,shade.g,shade.b);
    positions.push(x,y,z);
    return slots.push(glass ? GLASS : 0)-1;
  }

  // Project the forward door onto the tapered sections. A plane tangent
  // to the full barrel sinks into the nose here.
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const shell = new THREE.Mesh(g,material);
  const ray = new THREE.Raycaster();
  const probe = (x: number, y: number, z: number) => {
    ray.ray.origin.set(x,y,z);
    ray.ray.direction.set(0,0,-Math.sign(z));
    return ray.intersectObject(shell,false)[0].point.z;
  };
  for (const sign of [-1,1]) {
    const tri = (a: number, b: number, d: number) => sign>0 ? indices.push(a,b,d) : indices.push(a,d,b);
    function stripe(a: number[], b: number[], seam?: number) {
      for (let j=0;j<a.length;j++) {
        const k = (j+1)%a.length;
        if (seam===undefined) {
          tri(a[j],a[k],b[k]); tri(a[j],b[k],b[j]);
          continue;
        }
        // Cut the panel along the knuckle of the source barrel. A long
        // diagonal from roof to window otherwise cuts a repeating dent
        // into the cheek, even if the four corners touch the skin.
        const panel = [a[j],a[k],b[k],b[j]];
        const lower:number[]=[], upper:number[]=[];
        for (const [index,start] of panel.entries()) {
          const end=panel[(index+1)%4];
          const h=positions[3*start+1]-seam, t=positions[3*end+1]-seam;
          if(h<=0) lower.push(start);
          if(h>=0) upper.push(start);
          if(h*t<0) {
            const at=(axis:number)=>THREE.MathUtils.lerp(positions[start*3+axis],positions[end*3+axis],h/(h-t));
            // Edge 2 is also the first edge of the gasket. Subdivide
            // that exact chord or grazing light could show a pinhole.
            const corner=vertex(at(0),seam,index===2 ? at(2) : sign*sideAt(seam),PAINT);
            lower.push(corner);upper.push(corner);
          }
        }
        cap(lower); cap(upper);
      }
    }
    const cap = (ring: number[]) => {
      for (let i=2;i<ring.length;i++) tri(ring[0],ring[i-1],ring[i]);
    };
    for (const [level,deck] of c.decks.entries()) {
      const floor = deck.floor, middle = level*2;
      const lower = at(middle-1), upper = at(middle+1);
      // Same pitch convention as cabinWall. Keep the fairing, the stair
      // wells and the breaks between seating zones free of ordinary glass.
      const start = c.aft+.75, end = c.door-.69;
      const count = Math.round((end-start)/.635), pitch = (end-start)/count;
      const rows = [...new Map(deck.seats.map(seat => [seat.row,seat])).values()];
      const breaks = rows.slice(1).flatMap((seat,i) => {
        const before = rows[i], gap = before.x-seat.x-.5*(before.pitch+seat.pitch);
        return gap>.6 ? [(before.x+seat.x)/2] : [];
      });
      const exits = [aft+.76, ...breaks, rows[0].x+1.78];
      const panels = exits.map(x => ({ x, door:true }));
      for (let i=0;i<count;i++) {
        const x = start+(i+.5)*pitch;
        if (x>aft+.24 && x<fore-.24 && exits.every(a=>Math.abs(x-a)>.83)) panels.push({x,door:false});
      }
      panels.sort((a,b)=>a.x-b.x);
      let left = aft;
      for (const [i,{x,door}] of panels.entries()) {
        const next = panels[i+1];
        const right = !next ? fore : door ? x+.61 : next.door ? next.x-.61 : (x+next.x)*.5;
        const outside = contour.map(({x:u,y:v}) => {
          const y = at(middle)+v*(v<0 ? at(middle)-lower : upper-at(middle));
          return vertex((left+right)*.5+(right-left)*.5*u,y,sign*sideAt(y),PAINT);
        });
        const ring = (w: number,h: number,centre: number,lip: number,paint: number,exponent=2.6,glass=false) =>
          contour.map(({u,v}) => {
            const r = (Math.abs(u)**exponent+Math.abs(v)**exponent)**(-1/exponent);
            const y = floor+centre+h*r*v;
            return vertex(x+w*r*u,y,sign*(sideAt(y)+lip),paint,glass);
          });
        const outer = door ? ring(.566,1.01,1,0,PAINT,8) : ring(.194,.29,.98,0,PAINT);
        stripe(outside,outer,at(middle));
        let edge = outer;
        if (door) {
          const jamb = ring(.557,1.00,1,-.012,METAL,8);
          const gasket = ring(.53,.975,1,-.019,SEAL,8);
          const inside = ring(.51,.955,1,-.004,PAINT,8);
          stripe(edge,jamb); stripe(jamb,gasket); stripe(gasket,inside);
          edge = inside;
          patch(x-.17,x+.17,floor+.887,floor+.977,METAL,.021);
          patch(x-.12,x+.12,floor+.912,floor+.947,0x853128,.032);
        }
        const w = door ? .09 : .155, h = door ? .116 : .245, centre = door ? 1.38 : .98;
        const rim = ring(w+.024,h+.024,centre,.008,PAINT);
        const trim = ring(w+.012,h+.012,centre,.006,METAL);
        const seal = ring(w,h,centre,-.021,SEAL);
        const pane = ring(w,h,centre,-.021,door ? 0x263848 : 0x314a65,2.6,true);
        stripe(edge,rim); stripe(rim,trim); stripe(trim,seal); cap(pane);
        left=right;
      }
    }
    function patch(x0: number, x1: number, y0: number, y1: number, paint: number, lift: number) {
      const cols = 3, rows = 6;
      let prev: number[] = [];
      for (let i=0;i<=rows;i++) {
        const y = y0+(y1-y0)*i/rows;
        const strip: number[] = [];
        for (let j=0;j<=cols;j++) {
          const u = j/cols;
          const x = x0+(x1-x0)*u;
          strip.push(vertex(x,y,probe(x,y,sign*(f.ry+.32))+sign*lift,paint));
          if (i && j) {
            tri(prev[j-1],prev[j],strip[j]); tri(prev[j-1],strip[j],strip[j-1]);
          }
        }
        prev=strip;
      }
    }
    const x = c.door, floor = c.decks[0].floor;
    // Door 1 is inset in the original taper. Reuse its eight boundary
    // vertices. At the sill the contour follows the measured bridge lip.
    const boundary=[...surround].filter(i=>sign*p.getZ(i)>0)
      .sort((a,b)=>p.getX(a)-p.getX(b)||p.getY(a)-p.getY(b));
    if (boundary.length!==9) throw Error('Missing A380 forward door stations');
    const panel=(w:number,h:number,offset:number,lift:number,paint:number,glass=false)=>
      contour.map(({u,v})=>{
        const n=w<.15 ? 2.5 : 7;
        const r=(Math.abs(u)**n+Math.abs(v)**n)**(-1/n);
        const xx=x+w*u*r, y=floor+offset+h*v*r;
        return vertex(xx,y,probe(xx,y,sign*(f.ry+.32))+sign*lift,paint,glass);
      });
    const corners=[7,8,5,2,1,0,3,6].map(k=>boundary[k]);
    let trim=panel(.589,1.022,1.022,0,PAINT);
    for (let j=0;j<8;j++) {
      const a=corners[j],b=corners[(j+1)%8],mid=trim[2*j+1];
      tri(a,b,mid);tri(a,mid,trim[2*j]);tri(b,trim[(2*j+2)%16],mid);
    }
    for (const ring of [panel(.576,1.010,1.022,-.01,METAL),panel(.553,.993,1.022,-.013,SEAL),
      panel(.538,.982,1.022,-.003,PAINT),panel(.113,.154,1.39,.003,PAINT),
      panel(.103,.142,1.39,.004,METAL),panel(.089,.126,1.39,-.013,SEAL)]) {
      stripe(trim,ring); trim=ring;
    }
    cap(panel(.089,.126,1.39,-.013,0x223446,true));
    patch(x-.18,x+.18,floor+.885,floor+.977,METAL,.022);
    patch(x-.12,x+.12,floor+.913,floor+.949,0x853128,.032);
  }
  material.dispose();
  fitNose(f,{positions,indices,colours,slots},GLASS);
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));
  g.setAttribute('slot',new THREE.Uint8BufferAttribute(slots,1));
  g.deleteAttribute('bone'); // Rigged hardware is no longer part of the static shell.
  g.setIndex(indices);
  g.computeBoundingSphere();
  finishNormals(g);
  // A ray from either deck meets the same curved pressure shell. Smooth
  // the short and long panels together across the original barrel facets.
  const n = g.getAttribute('normal'), v = new THREE.Vector3();
  for (let i=0; i<slots.length; i++) {
    const x = positions[3*i], y = positions[3*i+1], z = positions[3*i+2];
    if (slots[i]!==0 && slots[i]!==GLASS || x<aft-.001 || x>fore+.001 || y<at(-1)-.001 || y>at(3)+.001) continue;
    v.set(0,(y-f.zc)/f.rz**2,z/f.ry**2).normalize();
    n.setXYZ(i,v.x,v.y,v.z);
  }
}
