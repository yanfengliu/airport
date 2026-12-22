// Hardware draws shared across the fleet. Each part has its own physical
// transform for rendering, shadows and picking, including through a cabin cut.
import * as THREE from 'three';
import type { Aircraft } from '../../sim/airside/aircraft.ts';
import { aircraftHardware, TREAD_FACETS } from '../models/aircraft-hardware.ts';
import type { AircraftRig, Panel, Truck } from '../models/aircraft-rig.ts';
import { AircraftGroundShade } from './aircraft-ground-shade.ts';
import { aircraftMotion, fanAngle, wheelAngle, type AircraftMotion } from './aircraft-motion.ts';

type Part = keyof typeof aircraftHardware;
const perPlane: Record<Part, number> = {
  tyre: 22, rim: 22, leg: 5, beam: 30, cover: 6, door: 6, fan: 4, inlet: 4, flap: 8, spoiler: 8,
  wheelFar: 22, inletFar: 4,
};
const names = Object.keys(perPlane) as Part[];

class Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly ids: Int32Array;

  constructor(name: Part, count: number, material: THREE.Material) {
    const mesh = new THREE.InstancedMesh(aircraftHardware[name],material,count);
    mesh.name = 'flight-' + name;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    this.ids = new Int32Array(count);
  }

  add(id: number, pose: THREE.Matrix4) {
    const i = this.mesh.count++;
    this.ids[i] = id;
    this.mesh.setMatrixAt(i,pose);
  }

  flush() {
    const m = this.mesh;
    m.visible = m.count > 0;
    if (!m.count) return;
    m.instanceMatrix.clearUpdateRanges();
    m.instanceMatrix.addUpdateRange(0,m.count*16);
    m.instanceMatrix.needsUpdate = true;
  }
}

export class AircraftArticulation {
  readonly group = new THREE.Group();
  private readonly batches = {} as Record<Part,Batch>;
  private readonly work = new THREE.Matrix4();
  private readonly pose = new THREE.Matrix4();
  private readonly pivot = new THREE.Matrix4();
  private readonly bogie = new THREE.Matrix4();
  private readonly shade: AircraftGroundShade;
  private id = 0;

  constructor(capacity: number) {
    this.group.name = 'flight-hardware';
    this.shade = new AircraftGroundShade('aircraft-contact', capacity * (perPlane.tyre + 5));
    this.group.add(this.shade);
    const surface = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const both = surface.clone();
    both.side = THREE.DoubleSide;
    const turbine = new THREE.MeshStandardMaterial({
      vertexColors:true, metalness:.37, roughness:.4, envMapIntensity:1.04, side:THREE.DoubleSide,
    });
    for (const name of names) {
      const material = name === 'fan' || name === 'inlet' ? turbine : name === 'inletFar' ? both : surface;
      const batch = new Batch(name,capacity*perPlane[name],material);
      this.batches[name] = batch;
      this.group.add(batch.mesh);
    }
  }

  begin() {
    this.shade.begin();
    for (const name of names) this.batches[name].mesh.count = 0;
  }

  end() {
    this.shade.end();
    for (const name of names) this.batches[name].flush();
  }

  private emit(name: Part, body: THREE.Matrix4) {
    this.batches[name].add(this.id,this.pose.multiplyMatrices(body,this.work));
  }

  private piece(name: Part, base: THREE.Matrix4, x: number,y: number,z: number, length: number,height: number,width: number) {
    this.work.makeScale(length,height,width).setPosition(x,y,z);
    this.emit(name,base);
  }

  private brace(base: THREE.Matrix4, x: number, y: number, dx: number, dy: number, thickness: number) {
    const f = thickness/Math.hypot(dx,dy);
    this.work.set(dx,-dy*f,0,x+dx*.5, dy,dx*f,0,y+dy*.5, 0,0,thickness,0, 0,0,0,1);
    this.emit('beam',base);
  }

