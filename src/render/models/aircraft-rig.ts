// Aircraft-specific rig in metres. Positive X forward, Y up, Z starboard.
import { BufferAttribute, BufferGeometry, Float32BufferAttribute } from 'three';
import { gears } from '../../shared/aircraft-gear.ts';
import { airframe } from '../../shared/airframe.ts';
import { glazeAircraft } from './aircraft-skin.ts';
import { noseJoint } from './aircraft-forebody.ts';
import type { AircraftType } from '../../sim/fleet.ts';
import { tyreMesh } from './aircraft-hardware.ts';

export interface Truck {
  kind: 'nose' | 'wing' | 'body';
  /** Down-position axle centre, suspension attachment and axle data. */
  x: number; z: number; top: number;
  /** Effective length of the folded oleo and travel of the trunnion, radians. */
  tucked: number; swing: number;
  radius: number; width: number; rows: number; pitch: number; dual: number;
}

export interface Panel {
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  chord: number; incidence: number;
}

export interface AircraftRig {
  trucks: Truck[];
  bay?: { x: number; y: number; length: number; slope: number; half: number };
  rotors: { x: number; y: number; z: number; radius: number; depth: number }[];
  flaps: Panel[];
  spoilers: Panel[];
}

/** The registered source aircraft include static gear and turbine faces.
 * Remove those triangles, keeping the source order of each cabin opening. */
function detach(g: BufferGeometry, type: AircraftType) {
  const wide = type.body === 'wide', giant = type.body === 'super';
  const joint = giant ? noseJoint(airframe(type))[0]+.002 : Infinity;
  const p = g.getAttribute('position'), slot = g.getAttribute('slot');
  // The nose of each A380 pylon was hidden by a solid intake disc. End
  // its lower leading corner in the cowl, clear of the new swept blades.
  if (giant) for (const e of airframe(type).sides[0].engines) {
    for (let i=0;i<p.count;i++) if (slot.getX(i)===3 && Math.abs(Math.abs(p.getZ(i))-e.y)<.17 &&
      p.getX(i)>e.front-e.radius && p.getY(i)<e.z+.7*e.radius) p.setY(i,e.z+.90*e.radius);
  }
  const original = g.index!;
  const indices: number[] = [];
  const same = (a:number,b:number) => p.getX(a)===p.getX(b) && p.getY(a)===p.getY(b) && p.getZ(a)===p.getZ(b);
  for (let i=0; i<original.count; i+=3) {
    const a = original.getX(i), b = original.getX(i+1), c = original.getX(i+2);
    const s = slot.getX(a);
    const x = (p.getX(a)+p.getX(b)+p.getX(c))/(3*type.length);
    const y = (p.getY(a)+p.getY(b)+p.getY(c))/(3*type.height);
    const z = Math.abs(p.getZ(a)+p.getZ(b)+p.getZ(c))/(3*type.span);
    if (giant) {
      if (s === 2 || s === 5 || s === 6 || s === 7 || s === 8) continue;
      if (s <= 1 && Math.max(p.getX(a),p.getX(b),p.getX(c))>joint) continue;
    } else if (wide) {
      if (s === 6 || s === 7 || s === 5 && z < .13) continue;
      // The original low-sided inner duct intersects the circular one at
      // twelve and six o'clock. Keep the lip and remove the lining and fan.
      if ((s===5 || s===10) && x>.115 && z>.12 && z<.208 &&
        Math.min(p.getX(a),p.getX(b),p.getX(c)) < .145*type.length) continue;
      // Two folded plates under each wing use the same slot as the wing
      // underside. Test their full footprint, including the sloped top lips.
      if (s === 1 && Math.abs(x)<.016 && z > .078 && z < .109 &&
        [a,b,c].every(v => Math.abs(p.getZ(v))/type.span > .078 &&
          Math.abs(p.getZ(v))/type.span < .109 && p.getY(v) < .20*type.height)) continue;
      // The two open wheel-well doors retain either the belly slots or the
      // livery paint. Remove both sides before fitting the hinged pair.
      if ((s === 2 || s === 4 || s === 8) && x > .38 && z < .02 &&
        Math.min(p.getY(a),p.getY(b),p.getY(c)) < .137*type.height) continue;
      if (s === 3 && x > .121 && z > .12 && z < .205 && y < .24) continue;
    } else {
      if (s >= 20 && s <= 23) continue;
      // The two side plates of the original open nose well share the belly
      // paint, including the blue slot on the 737 and A220. They would
      // otherwise hang down behind the replacement strut.
      if ((s === 1 || s === 2) && x > .29 && Math.min(p.getY(a),p.getY(b),p.getY(c)) < .10*type.height) continue;
      if ((s === 3 || s === 15) && x > .12 && z > .12 && z < .20 && y < .24) continue;
      // Only the central spinner. Slot 11 also colours the inlet ring.
      if (s === 11 && x > .13 && Math.hypot(z-.162, (y-.135)*.33) < .012) continue;
      // Collapsed wing root faces have no normal after quantisation.
      if (s === 11 && (same(a,b) || same(b,c) || same(c,a))) continue;
    }
    indices.push(a,b,c);
  }
  // On the narrow source the old recess is aft of every new leg. Join
  // the two actual rim sections with belly-coloured triangles. The x,y,z
  // fractions locate existing lip vertices, independent of the variant's
  // scale and slot remapping. This also seals the shadow and cutaway skin.
  if (!giant && !wide) {
    const lip = (x: number, y: number, z: number) => {
      let best = .005 ** 2, index = -1;
      for (let i = 0; i < p.count; i++) {
        if (slot.getX(i) !== 1 && slot.getX(i) !== 2) continue;
        const d = (p.getX(i) - x * type.length) ** 2 + (p.getY(i) - y * type.height) ** 2 + (p.getZ(i) - z * type.span) ** 2;
        if (d < best) { best = d; index = i; }
      }
      if (index < 0) throw new Error('Missing nose well rim on ' + type.id);
      return index;
    };
    const a = lip(.314, .1381, 0), b = lip(.3508, .1383, 0);
    for (const sign of [-1, 1]) {
      const c = lip(.3508, .1508, .0223 * sign), d = lip(.314, .1506, .0224 * sign);
      if (sign > 0) indices.push(a, b, c, a, c, d);
      else indices.push(a, c, b, a, d, c);
    }
  }
  g.setIndex(indices);
}

