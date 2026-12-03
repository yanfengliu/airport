import { InstancedMesh, Matrix4, Vector3, type Group } from 'three';
import { expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { CHECKED_STYLES, checkedStyle, personalStyle } from '../src/render/models/luggage.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('keeps checked receipts, cabin bags and the crew case visible at both camera distances, once per owner', () => {
  const library = loadModelsFromDisk([...CHECKED_STYLES,'pilot-flight-case','business-flyer','flight-attendant']);
  const people = new People(32,[],()=>7.2), layer = new PeopleLayer(64,library);
  const receipts=[1,2,3,6,16,17], expected=new Map<number,string>();
  const add=(role:number,x:number) => {
    const id=people.add(role,FLOOR.landside,x,2,1.45,0,0);
    people.h[id]=people.ph[id]=7.2;
    return id;
  };
  for (const [i,key] of receipts.entries()) {
    const id=add(ROLE.passenger,i*1.5);
    people.departureCases.set(id,[key]); people.luggage[id]=1; expected.set(key,checkedStyle(key));
  }
  for(const [i,role] of [ROLE.passenger,ROLE.crew].entries()) {
    const id=add(role,10+2*i), key=-(people.serial[id]*8+1);
    people.cabinLuggage[id]=1; expected.set(key,personalStyle(key,role===ROLE.crew));
  }
  add(ROLE.passenger,15);
  expect(new Set(expected.values())).toEqual(new Set([...CHECKED_STYLES,'pilot-flight-case']));
  const instances=(name:string)=>(layer.group.getObjectByName(name+'-batches') as Group).children as InstancedMesh[];
  for(const camera of [50,650,50]) {
    layer.update(people,1,camera,3,2);
    const near=camera<100, meshes=instances(near?'luggage':'luggage-far');
    expect(instances(near?'luggage-far':'luggage').every(m=>m.count===0)).toBe(true);
    const drawn=new Map<number,string>(), signatures=new Set<string>(), at=new Matrix4();
    for(const mesh of meshes) {
      const ids=mesh.userData.caseIds as number[];
      expect(ids).toHaveLength(mesh.count);
      for (const [i,key] of ids.entries()) {
        expect(drawn.has(key)).toBe(false);
        drawn.set(key,mesh.userData.modelId);
        mesh.getMatrixAt(i,at);
        const pos=new Vector3().setFromMatrixPosition(at), xyz=mesh.geometry.getAttribute('position'), v=new Vector3();
        let low=Infinity;
        for(let k=0;k<xyz.count;k++)low=Math.min(low,v.fromBufferAttribute(xyz,k).applyMatrix4(at).y);
        // Near, in the hand: on its wheels on the floor, or carried off it; far, stood on the floor.
        if(!near || library.get(mesh.userData.modelId)!.info.pull)expect(low).toBeCloseTo(7.2,2);
        else {expect(low).toBeGreaterThan(7.2);expect(low).toBeLessThan(7.7);}
        expect(Math.abs(pos.z+2)).toBeLessThan(.7);
      }
      if (!near && mesh.count) {
        const g=mesh.geometry, triangles=(g.index?.count??g.getAttribute('position').count)/3;
        expect(triangles).toBeLessThanOrEqual(86);
        expect(triangles).toBeLessThan(library.get(mesh.userData.modelId)!.info.triangles/4);
        g.computeBoundingBox();
        signatures.add(g.boundingBox!.getSize(new Vector3()).toArray().map(v=>v.toFixed(2)).join(','));
      }
    }
    expect(drawn).toEqual(expected);
    if (!near) expect(signatures.size).toBe(7);
  }
  // The camera can draw both levels in one frame when only one owner leaves its focus radius.
  people.x[0]=people.px[0]=300;
  layer.update(people,1,50,3,2);
  expect(instances('luggage-far').flatMap(m=>m.userData.caseIds)).toEqual([receipts[0]]);
  expect(instances('luggage').flatMap(m=>m.userData.caseIds).sort((a,b)=>a-b))
    .toEqual([...expected.keys()].filter(key=>key!==receipts[0]).sort((a,b)=>a-b));
  layer.floors[FLOOR.landside]=false;
  layer.update(people,1,650,3,2);
  expect(instances('luggage-far').every(m=>m.count===0)).toBe(true);
});
