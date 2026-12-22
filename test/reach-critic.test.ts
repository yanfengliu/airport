import { expect, it } from 'vitest';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { critiqueReach } from '../tools/visual/reach-critic.ts';

function replay() {
  const make = (hidden:boolean) => ({
    camera:{ anchor:{} },
    frames:[0,200,400,600].map((ms,index) => {
      const isolated = { body:72000, head:9600, hands:[900,600] as [number,number], bag:12000 };
      const visible = { ...isolated };
      if (hidden) visible.hands=[0,0];
      return { ms, index, row:{ '9G':{ bin:ms/1000,serial:14,member:1 } },
        reach:{ '9G':{ visible, isolated, key:carryOnKey(14,1), phase:.4+index/10, casePresent:true } } };
    }),
  });
  return {
    viewport:{ width:1920,height:1080 }, reachMasks:true, target:'9G', views:{ seat:make(true), aisle:make(false) },
  };
}

it('flags foreground obstructions left undetected by projection alone and credits a second camera', () => {
  const m=replay();
  const seen=critiqueReach(m);
  expect(seen.summary.fail).toBe(0);
  expect(seen.findings.filter(f=>f.severity==='warn')).toMatchObject([{check:'Visible lift',location:'seat 9G at 0 s'}]);
  for (const f of m.views.aisle.frames) f.reach['9G'].visible.bag=120;
  expect(critiqueReach(m).findings.filter(f=>f.severity==='fail')).toMatchObject([{check:'Coverage across angles'}]);
});

it('reports a hidden hand even when a case and its owner fill the frame', () => {
  const m=replay();
  for (const v of Object.values(m.views)) {
    for (const [i,f] of v.frames.entries()) {
      const sample = f.reach['9G'];
      if (i<2) continue;
      sample.phase=.87;
      sample.visible.hands=[0,0];
    }
  }
  expect(critiqueReach(m).findings.filter(f=>f.severity==='fail')).toMatchObject([
    {check:'Coverage across angles', location:'9G lid at 0.4 s'},
  ]);
});

it('identifies a missing frame, a substituted person, incorrect areas and unsampled footage', () => {
  const m=replay();
  const [a,b,c,d]=m.views.aisle.frames;
  Reflect.deleteProperty(a,'reach');
  b.reach['9G'].key=carryOnKey(14,2);
  c.reach['9G'].isolated.hands[1]=Number.NaN;
  d.reach['9G'].visible.head=d.reach['9G'].visible.body+12;
  expect(critiqueReach(m).findings).toContainEqual(expect.objectContaining({
    check:'Identity masks',severity:'fail',value:'0 valid, 4 missing or invalid',
  }));
  m.reachMasks=false;
  expect(critiqueReach(m).summary.unavailable).toBe(1);
});

it('tracks a one-pixel signed residual without crediting an absent case or allowing drift in the mask', () => {
  const m = replay(), f = m.views.aisle.frames[0].reach['9G'];
  f.casePresent = false;
  f.visible.bag = f.isolated.bag = 0;
  Object.assign(f.visible, {residual:1});
  const report = critiqueReach(m);
  expect(report.findings.find(f => f.check==='Coverage across angles')).toMatchObject({ severity:'warn', value:'3/4 samples' });
  const invalid = () => critiqueReach(m).findings.some(x=>x.check==='Identity masks' && x.severity==='fail');
  expect(invalid()).toBe(false);
  f.visible.bag = 1;
  expect(invalid()).toBe(true);
  f.visible.bag = 0;
  Object.assign(f.visible, {residual:3});
  expect(invalid()).toBe(true);
});