// Compact once, after replacing the cockpit and all cabin glazing. Removed
// source hardware should not enter packed archives, shadow or cutaway meshes.
function compact(g: BufferGeometry) {
  const map = new Int32Array(g.getAttribute('position').count).fill(-1);
  const kept: number[] = [], indices: number[] = [];
  for (const j of g.index!.array) {
    if (map[j] < 0) map[j] = kept.push(j)-1;
    indices.push(map[j]);
  }
  for (const [key, attr] of Object.entries(g.attributes)) {
    const n = attr.itemSize;
    const data = attr.array.slice(0, kept.length*n);
    for (let i=0;i<kept.length;i++) for (let j=0;j<n;j++) data[i*n+j] = attr.array[kept[i]*n+j];
    g.setAttribute(key, new BufferAttribute(data,n,attr.normalized));
  }
  g.setIndex(indices);
  g.computeBoundingSphere();
}

/** Slice across the real wing. Imported trailing edges, sweep and dihedral
 * vary between types, even among those that start from the same source. */
function station(g: BufferGeometry, type: AircraftType, z: number) {
  const p = g.getAttribute('position'), tri = g.index!;
  const lines: number[] = [];
  let aft = Infinity, fore = -Infinity, trailingY = 0;
  for (let i=0; i<tri.count; i+=3) {
    let a = tri.getX(i+2), x0 = NaN, y0 = NaN;
    for (let j=0;j<3;j++) {
      const b = tri.getX(i+j);
      if ((p.getZ(a)>z) !== (p.getZ(b)>z)) {
        const t = (z-p.getZ(a))/(p.getZ(b)-p.getZ(a));
        const x = p.getX(a)+(p.getX(b)-p.getX(a))*t;
        const y = p.getY(a)+(p.getY(b)-p.getY(a))*t;
        if (Math.abs(x) < .23*type.length && y > .11*type.height && y < .58*type.height) {
          if (x < aft) { aft = x; trailingY = y; }
          fore = Math.max(x,fore);
          if (Number.isFinite(x0)) lines.push(x0,y0,x,y);
          x0 = x; y0 = y;
        }
      }
      a = b;
    }
  }
  const height = (x: number) => {
    let y = -Infinity;
    for (let i=0;i<lines.length;i+=4) {
      const t = (x-lines[i])/(lines[i+2]-lines[i]);
      if (t >= 0 && t <= 1) y = Math.max(y,lines[i+1]+t*(lines[i+3]-lines[i+1]));
    }
    return Number.isFinite(y) ? y : trailingY;
  };
  return { aft, trailingY, chord: fore-aft, height };
}

