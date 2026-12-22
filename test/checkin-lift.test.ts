import { expect, it } from 'vitest';
import { loadAt, loadingAge, sinceSetDown } from '../src/sim/terminal/checkin-load.ts';
import { heldDuringLoad, loadingIndex } from '../src/render/dynamic/checkin-lift.ts';
import { CHECKIN_DESK } from '../src/render/dynamic/checkin-case.ts';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { assessService, observeService } from '../tools/visual/induction-critic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('moves each receipt from a carrier to the scale exactly once in small and large parties', () => {
  for(const size of [1,2,3,4])for(let count=1;count<=size+Number(size>=3);count++) {
    const ids=Array.from({length:count},(_,i)=>708+i);
    const job=loadAt(-6,1,1.4,9,2,ids,0,(10+9*count)*.7,size);
    let faults=0;
    const observed=ids.map(()=>new Set<number>());
    for(let f=0;f<job.release*60;f++) {
      const owners=ids.map(()=>0);
      const t=f/60;
      for(let k=0;k<size;k++) {
        const i=loadingIndex(job,k,t);
        if(!heldDuringLoad(job,k,i,t))continue;
        observed[i].add(k);
        owners[i]++;
      }
      if(count>size && sinceSetDown(job,1,t)<-2.88)owners[1]++;
      for(let i=0;i<count;i++) {
        const onScale=loadingAge(job,i,t)>=0;
        if(owners[i]+Number(onScale)!==1)faults++;
      }
    }
    expect(faults,'party '+size+', cases '+count).toBe(0);
    for(const [i,seen] of observed.entries()) {
      const member=i-(count>size && i>0 ? 1 : 0);
      expect([...seen]).toEqual(member>=2?[member,1]:[member]);
    }
  }
});

it('sees a missed hand, duplicate bag, arm jump, wrong glance or a traveller walking through the group',()=>{
  const models=loadModelsFromDisk([...TRAVELLERS.map(([key])=>key),CHILD,CHECKIN_DESK,...CHECKED_STYLES]);
  const ids=[3083,3084,3085];
  const sample=observeService(models,ids,30,true);
  const faults=(changes:Partial<typeof sample>)=>assessService({...sample,...changes},ids,'G')
    .filter(f=>f.severity==='fail').map(f=>f.check);
  expect(faults({})).toEqual([]);
  expect(faults({missing:1})).toEqual(['Receipt ownership']);
  expect(faults({duplicates:1})).toEqual(['Receipt ownership']);
  expect(faults({handoverGap:.08})).toEqual(['Handover']);
  expect(faults({separation:.002})).toEqual(['Handover']);
  expect(faults({gap:.17})).toEqual(['Weight in the hands']);
  expect(faults({wristSpeed:5.23})).toEqual(['Arm motion']);
  expect(faults({recognition:0})).toEqual(['Look towards the child']);
  expect(faults({boxHits:new Map([['2/3',{at:16,last:16.2,count:2}]])})).toEqual(['Cases and bodies']);
},30000);
