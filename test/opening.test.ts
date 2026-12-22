import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { overheads } from '../src/shared/cabin-overheads.ts';
import { CONFIG, OPENING } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { readOpening } from '../src/sim/opening.ts';
import { Sim } from '../src/sim/sim.ts';
import { WEATHER_PRESETS } from '../src/sim/weather.ts';
import { writeOpening } from '../tools/startup/encode.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('continues the prepared morning exactly like a fresh run, including arrivals and weather changes', () => {
  const { seconds, roads } = CONFIG.warmUp;
  const fresh = new Sim(loadLayoutFromDisk(), {
    seed: OPENING.seed, startTime: OPENING.time - seconds, roads: true, people: true,
    weather: WEATHER_PRESETS.find(p => p.id === OPENING.weather)!.weather,
  });
  fresh.warmUp(seconds, roads);
  const bytes = writeOpening(fresh);
  expect(() => readOpening(Uint8Array.from(bytes.subarray(0, 16)).buffer)).toThrow();
  const restored = readOpening(Uint8Array.from(bytes).buffer);
  expect(restored.time).toBe(fresh.time);
  expect(restored.checksum()).toBe(fresh.checksum());
  expect(restored.airside.tower.plan).toBe(fresh.airside.tower.plan);
  let checked = 0, forward = 0, aft = 0, yields = 0;
  const terminal = restored.terminals!;
  const paving = terminal.plan.paving;
  expect(paving.index).toBeDefined();
  for (const { pts } of fresh.layout.roads.edges.slice(0, 100)) {
    expect(paving.heights(pts[0], pts[1])).toEqual(fresh.terminals!.plan.paving.heights(pts[0], pts[1]));
  }
  for (const { type, visit } of restored.airside.aircraft) {
    expect(type).toBe(AIRCRAFT[type.id]);
    const cabin = cabinOf(type);
    const arrivals = terminal.inboundCabins.get(visit)?.parties.flatMap(p => p.travellers) ?? [];
    const flight = terminal.outboundCabins.get(visit);
    const departures = flight?.passengers ?? [];
    expect(new Set(departures.map(p => p.route.seat)).size).toBe(departures.length);
    // Measure the actual sequence across the bridge. Ignore people placed
    // directly in seats on startup and the order chosen by a family.
    const crossed = departures.filter(p => p.atRow !== -Infinity && p.party.person < 0);
    expect(flight?.entered.map(p => p.route.seat.label) ?? []).toEqual(crossed.map(p => p.route.seat.label));
    const singles = crossed.filter(p => p.party.size === 1);
    for (let i = 1; i < singles.length; i++) {
      const jump = singles[i].route.seat.row - singles[i - 1].route.seat.row;
      if (jump > 1) aft++;
      if (jump < -1) forward++;
    }
    for (const passenger of departures) yields += passenger.yields?.length ?? 0;
    for (const { route: { seat } } of [...arrivals, ...departures]) {
      expect(overheads(cabin, seat.deck).bySeat.has(seat)).toBe(true);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(0);
  expect(forward).toBeGreaterThan(0);
  expect(aft).toBeGreaterThan(0);
  expect(yields).toBeGreaterThan(0);
  for (let i = 0; i < 300; i++) {
    for (const run of [fresh, restored]) {
      if (i === 120) run.setWeather(WEATHER_PRESETS[2].weather);
      run.step();
    }
    expect(restored.airside.tower.notBefore).toBe(fresh.airside.tower.notBefore);
    expect(restored.checksum(), 'step ' + i).toBe(fresh.checksum());
  }
});
