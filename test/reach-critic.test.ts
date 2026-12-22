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
