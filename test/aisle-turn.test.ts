import { expect,it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { TREAD } from '../src/render/models/crew-step.ts';
import { LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { caseMargin } from '../tools/visual/exit-spacing-critic.ts';
import { critiqueTransfers, stepDepth, transferFrames, transferTrials } from '../tools/visual/transfer-critic.ts';

it('finds a sliding planted shoe, a hand snap, a lost sample and an unsupported leg',()=>{
  const trial = transferTrials().find(q=>q.inbound && q.actor==='spectator-d086fe')!;
  const frames=transferFrames(trial);
  expect(frames.length).toBeGreaterThan(20);
  const run=()=>critiqueTransfers([{trial,frames}]);
  const check=(name:string)=>run().findings.find(f=>f.check===name)!.severity;
  expect(run().summary.fail).toBe(0);
  const f=frames[5];
  f.hands[0].z+=.22;
  expect(check('Hand and shoe speed')).toBe('fail');
  expect(check('Hand and shoe smoothness')).toBe('fail');
  for (const v of f.sole) v.point.x+=.058;
  expect(check('Planted shoe movement')).toBe('fail');
  for (const v of f.sole) v.distance=.015;
  expect(check('Sole contact')).toBe('fail');
  f.sole[0].point.y=-.006;
  expect(check('Floor and step penetration')).toBe('fail');
  f.hands[1].x=NaN;
  expect(run().summary.unavailable).toBeGreaterThan(0);
  expect(critiqueTransfers([]).summary.unavailable).toBeGreaterThan(0);
});

it('tests the material of each moving rail, leaving the air between them free',()=>{
  const step={ home:0,x:0,edge:0,back:0 }, y=TREAD.rise;
  const depth=(x:number,below:number,z:number)=>stepDepth(new Vector3(x,y-below,z),step);
  expect(depth(0,0,.05)).toBe(0);
  expect(depth(0,.009,.06)).toBeCloseTo(.009,6);
  expect(depth(TREAD.runner,.026,.17)).toBeGreaterThan(.005);
  expect(depth(-TREAD.runner,.033,-.05)).toBeGreaterThan(.008);
  expect(depth(0,.029,.17)).toBe(0);
});

it('keeps 9H clear of 9G’s roller after it leaves the shared locker',()=>{
  const type=AIRCRAFT.B77W, visit={ rotation:{type:type.id,paxIn:type.seats},deplaned:0 } as Visit;
  const shoes=new Box3(new Vector3(-.261,0,.288),new Vector3(.259,.57,.555));
  const bag=new Box3(new Vector3(-.249,0,-.528),new Vector3(.099,.55,-.302));
  let serial=0, count=0;
  for (let seed=0;seed<16;seed++) {
    const landing=new LandingCabin(visit,1,{due:80,seconds:1.5},new Rng(seed),()=>1,()=>++serial);
    const [a,b]=['9G','9H'].map(seat=>landing.parties.find(p=>p.travellers[0].route.seat.label===seat)!.travellers[0]);
    if (!a.bagTime) continue;
    expect(caseMargin(a,b,shoes,bag)).toBeGreaterThan(.05);
    const early={...b,freeAt:a.freeAt+1.0577+b.bagTime};
    expect(caseMargin(a,early,shoes,bag)).toBeLessThan(-.5);
    count++;
  }
  expect(count).toBeGreaterThan(3);
});