  private gear(body: THREE.Matrix4, t: Truck, m: AircraftMotion, scale: number, aft: number, separateDoors: boolean) {
    const nose = t.kind === 'nose';
    const side = Math.sign(t.z);
    const angle = m.gear * t.swing;
    const radius = t.radius, down = t.top - radius - .002;
    const detailed = radius*scale >= 3.5;
    let length = down + (t.tucked-down)*m.gear;
    let tilt = 0;
    if (m.load && t.rows > 1) {
      // Rotate the bogie independently about the aft contact patch. Extend
      // the strut just enough to keep the rear tread planted throughout.
      const pitch = Math.asin(body.elements[1]);
      tilt = pitch*m.load;
      const half = (t.rows-1)*t.pitch*.5;
      // RunwayContact uses the lowest tread vertex, which changes as the
      // pitch crosses half of a tread facet. Use the same support here.
      const step = 2*Math.PI/TREAD_FACETS;
      const rear = (a: number) => half*Math.sin(a) + radius*Math.cos(a-step*Math.round(a/step));
      length += (rear(pitch)-rear(pitch-tilt))/Math.cos(pitch);
      // The 380's wing gear is forward of its body gear. The oleos
      // take up that difference in height as weight goes onto the trucks.
      length += (t.x-half-aft)*m.load*Math.tan(pitch);
    }
    // Fold the nose strut forward, wing trucks inward and the additional
    // body trucks aft. All dimensions are expressed from the axle centre.
    const sweep = -side*m.gear*.32;
    if (t.kind === 'wing') this.work.makeRotationX(side*angle);
    else if (nose) this.work.makeRotationZ(angle);
    else this.work.makeRotationY(sweep).multiply(this.pose.makeRotationZ(-angle));
    this.work.setPosition(t.x,t.top,t.z);
    const pivot = this.pivot.multiplyMatrices(body,this.work);
    this.work.makeTranslation(0,-length,0);
    const base = this.bogie.multiplyMatrices(pivot,this.work);
    const thickness = radius*.23;
    // The upper end of the strut goes through the wing skin first. Clip the
    // exposed stroke progressively as the linkage disappears into the well.
    // Otherwise a long brace pokes through the thin upper wing at full fold.
    const seated = Math.max(0,(m.gear-.65)/.35);
    const exposed = length*(1-seated*seated*(3-2*seated));
    if (exposed > thickness) {
      if (detailed) {
        this.piece('leg',base,0,0,0,thickness,exposed,thickness);
        this.brace(base,0,.34*exposed,.27*exposed,.63*exposed,thickness*.63);
        this.brace(base,0,.1*exposed,-.16*exposed,.18*exposed,thickness*.55);
        this.brace(base,-.16*exposed,.28*exposed,.16*exposed,.2*exposed,thickness*.55);
      } else this.piece('beam',base,0,exposed*.5,0,2*thickness,exposed,2*thickness);
      // Cover plates on the outer side of the oleo and on either side of the
      // nose. Their lower ends clear the tyre even on the short regional legs.
      const bottom = radius*(nose ? 1.58 : 1.68);
      const depth = exposed-bottom;
      if (detailed && depth > .001 && !(nose && separateDoors)) {
        if (nose) {
          for (const sign of [-1,1]) this.piece('cover',base,0,bottom,sign*t.dual*.55,radius*1.63,depth,.035);
        } else this.piece('cover',base,0,bottom,side*t.dual*.36,radius*1.28,depth,.05);
      }
    }
    if (nose && m.steer) base.multiply(this.work.makeRotationY(m.steer));
    // Body trucks swivel on the bottom hinge. Without this counterrotation
    // the three axles would stack vertically outside the 380's belly.
    if (t.kind === 'body') base.multiply(this.work.makeRotationZ(angle)).multiply(this.work.makeRotationY(-sweep));
    if (tilt) base.multiply(this.work.makeRotationZ(-tilt));
    if (t.rows > 1) this.piece('beam',base,0,0,0,(t.rows-1)*t.pitch+thickness*2,thickness*1.8,thickness*1.8);
    for (let j=0;j<t.rows;j++) {
      const x = (j-(t.rows-1)*.5)*t.pitch;
      this.piece('beam',base,x,0,0,thickness*1.4,thickness*1.4,t.dual);
      for (const sign of [-1,1]) {
        const z = sign*t.dual/2;
        this.piece(detailed ? 'tyre' : 'wheelFar',base,x,0,z,radius,radius,t.width);
        if (scale >= 3) this.shade.wheel(this.pose, radius, t.width);
        if (!detailed) continue;
        const theta = wheelAngle(m,radius,nose,j,t.z+z) + (nose ? 0 : j*2.84+t.z*1.91+this.id*.655);
        const c = Math.cos(theta)*radius, s = Math.sin(theta)*radius;
        // The inboard and outboard faces are opposite, but their angular
        // velocity is the same. Rotate the visible hub about the actual axle.
        this.work.set(sign*c,-s,0,x, sign*s,c,0,0, 0,0,sign*radius,z+sign*t.width*.49, 0,0,0,1);
        this.emit('rim',base);
      }
    }
  }