/** Type-specific data that can be baked with the static fleet. */
export function fitMechanisms(g: BufferGeometry, type: AircraftType): AircraftRig {
  detach(g,type);
  glazeAircraft(g,type);
  compact(g);
  const frame = airframe(type);
  const spec = gears[type.id];
  const giant = type.body === 'super', wide = type.body === 'wide';
  const nose = type.length*.5 - spec.nose;
  const noseTop = wide ? frame.doors.front.sill-.13 : frame.zc - frame.rz + spec.noseDiameter*.94;
  const noseLength = noseTop-spec.noseDiameter/2-.002;
  const trucks: Truck[] = [{
    kind: 'nose', x: nose, z: 0, top: noseTop, radius: spec.noseDiameter/2,
    tucked: Math.min(noseLength,2.5), swing: Math.PI/2 + (giant ? .42 : wide ? -.21 : .28),
    width: spec.noseDiameter*.31, rows: 1, pitch: 0, dual: spec.noseDiameter*.68,
  }];
  for (const sign of [-1,1]) {
    const z = spec.track/2, x = nose-spec.base;
    const wing = station(g,type,z);
    // Pivot inside the wing box, clear of the floor when tucked inboard.
    const top = Math.min(frame.doors.front.sill-.12, wing.height(x)-.02);
    const r = spec.diameter/2;
    const tucked = Math.max(z-frame.ry+r+.27, Math.min(z-r-.08, top-r-.002));
    trucks.push({ kind: 'wing', x, z: sign*z, top, radius: spec.diameter/2, width: spec.width,
      tucked, swing: Math.PI/2, rows: spec.rows, pitch: spec.pitch, dual: spec.dual });
    const body = spec.body;
    if (body) trucks.push({ kind: 'body', x: nose-body.base, z: sign*body.track/2,
      top: 4.7, tucked: 3.9, swing: Math.PI/2+.23, radius: body.diameter/2, width: body.width,
      rows: body.rows, pitch: body.pitch, dual: body.dual });
  }
  // The wide-body source retains its open well for the moving doors.
  const bay = wide
    ? { x: type.length*.4215, y: type.height*.157, length: type.length*.062, slope: type.height*.028, half: type.span*.012 }
    : undefined;
  const rotors = frame.sides.flatMap(s => s.engines.map(e => {
    // Each fitted variant has its own cowling, sometimes flatter at
    // the bottom. Size the spinning disc to its shortest lip radius.
    const p=g.getAttribute('position');
    let lip=Infinity;
    for (let i=0;i<p.count;i++) if (Math.abs(p.getX(i)-e.front)<.04*e.radius) {
      const r=Math.hypot(p.getY(i)-e.z,p.getZ(i)+e.y);
      if (r>.60*e.radius && r<1.20*e.radius) lip=Math.min(lip,r);
    }
    if (!Number.isFinite(lip)) throw Error('Missing inlet lip on '+type.id);
    const radius = lip*.866;
    const depth = radius * (wide ? .77 : .65);
    return { x: e.front - depth, y: e.z, z: -e.y, radius, depth };
  }));
  const flaps: Panel[] = [], spoilers: Panel[] = [];
  const regions = giant ? [[.16,.24],[.365,.495],[.618,.713],[.718,.79]]
    : [[.17,.256],[.399,.523],[.529,.65],[.656,.758]];
  for (const [l,r] of regions) {
    const inner = l * frame.semi, outer = r * frame.semi;
    const a = station(g,type,inner), b = station(g,type,outer);
    const depth = Math.min(a.chord,b.chord);
    if (!(depth > 0)) throw new Error('Missing wing section on ' + type.id);
    for (const sign of [-1,1]) {
      const add = (panels: Panel[], x: number, y: number, u: number, v: number, chord: number, incidence: number) => {
        panels.push({ x: (x+u)*.5, y: (y+v)*.5, z: sign*(inner+outer)*.5,
          dx: sign*(u-x), dy: sign*(v-y), dz: outer-inner, chord, incidence });
      };
      const flap = depth*.24;
      add(flaps, a.aft+flap-.02, a.trailingY, b.aft+flap-.02, b.trailingY, flap, 0);
      const x = a.aft + .51*a.chord, u = b.aft + .51*b.chord;
      const y = a.height(x), v = b.height(u), chord = depth*.19;
      const incidence = Math.atan2(y+v-a.height(x-chord)-b.height(u-chord),2*chord);
      add(spoilers,x,y-.01,u,v-.01,chord,incidence);
    }
  }
  return { trucks, rotors, flaps, spoilers, bay };
}

/** The same tyre mesh, radii, stations and truck spacing that appear on screen.
 * RunwayContact needs the deployed vertical profiles, including the aftmost axle. */
export function deployedTreads(rig: AircraftRig) {
  const p = tyreMesh.getAttribute('position');
  const positions: number[] = [];
  for (const t of rig.trucks) for (let j=0;j<t.rows;j++) {
    const x = t.x + (j - (t.rows-1)/2)*t.pitch;
    for (let i=0;i<p.count;i++) {
      positions.push(x+p.getX(i)*t.radius,.002+(1+p.getY(i))*t.radius,t.z);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(positions,3));
  return g;
}
