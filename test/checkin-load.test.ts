import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { floorHintForEntity } from '../src/sim/planned-path.ts';
import { Sim } from '../src/sim/sim.ts';
import { acceptedAge, loadAt, loadingAge, onTakeaway, scaleAge, sinceSetDown, type DeskReceipt } from '../src/sim/terminal/checkin-load.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const {deskBeltSeconds:duration, deskTagSeconds:interval}=CONFIG.baggageLogistics;

it('weighs each case before giving the group to the clerk, even on the fastest recheck', () => {
  for (const n of [1,2,3,4,5]) {
    const ids=Array.from({length:n}, (_,i)=>708+i);
    const job=loadAt(0,0,.1,1,2,ids,25,(10+9*n)*.7+25);
    expect(job.period).toBeGreaterThanOrEqual(6.3);
    expect(job.release%CONFIG.dt).toBe(0);
    const handoff:DeskReceipt[]=ids.map((id,index)=>({
      id,index,count:n,at:job.release+interval*index,place:job.place,server:job.server,
    }));
    for (const [i,item] of handoff.entries()) {
      const setDown=-sinceSetDown(job,i,0);
      expect(setDown).toBeGreaterThan(28);
      expect(loadingAge(job,i,setDown-.001)).toBe(-1);
      expect(loadingAge(job,i,setDown)).toBeCloseTo(scaleAge,7);
      // The simulation ticks up to half a second before the display
      // reaches the release. Identity and position must not jump.
      const last=loadingAge(job,i,job.release-CONFIG.dt);
      expect(acceptedAge(item,job.release-CONFIG.dt)).toBeCloseTo(last,7);
      expect(acceptedAge(item,job.release)).toBeCloseTo(last,7);
      expect(onTakeaway(item,job.release)).toBe(true);
      expect(onTakeaway(item,job.release-.01)).toBe(false);
      expect(acceptedAge(item,item.at+duration)).toBe(-1);
      expect(onTakeaway(item,item.at+duration)).toBe(false);
    }
    for (const rate of [30,60,120]) {
      let backward=0, tooClose=0;
      const last: number[]=ids.map(()=>-1);
      for (let frame=0; frame<rate*(job.release-25+duration+interval*(n-1)+1); frame++) {
        const time=25+frame/rate;
        let previous=Infinity;
        for (const [i,item] of handoff.entries()) {
          const age=time<job.release ? loadingAge(job,i,time) : acceptedAge(item,time);
          if (age<0) continue;
          if (age<last[i]-1e-8) backward++;
          if (previous-age<interval-1e-8) tooClose++;
          previous=last[i]=age;
        }
      }
      expect({backward,tooClose}).toEqual({backward:0,tooClose:0});
    }
  }
});

it('keeps a rechecked case on Arrivals, including a later tag in the same batch', () => {
  const sim=new Sim(loadLayoutFromDisk(),{seed:7,startTime:30600,people:true,roads:false});
  const t=sim.terminals!;
  const desk=t.plan.recheck.find(r=>r.area==='G')!;
  const cases=[0,1,2].map(index=>({id:3e8+index,index,count:3,at:sim.time+index*interval,place:desk.id,server:0}));
  const checkin=t.plan.places.find(p=>p.kind==='checkin'&&p.floor!==desk.floor)!;
  cases.push({...cases[0],id:3e8+9,place:checkin.id});
  t.recentCheckinCases=()=>cases;
  for (const {id,place} of cases)
    expect(floorHintForEntity(sim,{kind:'bag',id})).toBe(place===desk.id ? 'arrivals' : 'departures');
},30000);