  /** Close one part of the recessed well without changing the belly
   * slope. The two leaves meet along the low point of its centre seam. */
  private leaves(body: THREE.Matrix4, bay: NonNullable<AircraftRig['bay']>, from: number, to: number, closed: number) {
    const length = to - from;
    if (length <= .001) return;
    const f = Math.max(0, Math.min(1, closed));
    const theta = f * f * (3 - 2 * f) * (Math.PI / 2 - .16);
    const s = Math.sin(theta), c = Math.cos(theta);
    const x = (from + to) / 2, slope = bay.slope / bay.length;
    const y = bay.y + slope * (x - bay.x);
    const half = bay.half, reach = half / Math.cos(.16);
    for (const sign of [-1, 1]) {
      this.work.set(length, 0, 0, x, slope * length, -reach * c, .035 * sign * s, y,
        0, -sign * reach * s, -.035 * c, sign * half, 0, 0, 0, 1);
      this.emit('door', body);
    }
  }

  private bay(body: THREE.Matrix4, bay: NonNullable<AircraftRig['bay']>, nose: Truck, gear: number) {
    const back = bay.x - bay.length / 2, front = bay.x + bay.length / 2;
    // Keep only a short aft pair open around the extended leg. The
    // forward pair closes again after each transit (Airbus A350 AC
    // 2-9-0 p.2, Boeing 777 FCOM 14.20). The registered twins share a
    // recess. Blank its unused length behind the type-specific axle.
    const rear = Math.max(back, nose.x - 1.36 * nose.radius);
    const split = Math.min(front, nose.x + 1.36 * nose.radius);
    this.leaves(body, bay, back, rear, 1);
    this.leaves(body, bay, rear, split, (gear - .75) * 4);
    this.leaves(body, bay, split, front, Math.max(1 - gear / .15, (gear - .8) * 5));
  }

  private panel(body: THREE.Matrix4, p: Panel, kind: 'flap'|'spoiler', fraction: number) {
    const flap = kind === 'flap';
    const angle = p.incidence + fraction*(flap ? .55 : -.84);
    const c = Math.cos(angle), s = Math.sin(angle);
    const depth = p.chord, h = flap ? .095*depth : .033*depth;
    const x = p.x - (flap ? fraction*depth*.59 : 0);
    const y = p.y - (flap ? fraction*depth*.155 : 0);
    // The span vector follows the measured hinge line on the swept wing.
    this.work.set(depth*c,-h*s,p.dx,x, depth*s,h*c,p.dy,y, 0,0,p.dz,p.z, 0,0,0,1);
    this.emit(kind,body);
  }

  place(a: Aircraft, rig: AircraftRig, body: THREE.Matrix4, alpha: number, now: number, scale: number) {
    this.id = a.id;
    const motion = aircraftMotion(a,alpha,now,rig.trucks[0].x);
    if (scale >= 3) this.shade.body(body, a.type, rig);
    if (motion.gear < 1) {
      let aft = Infinity;
      if (motion.load) for (const t of rig.trucks) aft = Math.min(aft,t.x-(t.rows-1)*t.pitch*.5);
      for (const t of rig.trucks) this.gear(body,t,motion,scale,aft,!!rig.bay);
    }
    if (rig.bay) this.bay(body, rig.bay, rig.trucks[0], motion.gear);
    for (let i=0;i<rig.rotors.length;i++) {
      const { x,y,z,radius,depth } = rig.rotors[i];
      if (radius*scale < 4) {
        this.piece('inletFar',body,x,y,z,depth,radius,radius);
        continue;
      }
      this.piece('inlet',body,x,y,z,depth,radius,radius);
      const spin = fanAngle(motion,radius,i,a.id);
      const c = Math.cos(spin)*radius, s = Math.sin(spin)*radius;
      this.work.set(radius,0,0,x, 0,c,-s,y, 0,s,c,z, 0,0,0,1);
      this.emit('fan',body);
    }
    if (motion.flap || scale >= 5) for (const flap of rig.flaps) this.panel(body,flap,'flap',motion.flap);
    if (motion.spoilers || scale >= 5) for (const spoiler of rig.spoilers) this.panel(body,spoiler,'spoiler',motion.spoilers);
  }

  pick(raycaster: THREE.Raycaster) {
    let best: { id: number; distance: number } | null = null;
    for (const name of names) {
      const { mesh, ids } = this.batches[name];
      if (!mesh.count) continue;
      mesh.computeBoundingSphere();
      const hit = raycaster.intersectObject(mesh,false)[0];
      if (hit?.instanceId !== undefined && (!best || hit.distance < best.distance)) best = { id: ids[hit.instanceId], distance: hit.distance };
    }
    return best;
  }
}
