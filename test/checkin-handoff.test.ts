import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';
import { CHECKED_STYLES, checkedGeometry, checkedStyle } from '../src/render/models/luggage.ts';
import { buildInteriors, MODEL_OF } from '../src/render/static/interiors.ts';
import { buildBaggageHalls } from '../src/render/static/baggage-halls.ts';
import { handoffChecks, partyClearance, screeningChecks } from '../tools/visual/concourse-critic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const t = new Sim(loadLayoutFromDisk(), {seed:7,startTime:30600,people:true,roads:false}).terminals!;
const scanner = 'x-ray-baggage-conveyor-b3d1cc';
const models = loadModelsFromDisk([MODEL_OF.desk!,...CHECKED_STYLES,scanner,'walk-through-security-arch-5c2a43']);

it('draws and picks exactly one case at G when the next tick arrives before the visible pose', () => {
  standInCanvases();
  const scene = (() => {
    try { return buildInteriors(t.map,t,models,['arrivals']); }
    finally { vi.unstubAllGlobals(); }
  })();
  scene.show('arrivals');
  const layer = new BaggageLogisticsLayer(models);
  layer.setInside('arrivals');
  const place = t.plan.recheck.find(p => p.area==='G')!.id;
  const drop = {id:3410,place,server:0,at:100};
  const world = Object.assign(Object.create(t) as typeof t,{recentCheckinCases:()=>[drop]});
  const log = new BaggageLogistics(t.baggageLogistics.network,new Rng(7),()=>undefined,()=>'',0);
  log.onSortScheduled(drop.id,1,100,1900,100,2000,{onScreen:false,searched:false,keyed:false},'desk');
  log.onCheckinDrop(drop.id,1,place,drop.server,drop.at,2);
  const release = drop.at+CONFIG.baggageLogistics.deskBeltSeconds;
  log.step(release);
  const matrix = new T.Matrix4();
  let seam: T.Matrix4 | undefined;
  for (const offset of [-.4,-.2,-.0001,0,.0001,.2,.4]) {
    const time = release+offset;
    const tick = offset>0 ? release+CONFIG.dt : release;
    if (offset===.0001) log.step(tick);
    scene.update(world,time,10);
    layer.update(log,1-(tick-time)/CONFIG.dt,10,time);
    const rows = [scene.arrivals,layer.group];
    const meshes = rows.map((group,i) => group.getObjectByName(
      (i ? 'logistics-interior-bags-' : 'interior-recheck-bags-')+checkedStyle(drop.id)) as T.InstancedMesh|undefined);
    expect(meshes.map(m => m?.count ?? 0)).toEqual(offset<0 ? [1,0] : [0,1]);
    const current = meshes[offset<0 ? 0 : 1]!;
    expect(current.userData.caseIds).toEqual([drop.id]);
    expect(current.geometry).toBe(checkedGeometry(models,drop.id));
    current.getMatrixAt(0,matrix);
    const centre = current.geometry.boundingBox!.getCenter(new T.Vector3()).applyMatrix4(matrix);
    const picked = [scene.positionOfBag(drop.id),layer.positionOfBag(drop.id)];
    expect(picked[offset<0 ? 1 : 0]).toBeNull();
    const point = picked[offset<0 ? 0 : 1]!;
    expect(centre.distanceTo(new T.Vector3(point.x,point.h,-point.y))).toBeLessThan(.001);
    if (Math.abs(offset)<=.0001) {
      seam ??= matrix.clone();
      const difference = matrix.elements.map((v,i)=>Math.abs(v-seam!.elements[i]));
      expect(Math.max(...difference)).toBeLessThan(.001);
    }
  }
},20000);

it('catches a one-tick overlap, reversed and shrunken case, lowered support and stale pick', () => {
  expect(handoffChecks(t,models).filter(f=>f.severity!=='pass')).toEqual([]);
  class BrokenTransfer extends BaggageLogisticsLayer {
    override update(log:BaggageLogistics, alpha:number, distance:number, time:number) {
      super.update(log,alpha,distance,log.bag(3410) ? time+CONFIG.dt : time);
      const m = new T.Matrix4();
      this.group.traverseVisible(obj => {
        const mesh = obj as T.InstancedMesh;
        if (!mesh.userData.caseIds?.includes(3410)) return;
        mesh.getMatrixAt(0,m);
        m.multiply(new T.Matrix4().makeRotationZ(Math.PI)).scale(new T.Vector3(.86,.86,.86));
        m.elements[13] -= .08;
        mesh.setMatrixAt(0,m);
      });
    }
  }
  const broken = handoffChecks(t,models,new BrokenTransfer(models));
  expect(broken.filter(f=>f.severity==='fail').map(f=>f.check)).toEqual([
    'One visible receipt','Case identity and picking','Case scale and direction','Exit, step and belt travel',
  ]);
},20000);

it('rejects a suitcase lowered through the end of the desk before its wheels clear the slat', () => {
  class EarlyDescent extends BaggageLogisticsLayer {
    override update(log:BaggageLogistics, alpha:number, distance:number, time:number) {
      super.update(log,alpha,distance,time);
      const item = log.bag(2);
      if (!item || time-item.sortStartAt < .5) return;
      const mesh = this.group.getObjectByName('logistics-interior-bags-'+checkedStyle(item.id)) as T.InstancedMesh;
      if (!mesh?.count) return;
      const m = new T.Matrix4();
      mesh.getMatrixAt(0,m);
      m.elements[13] -= .04;
      mesh.setMatrixAt(0,m);
    }
  }
  const hit = handoffChecks(t,models,new EarlyDescent(models)).find(f=>f.check==='Final slat and rollers');
  expect(hit?.severity).toBe('fail');
  expect((hit?.value as number[])[0]).toBeLessThan(-35);
},20000);

it('detects a second tag too close behind the leading case on the same belt', () => {
  const source = models.get(MODEL_OF.desk!)!.geometry;
  expect(partyClearance(models,source).severity).toBe('pass');
  expect(partyClearance(models,source,.95).severity).toBe('fail');
},20000);

it('fits every reader and scanner, and detects the uncut housing at its original tread height', () => {
  const group = buildBaggageHalls(t.baggageLogistics.network,models);
  expect(screeningChecks(t,models,group).filter(f=>f.severity!=='pass')).toEqual([]);
  const mesh = group.getObjectByName('bhs-prop-'+scanner) as T.InstancedMesh;
  const original = models.get(scanner)!.geometry;
  expect(mesh.geometry).not.toBe(original);
  mesh.geometry = original;
  const failed = screeningChecks(t,models,group).filter(f=>f.severity==='fail');
  expect(failed.map(f=>f.check)).toEqual(['Screening tunnel','Scanner tread']);
},30000);
