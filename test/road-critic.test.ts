import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { RoadNet } from '../src/sim/roads/net.ts';
import { VehiclePoser, type Pose } from '../src/sim/roads/pose.ts';
import { RoadTraffic, type Vehicle } from '../src/sim/roads/traffic.ts';
import { roadEncounter, RoadAudit } from '../tools/visual/road-critic.ts';
import { RoadShells } from '../tools/visual/road-shell.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { drawnInside, park, place } from './helpers/road-scenes.ts';

const { roads } = loadLayoutFromDisk();
const net = new RoadNet(roads);
const onRoad = () => ({ net, roads, traffic: new RoadTraffic(net), poser: new VehiclePoser(net), link: (id: number) => id });

function advance(on: ReturnType<typeof onRoad>, seconds: number, from = 0) {
  const frame = new VehiclePoser(net);
  for (let time = from + CONFIG.dt; time <= from + seconds; time += CONFIG.dt) {
    on.traffic.step(CONFIG.dt, time);
    for (let i = 1; i <= 5; i++) {
      frame.pose = (v, _share, p) => on.poser.pose(v, i / 5, p);
      expect(drawnInside(on.traffic.vehicles, frame).length).toBe(0);
    }
  }
  expect(on.traffic.stats.missedTurns).toBe(0);
}

describe('two lanes feeding one right turn onto Capuchino Drive', () => {
  it('keeps both drivers behind a standing queue then lets both through when the exit clears', () => {
    const on = onRoad();
    const stopped = park(place(on, 'suv', [200, 1452], 0, 5, 0));
    stopped.trail.push(2320);
    stopped.trailLanes.push(2);
    stopped.trailEntered.push(2);
    const a = place(on, 'suv', [2320, 200, 1452], 1, 26, 3);
    const b = place(on, 'suv', [2320, 200, 1452], 2, 24, 3);
    advance(on, 12);
    expect([a.link, b.link]).toEqual([2320, 2320]);
    stopped.stoppedUntil = -1;
    advance(on, 20, 12);
    expect([a.link, b.link]).not.toContain(2320);
  });
});

describe('the road critic', () => {
  const shells = new RoadShells();
  const posed = (entries: Map<Vehicle, Pose>) => ({
    pose(v: Vehicle, _share: number, p: Pose) { return Object.assign(p, entries.get(v)); },
  });

  it.each(['crossing', 'convergence'] as const)('matches the independent body probe for the %s encounter', kind => {
    const { clear, audit } = roadEncounter(net, shells, kind);
    expect(clear).toBe(true);
    expect(audit.steps).toBeGreaterThan(30);
    expect(audit.invalid).toBe(0);
    const on = onRoad();
    if (kind === 'crossing') {
      place(on, 'car', [1647, 2215, 1920], 1, 0, 4);
      place(on, 'suv', [1750, 2304, 1030], 1, 0, 4);
    } else {
      place(on, 'suv', [2320, 200, 1452], 1, 36, 4);
      place(on, 'suv', [2320, 200, 1452], 2, 34, 4);
    }
    const times: number[] = [];
    let active = false;
    for (let time = CONFIG.dt; time <= 14; time += CONFIG.dt) {
      on.traffic.step(CONFIG.dt, time);
      const touching = drawnInside(on.traffic.vehicles, on.poser).length > 0;
      if (touching && !active) times.push(time);
      active = touching;
    }
    expect(audit.events.map(e => e.time)).toEqual(times);
  });

  it('distinguishes the actual truck trailer from a vehicle on a different deck', () => {
    const on = onRoad(), audit = new RoadAudit(shells);
    const truck = place(on, 'truck', [1647, 2215], 1, 4, 0);
    const car = place(on, 'car', [1750, 2304], 1, 0, 0);
    const p = { x: -4, y: 0.5, z: 0, heading: Math.PI / 2 };
    const subject = posed(new Map([[truck, { x: 0, y: 0, z: 0, heading: 0 }], [car, p]]));
    audit.frame([truck, car], subject, 0);
    audit.frame([car, truck], subject, CONFIG.dt);
    p.y = 50;
    audit.frame([truck, car], subject, 2 * CONFIG.dt);
    p.y = 0.5;
    p.z = 8;
    audit.frame([truck, car], subject, 3 * CONFIG.dt);
    p.y = 50;
    audit.frame([truck, car], subject, 4 * CONFIG.dt);
    p.z = 2.7;
    p.y = 0.5;
    audit.frame([truck, car], subject, 5 * CONFIG.dt);
    expect(audit.events).toHaveLength(3);
    expect(audit.events[0]).toMatchObject({ near: true, far: true, separated: false, end: CONFIG.dt });
    expect(audit.events[1]).toMatchObject({ near: false, far: false, separated: true });
    expect(audit.events[2]).toMatchObject({ near: true, far: true, sameLevel: false });
    const report = audit.report('control');
    expect(report.findings.filter(f => f.check.startsWith('Vehicle mesh')).map(f => f.value)).toEqual([1, 1]);
    expect(report.findings.find(f => f.check === 'Rear axle excess travel')?.severity).toBe('fail');
  });

  it('passes steady motion and flags a hard turn and a gap in the recording', () => {
    const on = onRoad(), audit = new RoadAudit(shells);
    const car = place(on, 'car', [1647, 2215], 1, 3, 6);
    const p = { x: 0, y: 0, z: 0, heading: 0 }, subject = posed(new Map([[car, p]]));
    expect(audit.report('empty').summary.unavailable).toBe(1);
    for (let i = 0; i < 4; i++) {
      p.x += 3;
      car.ps = car.s;
      car.s += 3;
      audit.frame([car], subject, i * CONFIG.dt);
    }
    expect(audit.report('steady').findings.every(f => f.severity === 'pass')).toBe(true);
    p.x += 3;
    p.heading = Math.PI / 2;
    audit.frame([car], subject, 4 * CONFIG.dt);
    expect(audit.report('turn').findings.find(f => f.check === 'Rear axle lateral acceleration')?.severity).toBe('fail');
    audit.frame([car], subject, 6 * CONFIG.dt);
    expect(audit.report('gap').summary.unavailable).toBe(1);
  });
});
