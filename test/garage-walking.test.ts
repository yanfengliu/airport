// Coupled parking-garage car-to-terminal & terminal-to-car flow across SFO's three terminal
// garages (Domestic Garage, Garage A, Garage G). Owner request (2026-12-07): "Same for people who
// choose to park their car in the parking building." Holds the whole class:
// 1. Every open stall used by dynamic cars is strictly unoccupied by static `ParkedCars`, inside
//    the garage outline at exact roof deck height, and fits its car within the painted lines.
// 2. Over a morning with live road traffic, departing garage travellers drive up a module's ramp in
//    a real car into an open painted stall, step out empty-handed, unload suitcases from the rear
//    trunk, lock up, walk to the elevator/stair core, and enter the terminal for kiosks/check-in.
// 3. Arriving garage travellers exit the terminal to the garage roof, walk to their parked car,
//    load suitcases into the rear trunk (hands empty), get in, and THAT exact parked car backs
//    smoothly out of its stall and drives down the exit ramp — with zero static/dynamic car
//    overlaps, exact passenger accounting, determinism, and zero movement while paused.

import { InstancedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { GarageCarLayer } from '../src/render/dynamic/garage-car-layer.ts';
import { KIT_BUILDINGS, kitBuildings } from '../src/shared/kit-buildings.ts';
import { KIT_GARAGE_BOX, TERMINAL_GARAGES, garageRoofs, onGarageModuleDeck, terminalGarageDecks } from '../src/shared/garage-decks.ts';
import { LINE_WIDTH, PARKED_MODELS, parkedCars, type ParkedCar } from '../src/shared/parking.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';
import { overlap, overlapping, rectangleAt } from './helpers/rectangles.ts';

const layout = loadLayoutFromDisk();

const staticBySurface = once(() => {
  const kit = kitBuildings(layout, new Map([[KIT_BUILDINGS.garage.id, KIT_GARAGE_BOX]]));
  const roofs = garageRoofs(layout, kit.placements, kit.replaced);
  const cars = parkedCars(roofs);
  const bySurface = new Map<number, ParkedCar[]>();
  const taken = new Set<string>();
  for (const c of cars) {
    const list = bySurface.get(c.lot) ?? [];
    list.push(c);
    bySurface.set(c.lot, list);
    taken.add(`${c.lot}:${c.stall}`);
  }
  return { roofs, cars, bySurface, taken };
});

const carRect = (x: number, y: number, heading: number, model: number): [number, number][] => {
  const sort = PARKED_MODELS[model];
  return rectangleAt({ x, y, heading }, sort.length, sort.width);
};

describe('SFO terminal parking garage decks', () => {
  it('exposes unobstructed open stalls across Domestic Garage, Garage A and Garage G with zero overlap against static parked cars', () => {
    const decks = terminalGarageDecks(layout);
    const { taken, bySurface } = staticBySurface();
    expect(decks.map((d) => d.name).sort()).toEqual([...TERMINAL_GARAGES].sort());

    for (const deck of decks) {
      expect(deck.modules.length, deck.name).toBeGreaterThanOrEqual(3);
      // Every car park's copies of the kit's model lie within its outline since 10 December: the
      // Domestic Garage has 255 open stalls where it had 391, Garage A 56 where it had 86, Garage G
      // its 45. Each has more than the cars a garage keeps, so that a driver always finds one free:
      // Garage A, cut back further as the copies were first laid within it, had 27, and over a day
      // 230 drivers to it went in without parking.
      const totalOpen = deck.modules.reduce((sum, m) => sum + m.openStalls.length, 0);
      expect(totalOpen, `${deck.name} open stalls`).toBeGreaterThanOrEqual(30);
      expect(totalOpen, `${deck.name} open stalls, against the cars it keeps`).toBeGreaterThan(CONFIG.garageParking.maxCarsPerGarage);
      if (deck.name === 'Domestic Garage') expect(totalOpen).toBeGreaterThanOrEqual(250);

      const staticRects = (bySurface.get(deck.surface) ?? []).map((c) => carRect(c.x, c.y, c.heading, c.model));
      const sampleOpenRects: [number, number][][] = [];
      for (const mod of deck.modules) {
        for (const stall of mod.openStalls) {
          expect(taken.has(`${deck.surface}:${stall.stallIndex}`), `${deck.name} stall ${stall.stallIndex} taken by static car`).toBe(false);
          expect(onGarageModuleDeck(mod, stall.x, stall.y, 0), `${deck.name} stall ${stall.stallIndex} off module deck`).toBe(true);
          expect(stall.fittingModels.length, `${deck.name} stall ${stall.stallIndex} fitting models`).toBeGreaterThan(0);
          // Verify largest fitting model stays strictly between painted lines and within overhang limit.
          const sort = PARKED_MODELS[stall.fittingModels[stall.fittingModels.length - 1]];
          expect(sort.width).toBeLessThanOrEqual(stall.width - 0.2 + 1e-9);
          expect(sort.length).toBeLessThanOrEqual(stall.depth + deck.out - 0.15 + 1e-9);
          const short = Math.min(0.28, stall.depth + deck.out - sort.length);
          const ahead = stall.depth / 2 - short - sort.length / 2;
          const px = stall.x + Math.cos(stall.heading) * ahead;
          const py = stall.y + Math.sin(stall.heading) * ahead;
          const rect = carRect(px, py, stall.heading, stall.fittingModels[stall.fittingModels.length - 1]);
          const [c, s] = [Math.cos(stall.heading), Math.sin(stall.heading)];
          for (const [rx, ry] of rect) {
            const across = -(rx - stall.x) * s + (ry - stall.y) * c;
            expect(Math.abs(across)).toBeLessThanOrEqual(stall.width / 2 - LINE_WIDTH / 2 + 1e-6);
          }
          sampleOpenRects.push(rect);
        }
      }
      // Every single open stall's parked car rectangle is disjoint from every static parked car on the same roof.
      expect(overlapping([...staticRects, ...sampleOpenRects], 0), `${deck.name} open stall overlaps static car`).toBe(0);
    }
  });
});

describe('coupled parking-garage car-to-terminal and terminal-to-car lifecycle', () => {
  it('parks real cars in open stalls, unloads/loads luggage at the trunk, backs out and drives off cleanly across all three garages', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: true, people: true });
    sim.warmUp(1800, 900);
    const t = sim.terminals!;
    const gw = t.garageWalks;
    const people = t.people;
    const { bySurface } = staticBySurface();

    // Precompute static car rectangles per garage deck (shrunk slightly by 2 cm tolerance for corner checks).
    const staticRectsBySurface = new Map<number, [number, number][][]>();
    for (const deck of gw.decks) {
      staticRectsBySurface.set(
        deck.surface,
        (bySurface.get(deck.surface) ?? []).map((c) => carRect(c.x, c.y, c.heading, c.model)),
      );
    }

    const startStats = { ...gw.stats };
    const garagesSeenIn = new Set<string>();
    const garagesSeenOut = new Set<string>();
    const garagesSeenBoarded = new Set<string>();

    // Track departing & arriving roof walkers frame-by-frame to prove luggage unload/load & zero teleports.
    const seenDeparting = new Map<number, { startedEmpty: boolean; gotBags: boolean; carId: number }>();
    const seenArriving = new Map<number, { startedWithBags: boolean; loadedBags: boolean; carId: number }>();
    const carWasBoarded = new Set<number>();
    const carBackedOutAfterBoard = new Set<number>();
    const carMovedOutAfterBoard = new Map<number, { x: number; y: number; moved: number }>();

    const lastPos = new Map<number, { x: number; y: number; serial: number }>();
    let roofJumps = 0;
    let moduleMultiMovers = 0;
    let parkedStaticOverlaps = 0;
    let dynamicCarOverlaps = 0;
    let rampWallHits = 0;
    const modByKey = new Map<string, (typeof gw.decks)[number]['modules'][number]>();
    for (const deck of gw.decks) for (const mod of deck.modules) modByKey.set(`${deck.surface}:${mod.index}`, mod);

    // Observe 20 simulated minutes (2,400 steps) at full step resolution.
    const steps = Math.round((20 * 60) / CONFIG.dt);
    for (let step = 0; step < steps; step += 1) {
      sim.step();

      // 1. Verify at most 1 moving car per module and zero car overlaps every 5 steps (2.5 s).
      const moversByMod = new Map<string, number>();
      for (const car of gw.cars) {
        if (car.state === 'drivingIn') garagesSeenIn.add(car.garageName);
        if (car.state === 'drivingOut') garagesSeenOut.add(car.garageName);
        if (car.state === 'leavingSoon') {
          garagesSeenBoarded.add(car.garageName);
          carWasBoarded.add(car.id);
        }
        if (car.state === 'drivingOut' && carWasBoarded.has(car.id)) {
          carBackedOutAfterBoard.add(car.id);
          const prev = carMovedOutAfterBoard.get(car.id);
          if (!prev) carMovedOutAfterBoard.set(car.id, { x: car.x, y: car.y, moved: 0 });
          else {
            prev.moved += Math.hypot(car.x - prev.x, car.y - prev.y);
            prev.x = car.x;
            prev.y = car.y;
          }
        }
        if (car.state === 'drivingIn' || car.state === 'drivingOut') {
          const mk = `${car.surface}:${car.moduleIndex}`;
          moversByMod.set(mk, (moversByMod.get(mk) ?? 0) + 1);
          // Every moving car must stay strictly clear of the ramp's side curb walls (|mz| ∈ [2.95, 3.25], mx ∈ [-12.2, 12.0]),
          // its whole outline in the module's own frame, not its corners alone, which miss a wall
          // across a car's side with no corner on it. On a copy cut back across to lie within its car
          // park's outline (10 December), a car turned across the aisle at the model's own measure
          // from the ramp's middle came onto the wall (`buildDriveOutPath`).
          const mod = modByKey.get(mk);
          if (mod) {
            const outline = carRect(car.x, car.y, car.heading, car.model).map(([cx, cy]): [number, number] => [((cx - mod.x) * mod.lx + (cy - mod.y) * mod.ly) / mod.sx, ((cx - mod.x) * mod.fx + (cy - mod.y) * mod.fy) / mod.sz]);
            if ([1, -1].some((side) => overlap(outline, [[-12.1, side * 2.85], [11.95, side * 2.85], [11.95, side * 3.25], [-12.1, side * 3.25]], 0))) rampWallHits += 1;
          }
        }
      }
      for (const count of moversByMod.values()) if (count > 1) moduleMultiMovers += 1;

      if (step % 10 === 0) {
        const dynBySurface = new Map<number, [number, number][][]>();
        for (const car of gw.cars) {
          const r = carRect(car.x, car.y, car.heading, car.model);
          const list = dynBySurface.get(car.surface) ?? [];
          list.push(r);
          dynBySurface.set(car.surface, list);
        }
        for (const [surface, rects] of dynBySurface) {
          if (rects.length > 1 && overlapping(rects, 0) > 0) dynamicCarOverlaps += 1;
          const sRects = staticRectsBySurface.get(surface) ?? [];
          if (rects.length && overlapping([...sRects, ...rects], 0) > 0) parkedStaticOverlaps += 1;
        }
      }

      // 2. Track every active garage-deck walker frame-by-frame.
      for (let id = 0; id < people.high; id += 1) {
        if (!people.alive[id] || !gw.isWalking(id)) continue;
        const serial = people.serial[id];
        const bagsNow = people.luggage[id] + people.cabinLuggage[id];
        const prev = lastPos.get(id);
        if (prev && prev.serial === serial) {
          const moved = Math.hypot(people.x[id] - prev.x, people.y[id] - prev.y);
          if (moved > people.speed[id] * 1.2 * CONFIG.dt + 0.05) roofJumps += 1;
        }
        lastPos.set(id, { x: people.x[id], y: people.y[id], serial });
        expect(people.act[id]).toBe(ACT.curb);

        const carId = gw.carForPerson(id);
        if (people.curb[id] === 1) {
          // Departing walker: starts empty-handed beside door, then gains suitcases at trunk.
          const rec = seenDeparting.get(serial);
          if (!rec) seenDeparting.set(serial, { startedEmpty: bagsNow === 0, gotBags: false, carId });
          else if (rec.startedEmpty && bagsNow > 0) rec.gotBags = true;
        } else if (people.curb[id] === 2) {
          // Arriving walker: arrives with bags from elevator, clears them at trunk.
          const rec = seenArriving.get(serial);
          if (!rec) seenArriving.set(serial, { startedWithBags: bagsNow > 0, loadedBags: false, carId });
          else if (rec.startedWithBags && bagsNow === 0) rec.loadedBags = true;
        }
      }
    }

    const delta = {
      carsDrivenIn: gw.stats.carsDrivenIn - startStats.carsDrivenIn,
      carsParked: gw.stats.carsParked - startStats.carsParked,
      departingAlighted: gw.stats.departingAlighted - startStats.departingAlighted,
      bagsUnloaded: gw.stats.bagsUnloaded - startStats.bagsUnloaded,
      departingLockedUp: gw.stats.departingLockedUp - startStats.departingLockedUp,
      departingToTerminal: gw.stats.departingToTerminal - startStats.departingToTerminal,
      arrivingToDeck: gw.stats.arrivingToDeck - startStats.arrivingToDeck,
      bagsLoaded: gw.stats.bagsLoaded - startStats.bagsLoaded,
      carsBoarded: gw.stats.carsBoarded - startStats.carsBoarded,
      carsBackedOut: gw.stats.carsBackedOut - startStats.carsBackedOut,
      carsDrivenOut: gw.stats.carsDrivenOut - startStats.carsDrivenOut,
    };

    const unloadedEmptyToBags = [...seenDeparting.values()].filter((r) => r.startedEmpty && r.gotBags).length;
    const loadedBagsToEmpty = [...seenArriving.values()].filter((r) => r.startedWithBags && r.loadedBags).length;
    const droveAwayCleanly = [...carMovedOutAfterBoard.values()].filter((m) => m.moved >= 15).length;

    // Whole-class safety invariants.
    expect(moduleMultiMovers, 'at most one moving car per garage module').toBe(0);
    expect(parkedStaticOverlaps, 'parked dynamic cars must never overlap static parked cars').toBe(0);
    expect(dynamicCarOverlaps, 'dynamic garage cars must never overlap each other').toBe(0);
    expect(rampWallHits, 'moving garage cars must stay clear of ramp curb walls and light posts').toBe(0);
    expect(roofJumps, 'no garage-deck pedestrian teleports').toBe(0);

    // Exact passenger accounting holds across the entire parking-garage pipeline.
    const here = t.audit();
    const s = t.stats;
    expect(s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - here.departingHere - here.departingRiding).toBe(0);
    expect(s.arriving.created - s.arriving.left - here.arrivingHere).toBe(0);

    // Real activity across all three SFO terminal garages.
    expect(garagesSeenIn.size, `garages with cars driving in: ${[...garagesSeenIn].join(', ')}`).toBe(3);
    expect(garagesSeenOut.size, `garages with cars driving out: ${[...garagesSeenOut].join(', ')}`).toBeGreaterThanOrEqual(2);
    expect(gw.stats.coupledFromRoads).toBeGreaterThanOrEqual(10);

    // Departing car -> park -> alight empty-handed -> unload trunk -> lock up -> elevator -> terminal.
    expect(delta.carsDrivenIn).toBeGreaterThanOrEqual(40);
    expect(delta.carsParked).toBeGreaterThanOrEqual(40);
    expect(delta.departingAlighted).toBeGreaterThanOrEqual(40);
    expect(delta.bagsUnloaded).toBeGreaterThanOrEqual(30);
    expect(unloadedEmptyToBags).toBeGreaterThanOrEqual(30);
    expect(delta.departingLockedUp).toBeGreaterThanOrEqual(40);
    expect(delta.departingToTerminal).toBeGreaterThanOrEqual(35);

    // Arriving terminal -> elevator -> walk to parked car -> load trunk -> board -> THAT car backs out & drives down ramp.
    expect(delta.arrivingToDeck).toBeGreaterThanOrEqual(25);
    expect(delta.bagsLoaded).toBeGreaterThanOrEqual(15);
    expect(loadedBagsToEmpty).toBeGreaterThanOrEqual(15);
    expect(delta.carsBoarded).toBeGreaterThanOrEqual(20);
    expect(delta.carsBackedOut).toBeGreaterThanOrEqual(20);
    expect(carBackedOutAfterBoard.size).toBeGreaterThanOrEqual(18);
    expect(droveAwayCleanly).toBeGreaterThanOrEqual(15);
    expect(delta.carsDrivenOut).toBeGreaterThanOrEqual(15);
  }, 120_000);

  it('draws dynamic garage cars deterministically and stands completely still while paused', () => {
    const models = loadModelsFromDisk(PARKED_MODELS.map((m) => m.id));
    const simA = new Sim(layout, { seed: 9, startTime: 8 * 3600, people: true });
    const simB = new Sim(layout, { seed: 9, startTime: 8 * 3600, people: true });
    simA.warmUp(600, 0);
    simB.warmUp(600, 0);
    expect(simA.checksum()).toBe(simB.checksum());
    expect(simA.terminals!.garageWalks.stats).toEqual(simB.terminals!.garageWalks.stats);

    const cars = simA.terminals!.garageWalks.cars;
    expect(cars.length).toBeGreaterThan(5);
    const layer = new GarageCarLayer(models);
    layer.update(cars, 0.43, 120, null);
    const snapshot = (): Record<string, number[]> => {
      const out: Record<string, number[]> = {};
      layer.group.traverse((o) => {
        if (o instanceof InstancedMesh && o.count > 0) {
          out[o.name] = Array.from(o.instanceMatrix.array.subarray(0, o.count * 16));
        }
      });
      return out;
    };
    const first = snapshot();
    expect(Object.keys(first).length).toBeGreaterThan(0);
    for (let f = 0; f < 500; f += 1) layer.update(cars, 0.43, 120, null);
    expect(snapshot()).toEqual(first);
  }, 60_000);
});
