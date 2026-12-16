import * as THREE from 'three';
import { expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { CASE_GRIP, caseColour } from '../src/render/dynamic/claim-case.ts';
import { rampWorker } from '../src/render/models/foundry-wardrobe.ts';
import { holdWorker } from '../src/render/dynamic/hold-reach.ts';
import { GseLayer } from '../src/render/dynamic/gse-layer.ts';
import { GSE_MODELS } from '../src/render/dynamic/gse-places.ts';
import { checkedGeometry, checkedStyle, CHECKED_STYLES, ODD_MODELS } from '../src/render/models/luggage.ts';
import { oddCaseId, ODD_KINDS } from '../src/shared/odd-size.ts';
import { rampRig } from '../src/render/dynamic/ramp-handling.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CABIN_FLOOR_DEPTH } from '../src/shared/cabin.ts';
import { posedVertices } from './helpers/posed.ts';
import { airframe, DRAWN_BY, OWN_MODEL } from '../src/shared/airframe.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageRamp } from '../src/sim/terminal/baggage-ramp.ts';
import { counts as bagCounts, plain, site } from './helpers/bag-room.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { surfaceGap } from './helpers/surface-gap.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk([...Object.values(GSE_MODELS).map(m => m.id ?? ''), ...Object.values(DRAWN_BY), ...Object.values(OWN_MODEL)]);
const example = new Sim(loadLayoutFromDisk(), {seed:7, startTime:28800}).airside.aircraft[0].visit;

function apron(type = AIRCRAFT.B738, library = models) {
  const visit = { ...example, id:501, onBlockAt:0, offBlockAt:Infinity, etd:6000, boardingOpen:false, doorsClosed:true,
    deplaned:1, outboundCancelled:false, rotation:{...example.rotation,paxIn:1,type:type.id} };
  const a = new Aircraft(5, visit, type, AIRLINES[0]);
  a.phase='parked'; a.x=a.px=0; a.y=a.py=0; a.alt=a.palt=0; a.heading=a.pheading=0;
  const counts = bagCounts();
  const ramp = new BaggageRamp(counts, plain, site());
  const lookup = (id:number,time:number) => ramp.current(id,time);
  const gse = new GseLayer(new Set(),library);
  const mesh = (kind:string) => gse.group.getObjectByName('gse-'+kind) as THREE.InstancedMesh;
  const matrix = (kind:string, index=0) => { const m=new THREE.Matrix4(); mesh(kind).getMatrixAt(index,m); return m; };
  return { a, visit, counts, ramp, lookup, gse, mesh, matrix, draw:(at:number)=>gse.update([a],at,1,100,lookup) };
}

it('moves the ledger’s inbound case from the hold down the belt, into the real handler’s palm and onto the departing cart', () => {
  const {a,visit,ramp,lookup,draw,mesh,matrix,gse} = apron();
  draw(20);
  for (const name of ['handler','holdHandler','case','cart','loader','bagtug']) expect(mesh(name).count).toBe(0);
  ramp.unload(visit,0,17);
  const batch=lookup(visit.id,90)!;
  const at=(p:number)=>batch.startsAt + p*(batch.endsAt-batch.startsAt);
  gse.update([],at(0.107),1,100,lookup);
  expect(mesh('case').count).toBe(0);
  gse.update([a],at(0.107),1,100,(_,at) => lookup(visit.id+1,at));
  expect(mesh('handler').count + mesh('case').count).toBe(0);
  draw(at(0.107));
  const colour = new THREE.Color();
  mesh('case').getColorAt(0,colour);
  expect(colour.getHex()).toBe(caseColour(17,new THREE.Color()).getHex());
  const inside = holdWorker(rampWorker(models)!);
  const hatchFrame = mesh('holdHandler').geometry.getAttribute('look').getX(0);
  const hatchPalm = claimPalm(inside,hatchFrame,0,new THREE.Vector3()).applyMatrix4(matrix('holdHandler'));
  expect(CASE_GRIP.clone().applyMatrix4(matrix('case')).distanceTo(hatchPalm)).toBeLessThan(1e-4);
  draw(at(0.12)); const initial = new THREE.Vector3().setFromMatrixPosition(matrix('case'));
  draw(at(0.38)); const onBelt = new THREE.Vector3().setFromMatrixPosition(matrix('case'));
  expect(onBelt.z).toBeGreaterThan(initial.z+3);
  expect(onBelt.y).toBeLessThan(initial.y);
  draw(at(0.60));
  const handler = withClaimMotions(rampWorker(models)!);
  const frame = mesh('handler').geometry.getAttribute('look').getX(0);
  const palm = claimPalm(handler,frame,0,new THREE.Vector3()).applyMatrix4(matrix('handler'));
  expect(CASE_GRIP.clone().applyMatrix4(matrix('case')).distanceTo(palm)).toBeLessThan(1e-4);
  expect(frame).toBeGreaterThanOrEqual(handler.info.poses!.carry[0]);
  draw(at(0.91));
  const onCart = new THREE.Vector3().setFromMatrixPosition(matrix('case')).applyMatrix4(matrix('cart').invert());
  expect(Math.abs(onCart.x)).toBeLessThan(0.8); expect(Math.abs(onCart.z)).toBeLessThan(1.2);
  expect(onCart.y).toBeCloseTo(0.658,2);
  const before = new THREE.Vector3().setFromMatrixPosition(matrix('bagtug'));
  draw(at(0.99));
  expect(new THREE.Vector3().setFromMatrixPosition(matrix('bagtug')).distanceTo(before)).toBeGreaterThan(3.5);
  a.phase='taxiIn'; draw(at(0.55));
  for (const name of ['handler','holdHandler','case','cart','loader','bagtug']) expect(mesh(name).count).toBe(0);
  a.phase='parked'; draw(batch.endsAt);
  expect(mesh('handler').count + mesh('case').count).toBe(0);
});

it('brings only accepted checked cases from cart to hold and clears them when their real batch finishes', () => {
  const {visit,counts,ramp,lookup,draw,mesh,matrix}=apron();
  ramp.accept(visit,0,10,false); ramp.advance(100);
  draw(100); expect(mesh('case').count).toBe(0);
  // Three checked at 100: on the make-up's cart from 340 until it closes at 4200, at the stand a minute later.
  ramp.accept(visit,3,100,false);
  for (const t of [4200, 4260]) ramp.advance(t);
  const batch=lookup(visit.id,4280)!;
  expect(batch.bags).toBe(3);
  const at=(p:number)=>batch.startsAt+p*(batch.endsAt-batch.startsAt);
  draw(at(0.01)); expect(mesh('case').count).toBe(3); expect(counts.loaded).toBe(0);
  draw(at(0.89)); expect(mesh('case').count).toBe(1);
  expect(new THREE.Vector3().setFromMatrixPosition(matrix('case')).z).toBeLessThan(2.7);
  ramp.advance(batch.endsAt); draw(batch.endsAt);
  expect(counts.loaded).toBe(3); expect(mesh('case').count + mesh('cart').count).toBe(0);
});

it('raises and lowers a loaded container on the registered scissor table before the dolly carries it away', () => {
  const {visit,ramp,lookup,mesh,matrix,draw}=apron(AIRCRAFT.B789);
  for(let i=0;i<12;i++) ramp.unload(visit,0,100+i);
  const b=lookup(visit.id,90)!;
  const at=(f:number)=>b.startsAt+f*(b.endsAt-b.startsAt);
  draw(at(0.35));
  expect(b.bags).toBe(12); expect(mesh('case').count).toBe(0);
  expect(mesh('uld').count).toBe(1); expect(mesh('kloader').count).toBe(1);
  const upper=new THREE.Vector3().setFromMatrixPosition(matrix('uld'));
  draw(at(0.60));
  const lower=new THREE.Vector3().setFromMatrixPosition(matrix('uld'));
  expect(upper.y-lower.y).toBeGreaterThan(2);
  const geometry=mesh('kloader').geometry, platform=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  mesh('kloader').getMorphAt(0,platform);
  platform.matrix.copy(matrix('kloader')); platform.matrixAutoUpdate=false; platform.updateMatrixWorld(true);
  const deck = new THREE.Raycaster(lower.clone().add(new THREE.Vector3(0,0.3,0)),new THREE.Vector3(0,-1,0),0,0.5).intersectObject(platform,false)[0];
  expect(deck).toBeDefined(); expect(Math.abs(deck.point.y-lower.y)).toBeLessThan(0.12);
  draw(at(0.95));
  const cartPos=new THREE.Vector3().setFromMatrixPosition(matrix('dolly')), unit=new THREE.Vector3().setFromMatrixPosition(matrix('uld'));
  expect(unit.x).toBeCloseTo(cartPos.x); expect(unit.z).toBeCloseTo(cartPos.z); expect(unit.y).toBeCloseTo(0.55);
});

it('opens an actual right-side cargo hatch across the fleet only for that parked flight’s receipt', () => {
  const layer = new AircraftLayer(models),fallback = new AircraftLayer(new Map());
  for (const type of Object.values(AIRCRAFT)) {
    const {a,visit,ramp,lookup} = apron(type);
    ramp.unload(visit,0,17);
    const {port} = rampRig(type);
    const ray = new THREE.Raycaster(new THREE.Vector3(port.x,port.sill + 0.42,port.outer + 0.5),new THREE.Vector3(0,0,-1),0,port.outer+1);
    for (const renderer of [layer, fallback]) {
      const depth = (at:number) => {
        renderer.update([a],1,null,at,lookup);
        const meshes=renderer.group.children.filter(m=>(m as THREE.InstancedMesh).count>0);
        return ray.intersectObjects(meshes,false)[0]?.point.z;
      };
      const closed=depth(40), open=depth(115), shut=depth(154);
      expect(closed,type.id).toBeDefined();
      expect(open,type.id+' lining').toBeCloseTo(port.inner,2);
      expect(closed!,type.id).toBeGreaterThan(open! + 0.3);
      expect(shut,type.id).toBeCloseTo(closed!,2);
    }
  }
});

it('takes each registered checked silhouette through both handlers’ hands and onto the inbound cart', () => {
  const library = loadModelsFromDisk([...models.keys(), ...CHECKED_STYLES, 'ramp-baggage-handler']);
  const {visit, ramp, lookup, draw, mesh, matrix, gse} = apron(AIRCRAFT.B738, library);
  const receipts = [1, 2, 3, 6, 16, 17];
  expect(new Set(receipts.map(checkedStyle))).toEqual(new Set(CHECKED_STYLES));
  for (const id of receipts) ramp.unload(visit, 0, id);
  const job = lookup(visit.id, 90)!;
  for (const [i, id] of receipts.entries()) {
    for (const [j, kind] of (['holdHandler', 'handler'] as const).entries()) {
      const phase = .1 + .8*(i+(j ? .60 : .005))/receipts.length;
      draw(job.startsAt + phase*(job.endsAt-job.startsAt));
      const bag = gse.group.getObjectByName('gse-case-'+checkedStyle(id)) as THREE.InstancedMesh;
      expect(bag.userData.caseIds).toEqual([id]);
      expect(bag.geometry).toBe(checkedGeometry(library, id));
      const pose = mesh(kind).geometry.getAttribute('look').getX(0);
      const actor = gse['crowds'].get(kind)!.model;
      expect(actor.info.id).toBe('ramp-baggage-handler');
      const palm = claimPalm(actor, pose, 0, new THREE.Vector3()).applyMatrix4(matrix(kind));
      const transform = new THREE.Matrix4(); bag.getMatrixAt(0, transform);
      expect(CASE_GRIP.clone().applyMatrix4(transform).distanceTo(palm)).toBeLessThan(.001);
    }
  }
  draw(job.startsAt + .94*(job.endsAt-job.startsAt));
  const cart = matrix('cart').invert();
  for (const [i, id] of receipts.entries()) {
    const bag = gse.group.getObjectByName('gse-case-'+checkedStyle(id)) as THREE.InstancedMesh;
    const transform = new THREE.Matrix4(); bag.getMatrixAt(0, transform); transform.premultiply(cart);
    const lowest = new THREE.Box3().setFromBufferAttribute(bag.geometry.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(transform).min.y;
    expect(lowest).toBeCloseTo(.56 + Math.floor(i/9)*.23, 3);
  }
});

it('sets the second cart layer on the particular shell beneath each bag', () => {
  const library = loadModelsFromDisk([...models.keys(), ...CHECKED_STYLES, 'ramp-baggage-handler']);
  const {visit, ramp, lookup, draw, gse} = apron(AIRCRAFT.B738, library);
  const base = [1, 2, 3, 6, 16, 17, 18, 19, 20];
  const upper = base.slice(0,6).map((_,i) => {
    let id = 100+i*50;
    while (checkedStyle(id)!==checkedStyle(base[(i+1)%6])) id++;
    return id;
  });
  for (const id of [...base,...upper]) ramp.unload(visit,0,id);
  const job = lookup(visit.id,90)!;
  draw(job.startsAt+.94*(job.endsAt-job.startsAt));
  const placed = (id:number) => {
    const batch = gse.group.getObjectByName('gse-case-'+checkedStyle(id)) as THREE.InstancedMesh;
    const slot = batch.userData.caseIds.indexOf(id);
    expect(slot).toBeGreaterThanOrEqual(0);
    const matrix = new THREE.Matrix4(); batch.getMatrixAt(slot,matrix);
    return {geometry:batch.geometry,matrix};
  };
  const clearance = (a:ReturnType<typeof placed>,b:ReturnType<typeof placed>,dir:number) => {
    const ground = new THREE.Mesh(a.geometry,new THREE.MeshBasicMaterial());
    const rotate = new THREE.Matrix4().makeRotationX(dir>0 ? 0 : Math.PI);
    ground.matrixWorld.multiplyMatrices(rotate,a.matrix);
    return surfaceGap(b.geometry,rotate.clone().multiply(b.matrix),ground,4);

  };
  upper.forEach((id,i)=>{
    const low=placed(base[i]), high=placed(id);
    expect(Math.abs(Math.min(clearance(low,high,1),clearance(high,low,-1)))).toBeLessThan(.001);
  });
}, 30_000);

it('plants both boots and passes every loose shell in front of the knees in either direction', () => {
  const ids = CHECKED_STYLES.map(style => {
    for (let id = 1; ; id++) if (checkedStyle(id) === style) return id;
  }).concat(ODD_KINDS.map(kind => oddCaseId(1, kind)));
  const {port} = rampRig(AIRCRAFT.A320);
  for (const fitted of [true, false]) {
    const library = loadModelsFromDisk([...models.keys(), ...CHECKED_STYLES, ...Object.values(ODD_MODELS),
      ...(fitted ? ['ramp-baggage-handler'] : [])]);
    const {a,gse,mesh,matrix} = apron(AIRCRAFT.A320, library);
    const worker = gse['crowds'].get('holdHandler')!.model;
    const knees = new Map<number, number>();
    let gap = Infinity, jamb = Infinity, grip = 0;
    for (const direction of ['load','unload'] as const) for (const id of ids) {
      const job = {direction, startsAt:60, endsAt:160, bags:1, caseIds:[id]};
      const kind = 'case-' + checkedStyle(id);
      const box = new THREE.Box3().setFromBufferAttribute(checkedGeometry(library,id)!.getAttribute('position') as THREE.BufferAttribute);
      for (let k=0;k<=120;k++) {
        const t = k / 400;
        gse.update([a], 70 + 80 * (direction==='load' ? 1-t : t), 1, 100, () => job);
        const pose = mesh('holdHandler').geometry.getAttribute('look').getX(0);
        if (!knees.has(pose)) {
          const verts = posedVertices(worker,pose,matrix('holdHandler'));
          for (const foot of [16,17,20,21]) {
            const sole = Math.min(...verts.filter(v => v.bone===foot).map(v => v.at.y));
            expect(sole).toBeCloseTo(port.sill,4);
          }
          knees.set(pose,Math.max(...verts.filter(v => v.bone>=14 && v.bone<=21).map(v => v.at.z)));
        }
        if (!mesh(kind).count) throw new Error('Missing ' + kind);
        const item = matrix(kind), bounds = box.clone().applyMatrix4(item);
        gap = Math.min(gap,bounds.min.z - knees.get(pose)!);
        if (bounds.min.z < port.outer) jamb = Math.min(jamb,port.half - Math.max(bounds.max.x-port.x,port.x-bounds.min.x));
        if (t<=.035) {
          const palm = claimPalm(worker,pose,0,new THREE.Vector3()).applyMatrix4(matrix('holdHandler'));
          grip = Math.max(grip,palm.distanceTo(CASE_GRIP.clone().applyMatrix4(item)));
        }
      }
    }
    expect(knees.size).toBe(worker.info.poses!.holdReach[1]);
    expect(gap).toBeGreaterThan(.02);
    expect(jamb).toBeGreaterThan(.02);
    expect(grip).toBeLessThan(.001);
  }
});

it('fits each raised load and both animated hold workers inside the hatch and below the cabin floor', () => {
  const fitted = loadModelsFromDisk([...models.keys(), ...CHECKED_STYLES, 'ramp-baggage-handler']);
  for (const type of Object.values(AIRCRAFT)) {
    const { port, wide } = rampRig(type);
    const ceiling = airframe(type).doors.front.sill - CABIN_FLOOR_DEPTH;
    expect(port.header, type.id).toBeLessThan(ceiling);
    const fits = (bounds: THREE.Box3) => {
      expect(bounds.min.y, type.id).toBeGreaterThanOrEqual(port.sill - .001);
      expect(bounds.max.y, type.id).toBeLessThan(port.header);
      expect(bounds.min.x, type.id).toBeGreaterThan(port.x - port.half);
      expect(bounds.max.x, type.id).toBeLessThan(port.x + port.half);
      expect(bounds.min.z, type.id).toBeGreaterThan(port.inner);
    };
    for (const library of wide ? [fitted] : [models, fitted]) {
      const { a, gse, mesh, matrix } = apron(type, library);
      // One receipt, sampled from the first hand contact through release at the belt.
      const ids = [1, 2, 3, 6, 16, 17];
      const job = { direction:'unload' as const, startsAt:60, endsAt:160, bags:ids.length, caseIds:ids };
      const frames = new Set<number>();
      for (let k = 0; k <= (wide ? 0 : 30); k++) {
        gse.update([a], 70 + 80 * k * .005 / ids.length, 1, 100, () => job);
        if (!wide) {
          expect(mesh('holdHandler').count).toBe(1);
          const actor = gse['crowds'].get('holdHandler')!.model;
          const frame = mesh('holdHandler').geometry.getAttribute('look').getX(0);
          if (!frames.has(frame)) {
            frames.add(frame);
            const vertices = posedVertices(actor, frame, matrix('holdHandler'));
            fits(new THREE.Box3().setFromPoints(vertices.map(v => v.at)));
          }
        }
        const kind = wide ? 'uld' : (library === fitted ? 'case-' + checkedStyle(ids[0]) : 'case');
        const load = mesh(kind);
        expect(load.count).toBe(1);
        const bounds = new THREE.Box3().setFromBufferAttribute(load.geometry.getAttribute('position') as THREE.BufferAttribute);
        if (bounds.applyMatrix4(matrix(kind)).min.z < port.outer) fits(bounds);
      }
      if (!wide) expect(frames.size).toBeGreaterThan(1);
    }
  }
});
