import {expect,it} from 'vitest';
import {Matrix4,Vector3} from 'three';
import {loadModelsFromDisk} from './helpers/models.ts';
import {loadLayoutFromDisk} from './helpers/layout.ts';
import {Sim} from '../src/sim/sim.ts';
import {checkedStyle, CHECKED_STYLES, LuggageBatches, walkingGeometry} from '../src/render/models/luggage.ts';
import {placeTravelBag} from '../src/render/dynamic/travel-bag.ts';
import {claimPalm} from '../src/render/models/claim-motion.ts';
import {placement} from '../src/render/models/library.ts';

it('retains the incoming receipt at bag drop and clears it when a party slot is recycled',()=>{
  const sim=new Sim(loadLayoutFromDisk(),{seed:7,startTime:28800,people:true}),terminal=sim.terminals!;
  const visit=[...sim.airside.book.visits.values()].find(v=>terminal.plan.checkin.has(v.rotation.airline))!;
  const desk=terminal.plan.checkin.get(visit.rotation.airline)![0],way=terminal.plan.places.find(p=>p.kind==='curb')!;
  terminal['enterAt'](visit,2,2,way,desk);
  const [person,ids]=[...terminal.people.departureCases.entries()].at(-1)!;
  expect(ids).toHaveLength(2);expect(new Set(ids).size).toBe(2);
  terminal['onServed'](person,terminal['queueAt'](desk),0);
  expect(terminal.recentCheckinCases().slice(-2).map(c=>c.id)).toEqual(ids);
  expect(terminal.people.departureCases.has(person)).toBe(false);
  terminal['enterAt'](visit,1,1,way,desk);
  const [slot,stored]=[...terminal.people.departureCases.entries()].at(-1)!;
  expect(stored[0]).toBeGreaterThan(ids[1]);
  terminal.people.remove(slot);
  expect(terminal.people.departureCases.has(slot)).toBe(false);
});

it('holds every authored travel grip in the posed palm and keeps the lowest vertex above the floor',()=>{
  const models=loadModelsFromDisk([...CHECKED_STYLES,'pilot-flight-case','traveller-92f20c','neighborhood-child-8cc5ac']);
  const v=new Vector3(),matrix=new Matrix4();
  for(const actorId of ['traveller-92f20c','neighborhood-child-8cc5ac']){
  const actor=models.get(actorId)!;
  for(const id of [...CHECKED_STYLES,'pilot-flight-case']){
    const model=models.get(id)!,xyz=walkingGeometry(model).getAttribute('position');
    for(const frame of Array.from({length:actor.info.poses!.walk[1]},(_,k)=>k)){
      const out=placeTravelBag(matrix,models,id,actor,frame,1,3,2,.6,.7,2,2,.6,true,false);
      const grip=new Vector3(...model.info.grip!);
      if(model.info.pull)grip[model.info.pull.axis]+=model.info.pull.travel;
      grip.applyMatrix4(out);
      const palm=claimPalm(actor,frame,1,new Vector3()).applyMatrix4(placement(new Matrix4(),3,2,.6,.7));
      expect(grip.distanceTo(palm),actorId+' holding '+id).toBeLessThan(.002);
      let min=Infinity;for(let i=0;i<xyz.count;i++)min=Math.min(min,v.fromBufferAttribute(xyz,i).applyMatrix4(out).y);
      expect(min,id).toBeGreaterThanOrEqual(.598);
    }
  }
  }
});

it('retains receipt-to-mesh identity across a draw reorder and capacity growth',()=>{
  const models=loadModelsFromDisk(CHECKED_STYLES),renderer=new LuggageBatches(models,'sample',1);
  const matrix=new Matrix4(),ids=Array.from({length:80},(_,i)=>i+1);
  for(const keys of [ids,[...ids].reverse(),ids.slice(0,5)]){
    renderer.begin();for(const id of keys)renderer.add(id,matrix);renderer.end();
    const drawn=renderer.group.children.flatMap(mesh=>mesh.userData.caseIds.map((id:number)=>{
      expect(mesh.userData.modelId).toBe(checkedStyle(id));return id;
    }));
    expect(drawn.sort((a,b)=>a-b)).toEqual([...keys].sort((a,b)=>a-b));
  }
});
