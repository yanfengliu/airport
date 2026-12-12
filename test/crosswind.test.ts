// Compare the air velocity implied by the actual movement, step by step, with the nose.
// Include both plans and an arrival forced to go around, which must keep correcting for drift.
import { describe, expect, it } from 'vitest';
import { describeAircraft } from '../src/app/inspect.ts';
import { opsSnapshot } from '../src/app/ops-source.ts';
import { FLARE_DISTANCE } from '../src/sim/airside/flight.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { CLEAR_WEST, SurfaceWind, WEATHER_PRESETS, magneticBearing } from '../src/sim/weather.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const weather = (id: string) => WEATHER_PRESETS.find((p) => p.id === id)!.weather;
const radians = Math.PI / 180;

describe('wind over the field', () => {
  it('turns across north the short way, can change again while turning, and follows only simulation time', () => {
    const wind = new SurfaceWind();
    const from = (t: number) => magneticBearing(wind.at(t).direction - Math.PI);
    wind.set({ ...CLEAR_WEST, windFrom: 350 }, 0, true);
    wind.set({ ...CLEAR_WEST, windFrom: 10 }, 0, false);
    const half = CONFIG.weather.windChange / 2;
    expect(from(0)).toBeCloseTo(350);
    expect(Math.cos(from(half) * radians)).toBeCloseTo(1);
    const midway = wind.at(half);
    wind.set(weather('fog'), half, false);
    expect(wind.at(half)).toEqual(midway);
    expect(wind.at(half * 2).knots).toBeCloseTo(9);
    expect(from(half * 3)).toBeCloseTo(270);
    expect(wind.at(half * 3).knots).toBe(4);
  });

  it('changes the heading of an aircraft already on final without a jump or a change of runway', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600 });
    sim.run(300);
    const a = sim.airside.aircraft.find((p) => p.phase === 'approach' && p.distance > 3000)!;
    const before = a.heading;
    const track = a.track;
    sim.setWeather(weather('storm'));
    expect(opsSnapshot(sim).weather.windKnots).toBe(14);
    for (let t = 0; t < CONFIG.weather.windChange; t += CONFIG.dt) {
      sim.step();
      expect(a.track).toBe(track);
      expect(Math.abs(a.heading - a.pheading)).toBeLessThan(5 * radians * CONFIG.dt);
    }
    expect(Math.abs(a.heading - before)).toBeGreaterThan(3 * radians);
    expect(opsSnapshot(sim).weather.windKnots).toBe(24);
    expect(opsSnapshot(sim).weather.windFrom).toBeCloseTo(150);
  });
});

for (const id of ['clear', 'storm']) {
  it(`flies along the runway line, nose into the wind in the air and straight on the wheels (${id})`, () => {
    const w = weather(id);
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, weather: w });
    const { tower, net } = sim.airside;
    const mayLand = tower.mayLand.bind(tower);
    let sent = -1;
    tower.mayLand = (aircraft, end) => {
      if (sent < 0) sent = aircraft;
      return sent !== aircraft && mayLand(aircraft, end);
    };

    // The mapped 28s run at 297.9° true. The panel gives 284° for their magnetic track.
    const fromTrue = (w.windFrom + 14) * radians;
    const east = -w.windKnots * (1852 / 3600) * Math.sin(fromTrue);
    const north = -w.windKnots * (1852 / 3600) * Math.cos(fromTrue);
    let landed = 0, rolls = 0, climbing = 0, missed = 0, easing = 0;
    let turn = 0, onWheels = 0, offLine = 0, drift = 0;
    const approaches = new Set<string>();
    for (let step = 0; step < 1800 / CONFIG.dt; step += 1) {
      sim.step();
      for (const a of sim.airside.aircraft) {
        if (!['approach', 'landing', 'goAround', 'takeoff', 'climb'].includes(a.phase)) continue;
        const end = net.runwayEnds.get(a.runwayEnd)!;
        const across = (x: number, y: number) => Math.abs((x - end.end.x) * end.uy - (y - end.end.y) * end.ux);
        offLine = Math.max(offLine, across(a.x, a.y));
        turn = Math.max(turn, Math.abs(a.heading - a.pheading) / CONFIG.dt);
        if (a.phase === 'landing' || a.phase === 'takeoff' || a.alt === 0) {
          onWheels = Math.max(onWheels, Math.abs(a.heading - end.heading));
          if (a.visit.landedAt === sim.time) landed += 1;
          if (a.visit.airborneAt === sim.time) rolls += 1;
          continue;
        }
        if (a.phase === 'approach' && a.distance < FLARE_DISTANCE) {
          if (a.distance < FLARE_DISTANCE * 0.5 && Math.abs(a.heading - a.track) < radians * 4) easing += 1;
          continue;
        }
        if (a.phase === 'climb' && sim.time < a.visit.airborneAt + CONFIG.weather.crabAfterLiftOff) continue;
        // Resolve the measured velocity relative to the air across the fuselage. In a
        // steady crab this should vanish, even as the aircraft speeds up or slows down.
        const vx = (a.x - a.px) / CONFIG.dt - east;
        const vy = (a.y - a.py) / CONFIG.dt - north;
        drift = Math.max(drift, Math.abs(vx * Math.sin(a.heading) - vy * Math.cos(a.heading)));
        if (a.phase === 'goAround' || a.phase === 'climb') {
          const ahead = a.plannedPath(net).at(-1)!;
          offLine = Math.max(offLine, across(ahead.x, ahead.y));
          if (a.phase === 'goAround') missed += 1;
          else climbing += 1;
        }
        if (a.phase !== 'approach' || approaches.has(a.runwayEnd) || a.distance > 1000) continue;
        approaches.add(a.runwayEnd);
        const path = a.plannedPath(net);
        const touch = end.end.displaced + CONFIG.approach.touchdownBeyondThreshold;
        expect(path.some((p) => Math.hypot(p.x - end.end.x - end.ux * touch, p.y - end.end.y - end.uy * touch) < 0.01 && p.h < 1)).toBe(true);
        const card = Object.fromEntries(describeAircraft(sim, a, false).rows);
        expect(card.Crosswind).toBe(id === 'storm' ? '17 kt from the left' : '1 kt from the right');
        expect(card['Heading / track']).toMatch(id === 'storm' ? /^18[78]° \/ 194°$/ : /^28[45]° \/ 284°$/);
      }
    }
    expect([...approaches].sort()).toEqual([...tower.plan.arrivals].sort());
    expect(landed).toBeGreaterThan(5);
    expect(rolls).toBeGreaterThan(2);
    expect(Math.min(climbing, missed, easing)).toBeGreaterThan(10);
    expect(offLine).toBeLessThan(1e-6);
    expect(drift).toBeLessThan(1e-6);
    expect(onWheels).toBeLessThan(1e-9);
    expect(turn).toBeLessThan(4 * radians);
  });
}
