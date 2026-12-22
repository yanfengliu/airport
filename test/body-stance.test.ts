import { Box3, Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { CrewSteps } from '../src/render/dynamic/crew-steps.ts';
import { TREAD } from '../src/render/models/crew-step.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { overheads } from '../src/shared/cabin-overheads.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { CONFIG } from '../src/sim/config.ts';
import { bodyTrials, retrievals, sampleBodyMotion } from '../tools/visual/body-samples.ts';
import { critiqueBodyFrames } from '../tools/visual/body-critic.ts';
import { stanceProbe, unsupported } from '../tools/visual/body-stance.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('keeps both slides engaged with the carriage through the full stroke and removes the tread at reset', () => {
  const steps = new CrewSteps(), matrix = new Matrix4();
  for (const back of [.27,.28]) for (const home of [-.21,.21]) for (let i=0;i<=30;i++) {
    steps.begin();
    const edge = back-(back+.035)*i/30;
    steps.add(new Matrix4(), { back, home, x:home-.43, edge });
    const [pad,rail,track] = steps.parts.map(part=>{
      expect(part.count).toBe(1);
      part.getMatrixAt(0,matrix);
      return new Box3().copy(part.geometry.boundingBox!).applyMatrix4(matrix);
    });
    expect(pad.max.y).toBeCloseTo(TREAD.rise,5);
    expect(pad.min.z).toBeCloseTo(edge,5);
    expect(pad.intersectsBox(rail)).toBe(true);
    expect(Math.min(pad.max.z,rail.max.z)-Math.max(pad.min.z,rail.min.z)).toBeGreaterThan(.05);
    expect(rail.intersectsBox(track)).toBe(true);
    expect(track.min.x).toBeLessThan(home);
    expect(track.max.x).toBeGreaterThan(home);
  }
  steps.begin();
  for (const mesh of steps.parts) {
    expect(mesh.count).toBe(0);
    mesh.geometry.dispose();
    mesh.dispose();
  }
  steps.mesh.material.dispose();
});

it('requires a point of support and measures from the footprint, including the space between shoes', () => {
  const centre = { x:0, z:0 };
  const shoe = (x: number) => [-.05,.12].flatMap(z=>[{ x:x-.04, z }, { x:x+.04, z }]);
  expect(unsupported(centre,[])).toBeNaN();
  expect(unsupported(centre,[{ x:.03, z:.04 }])).toBeCloseTo(.05);
  expect(unsupported(centre,[...shoe(-.12),...shoe(.12)])).toBe(0);
  expect(unsupported(centre,shoe(-.12))).toBeCloseTo(.08);
  expect(unsupported({ x:0, z:.18 },[...shoe(-.12),...shoe(.12)])).toBeCloseTo(.06);
  expect(unsupported(centre,[{ x:-.1,z:.1 },{ x:.1,z:.1 },{ x:.05,z:.1 }])).toBeCloseTo(.1);
});

it('detects a sleeve through the skull, hovering, sliding and a floor breach on the actual dressed geometry', () => {
  const id = bodyTrials[0].actor;
  const model = travellerFace(withClaimMotions(loadModelsFromDisk([id]).get(id)!,'adult'));
  const rig = new CabinRig(model);
  const room = cabinOf(AIRCRAFT.A21N);
  const seat = room.seats.find(s=>s.label==='26F')!;
  const { locker } = overheads(room,0).bySeat.get(seat)!;
  const judge = stanceProbe(model,locker,seat.x + CONFIG.turnaround.cabin.rowOffset);
  const sample = () => judge(b=>rig.pose[b],rig.joint(0),rig.joint(3));
  const good = sample();
  expect(good.face).toBe(0);
  expect(good.surface).toBeLessThan(.002);
  expect(good.support).toBeLessThan(.001);
  for (const b of [16,17,20,21]) rig.pose[b].makeTranslation(.12,0,0);
  expect(sample().slide).toBeCloseTo(.12,4);
  for (const b of [16,17,20,21]) rig.pose[b].makeTranslation(0,.085,0);
  expect(sample().support).toBeGreaterThan(.08);
  rig.pose[20].makeTranslation(0,-.08,0);
  expect(sample().surface).toBeGreaterThan(.075);
  rig.pose[9].makeTranslation(new Vector3(0,1.604,0).sub(rig.palms[0]));
  expect(sample().face).toBeGreaterThan(0);
});

it('distinguishes weight transfer from a sustained fall and reports missing measurements', () => {
  const trial = bodyTrials[0], frames = sampleBodyMotion(trial,60,true);
  const run = () => critiqueBodyFrames(trial,frames);
  const measured = run();
  for (const check of ['Seat clearance','Face clearance','Tread and floor penetration','Weight-bearing shoe','Knee path']) {
    expect(measured.find(f=>f.check===check)?.severity,check).toBe('pass');
  }
  for (const f of frames) if (f.stance) f.stance.balance = 0;
  for (let i=91; i<=105; i++) frames[i].stance!.balance = .22;
  const tilt = () => run().find(f=>f.check==='Sustained lean beyond the shoes');
  expect(tilt()?.severity).toBe('pass');
  frames[106].stance!.balance = .22;
  expect(tilt()?.severity).toBe('fail');
  frames[103].stance!.balance = NaN;
  expect(tilt()?.severity).toBe('unavailable');
});

it.each([{ ...bodyTrials[2], seat:'26C' }, retrievals[0]])(
  'grounds the short $seat passenger through $name, including the approach and withdrawal of the runners',
  trial => {
    const frames = sampleBodyMotion(trial,60,true);
    const checks = critiqueBodyFrames(trial,frames);
    expect(checks.filter(f=>f.severity==='fail'||f.severity==='unavailable')).toEqual([]);
    for (const check of ['Case support','Two-hand support','Door contact','Final push','Step runner clearance',
      'Weight-bearing shoe','Tread and floor penetration','Seat clearance','Shoe slide','Face clearance']) {
      expect(checks.find(f=>f.check===check)?.severity,check).toBe('pass');
    }
    const first = frames.findIndex(f=>f.gaps.door!==undefined);
    if (trial.inbound) {
      expect(frames[first].stage).toBe('raise door');
      expect(frames.at(-1)!.phase).toBe(0);
      const broken = frames.slice();
      broken[first+5] = { ...frames[first+5], phase: frames[first+4].phase+.001 };
      expect(critiqueBodyFrames(trial,broken)[0].severity).toBe('unavailable');
    }
    frames[first].stance!.runner = 1;
    expect(critiqueBodyFrames(trial,frames).find(f=>f.check==='Step runner clearance')?.severity).toBe('fail');
  },
);
