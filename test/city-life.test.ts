// Deterministic invariants for living, working, dining, shopping, and entertaining in the
// buildings and yards surrounding SFO (San Bruno, Millbrae, South San Francisco, Burlingame,
// West Field Cargo, and North Field Hangars).

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  describeEntity,
  entityFloorHint,
  entityLevel,
  entityWorldPosition,
  sameEntity,
  type PickSources,
} from '../src/app/inspect.ts';
import { CityLifeLayer } from '../src/render/dynamic/city-life-layer.ts';
import { buildCityVenues } from '../src/render/static/city-venues.ts';
import { OPENED, ORDER } from '../src/render/static/common.ts';
import { buildResidentialYards } from '../src/render/static/residential-yards.ts';
import { planResidentialYards } from '../src/render/static/yard-layout.ts';
import { mappedBuildings } from '../src/render/world.ts';
import {
  evaluateCityPerson,
  planCityLife,
  sampleCityPeople,
  type SampledCityPerson,
} from '../src/shared/city-life.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();

describe('city building life, outdoor venues, and 24-hour daily schedules', () => {
  beforeAll(() => {
    standInCanvases();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('builds cafes, shops, offices, hotels, and cargo/hangar workplaces with solid outward geometry clear of roads, parking, buildings, and airfield', () => {
    const drawn = mappedBuildings(layout);
    const yardPlan = planResidentialYards({
      ...layout,
      buildings: { ...layout.buildings, buildings: drawn.own },
    });
    const built = buildCityVenues(layout, drawn.own, yardPlan);

    expect(built.stats.cafes).toBeGreaterThan(80);
    expect(built.stats.shops).toBeGreaterThan(100);
    expect(built.stats.offices).toBeGreaterThan(15);
    expect(built.stats.hotels).toBeGreaterThan(3);
    expect(built.stats.workplaces).toBeGreaterThan(50);
    expect(built.stats.seats).toBeGreaterThan(500);

    // Patio decks and cargo aprons must obey the cutting stencil and sit below road casings.
    const decks = built.group.getObjectByName('city-venue-decks') as THREE.Mesh | undefined;
    expect(decks).toBeDefined();
    expect(decks!.renderOrder).toBeGreaterThan(ORDER.surface);
    expect(decks!.renderOrder).toBeLessThan(ORDER.roadCasing);
    const deckMat = decks!.material as THREE.MeshLambertMaterial;
    expect(deckMat.stencilWrite).toBe(true);
    expect(deckMat.stencilRef).toBe(OPENED);

    // Warm evening bistro glow (string lights & tabletop lanterns) must exist and register a NightGlow.
    const glowMesh = built.group.getObjectByName('city-venue-glow') as THREE.Mesh | undefined;
    expect(glowMesh).toBeDefined();
    expect(built.glows.length).toBe(1);

    // Every triangle in solid venue furniture must have consistent outward winding matching its vertex normals
    // (regression guard against backwards-wound orientedBox faces on CCW building polygons).
    const furn = built.group.getObjectByName('city-venue-furniture') as THREE.Mesh | undefined;
    expect(furn).toBeDefined();
    const pos = furn!.geometry.getAttribute('position') as THREE.BufferAttribute;
    const norm = furn!.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const idx = furn!.geometry.getIndex()!;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const triN = new THREE.Vector3();
    const avgN = new THREE.Vector3();
    let inverted = 0;
    const triCount = idx.count / 3;
    for (let i = 0; i < idx.count; i += 3) {
      const i0 = idx.getX(i);
      const i1 = idx.getX(i + 1);
      const i2 = idx.getX(i + 2);
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      triN.crossVectors(ab, ac);
      if (triN.lengthSq() < 1e-10) continue;
      avgN.set(
        norm.getX(i0) + norm.getX(i1) + norm.getX(i2),
        norm.getY(i0) + norm.getY(i1) + norm.getY(i2),
        norm.getZ(i0) + norm.getZ(i1) + norm.getZ(i2),
      );
      if (triN.dot(avgN) < 0) inverted += 1;
    }
    expect(inverted).toBe(0);
    expect(triCount).toBeGreaterThan(2000);

    // Parking-lot clearance check for office & hotel benches/spots and road/building clearance for all seats.
    const parkingPolys = layout.land.surfaces.filter((s) => s.kind === 'parking').map((s) => s.poly);
    const inParking = (px: number, py: number): boolean =>
      parkingPolys.some((poly) => insidePolygon(poly, px, py));

    let seatViolations = 0;
    let parkingViolations = 0;
    for (const v of built.venues) {
      for (const s of v.seats) {
        if (!yardPlan.clearOfRoads(s.x, s.y, 0.25) || !yardPlan.clearOfBuildings(s.x, s.y, 0.2, -1)) {
          seatViolations += 1;
        }
        if ((v.kind === 'office' || v.kind === 'hotel') && inParking(s.x, s.y)) {
          parkingViolations += 1;
        }
      }
      if (v.kind === 'office' || v.kind === 'hotel') {
        for (const sp of v.spots) {
          if (inParking(sp.x, sp.y)) parkingViolations += 1;
        }
      }
    }
    expect(seatViolations).toBe(0);
    expect(parkingViolations).toBe(0);
  });

  it('schedules realistic 24-hour living, dining, shopping, working, and entertaining uniformly across the map with zero chair double-booking and zero pause drift', () => {
    const drawn = mappedBuildings(layout);
    const yardPlan = planResidentialYards({
      ...layout,
      buildings: { ...layout.buildings, buildings: drawn.own },
    });
    const yards = buildResidentialYards(yardPlan);
    const venues = buildCityVenues(layout, drawn.own, yardPlan);

    expect(yards.activitySpots.length).toBeGreaterThan(4000);
    expect(yards.activitySpots.filter((y) => y.patioSeats.length >= 2).length).toBeGreaterThan(1000);
    expect(yards.activitySpots.filter((y) => y.grill).length).toBeGreaterThan(800);
    expect(yards.activitySpots.filter((y) => y.poolSpots.length >= 2).length).toBeGreaterThan(250);
    expect(yards.activitySpots.filter((y) => y.firePitSeats.length >= 3).length).toBeGreaterThan(300);
    expect(yards.activitySpots.filter((y) => y.picnicSeats.length >= 2).length).toBeGreaterThan(300);
    expect(yards.activitySpots.filter((y) => y.lawnChairs.length >= 1).length).toBeGreaterThan(1000);
    expect(yards.activitySpots.filter((y) => y.playSpots.some((p) => p.kind === 'trampoline')).length).toBeGreaterThan(400);
    expect(yards.activitySpots.filter((y) => y.playSpots.some((p) => p.kind === 'swings')).length).toBeGreaterThan(300);
    expect(yards.activitySpots.filter((y) => y.playSpots.some((p) => p.kind === 'kiddiePool')).length).toBeGreaterThan(400);

    const plan = planCityLife(yards.activitySpots, venues.venues);
    expect(plan.stats.total).toBeGreaterThan(9000);
    expect(plan.stats.residents).toBeGreaterThan(6000);

    // Kids jumping on backyard trampolines bounce cleanly above the mat (h >= 0.8) driven purely by poseTime.
    const jumper = plan.people.find((p) => p.segments.some((s) => (s.bounceAmp ?? 0) > 0));
    expect(jumper).toBeDefined();
    const jumpSeg = jumper!.segments.find((s) => (s.bounceAmp ?? 0) > 0)!;
    const tMid = (jumpSeg.startSec + jumpSeg.endSec) * 0.5;
    const jScratch: SampledCityPerson = {
      id: 0, person: jumper!, visible: false, pose: 'inside', x: 0, y: 0, h: 0, heading: 0, strideDist: 0, activity: '', nextUp: '',
    };
    let minH = Infinity, maxH = -Infinity;
    for (let step = 0; step < 12; step += 1) {
      expect(evaluateCityPerson(jumper!, tMid + step * 0.12, tMid + step * 0.12, jScratch)).toBe(true);
      minH = Math.min(minH, jScratch.h);
      maxH = Math.max(maxH, jScratch.h);
    }
    expect(minH).toBeGreaterThanOrEqual(0.75);
    expect(maxH - minH).toBeGreaterThan(0.2);
    expect(plan.stats.diners).toBeGreaterThan(800);
    expect(plan.stats.servers).toBeGreaterThan(80);
    expect(plan.stats.shoppers).toBeGreaterThan(200);
    expect(plan.stats.office).toBeGreaterThan(40);
    expect(plan.stats.hotel).toBeGreaterThan(10);
    expect(plan.stats.workers).toBeGreaterThan(200);

    // Map-wide coverage guard: residents must span both north (San Bruno/SSF) and south (Millbrae/Burlingame)
    // halves of the yard bounding range, never stopping sequentially partway through the array.
    const ys = yards.activitySpots.map((y) => y.y);
    const midY = (Math.min(...ys) + Math.max(...ys)) * 0.5;
    const northResidents = plan.people.filter((p) => p.role === 'resident' && p.homeY >= midY).length;
    const southResidents = plan.people.filter((p) => p.role === 'resident' && p.homeY < midY).length;
    expect(northResidents).toBeGreaterThan(400);
    expect(southResidents).toBeGreaterThan(400);

    // Evaluate whole population at key hours: 03:00 (night), 12:30 (lunch), 18:15 (backyard BBQ), 20:30 (evening bistro).
    const countActive = (hour: number) => {
      const sec = hour * 3600;
      const byRole: Record<string, number> = {};
      const seatKeys = new Set<string>();
      let doubleSeated = 0;
      const scratch: SampledCityPerson = {
        id: 0,
        person: plan.people[0],
        visible: false,
        pose: 'inside',
        x: 0,
        y: 0,
        h: 0,
        heading: 0,
        strideDist: 0,
        activity: '',
        nextUp: '',
      };
      for (const p of plan.people) {
        if (!evaluateCityPerson(p, sec, sec, scratch)) continue;
        expect(Number.isFinite(scratch.x)).toBe(true);
        expect(Number.isFinite(scratch.y)).toBe(true);
        expect(Number.isFinite(scratch.h)).toBe(true);
        byRole[p.role] = (byRole[p.role] ?? 0) + 1;
        if (scratch.pose === 'sit') {
          const sk = `${Math.round(scratch.x * 20)},${Math.round(scratch.y * 20)}`;
          if (seatKeys.has(sk)) doubleSeated += 1;
          else seatKeys.add(sk);
        }
      }
      return { byRole, doubleSeated };
    };

    const night = countActive(3.0);
    const lunch = countActive(12.5);
    const dusk = countActive(18.25);
    const evening = countActive(20.5);

    // Zero chair double-booking at any peak hour.
    expect(lunch.doubleSeated).toBe(0);
    expect(dusk.doubleSeated).toBe(0);
    expect(evening.doubleSeated).toBe(0);

    // Daytime & evening activity curves match real Peninsula city rhythms.
    expect(lunch.byRole.diner ?? 0).toBeGreaterThan(400);
    expect(lunch.byRole.server ?? 0).toBeGreaterThan(50);
    expect(lunch.byRole.shopper ?? 0).toBeGreaterThan(100);
    expect(lunch.byRole.office ?? 0).toBeGreaterThan(15);
    expect(lunch.byRole.worker ?? 0).toBeGreaterThan(100);
    expect(dusk.byRole.resident ?? 0).toBeGreaterThan(800);
    expect(evening.byRole.diner ?? 0).toBeGreaterThan(250);
    // Late night 03:00: residents & cafe diners indoors/asleep while 24/7 cargo/hangar night shift works.
    expect(night.byRole.resident ?? 0).toBe(0);
    expect(night.byRole.diner ?? 0).toBe(0);
    expect(night.byRole.worker ?? 0).toBeGreaterThan(100);

    // Determinism & zero pause drift: two samples at identical (poseTime, secondsOfDay) match bit-for-bit.
    const cafe = venues.venues.find((v) => v.kind === 'cafe')!;
    const a: SampledCityPerson[] = [];
    const b: SampledCityPerson[] = [];
    const n1 = sampleCityPeople(plan, 45_000, 12.5 * 3600, cafe.x, cafe.y, 120, a);
    const n2 = sampleCityPeople(plan, 45_000, 12.5 * 3600, cafe.x, cafe.y, 120, b);
    expect(n1).toBe(n2);
    expect(n1).toBeGreaterThan(0);
    for (let i = 0; i < n1; i += 1) {
      expect(a[i].id).toBe(b[i].id);
      expect(a[i].x).toBe(b[i].x);
      expect(a[i].y).toBe(b[i].y);
      expect(a[i].heading).toBe(b[i].heading);
      expect(a[i].pose).toBe(b[i].pose);
    }
  });

  it('renders outdoor city people cleanly in CityLifeLayer, hides indoors, and provides grounded Inspector cards', () => {
    const drawn = mappedBuildings(layout);
    const yardPlan = planResidentialYards({
      ...layout,
      buildings: { ...layout.buildings, buildings: drawn.own },
    });
    const yards = buildResidentialYards(yardPlan);
    const venues = buildCityVenues(layout, drawn.own, yardPlan);
    const plan = planCityLife(yards.activitySpots, venues.venues);
    const models = loadModelsFromDisk();
    const layer = new CityLifeLayer(plan, models);

    const cafe = venues.venues.find((v) => v.kind === 'cafe' && v.seats.length >= 4)!;
    layer.update(12.5 * 3600, 12.5 * 3600, 45, cafe.x, cafe.y, true);
    const visible = layer.drawnPeople();
    expect(visible.count).toBeGreaterThan(0);

    // Inspector & Follow integration for a drawn cityPerson.
    const targetId = visible.id[0];
    const entity = { kind: 'cityPerson' as const, id: targetId };
    expect(sameEntity(entity, { kind: 'cityPerson', id: targetId })).toBe(true);
    expect(sameEntity(entity, { kind: 'cityPerson', id: targetId + 1 })).toBe(false);

    const sim = new Sim(layout, { seed: 7, startTime: 12.5 * 3600, roads: false, people: false });
    expect(entityFloorHint(sim, entity)).toBe('off');
    expect(entityLevel(sim, entity)).toBe('off');

    const sources = { cityLife: layer } as unknown as PickSources;
    const pos = entityWorldPosition(sim, entity, sources);
    expect(pos).not.toBeNull();
    expect(Number.isFinite(pos!.x)).toBe(true);

    const card = describeEntity(sim, entity, false, sources, () => {});
    expect(card).not.toBeNull();
    expect(card!.title.length).toBeGreaterThan(3);
    expect(card!.subtitle).toContain('·');
    expect(card!.rows.some(([k]) => k === 'Now')).toBe(true);
    expect(card!.rows.some(([k]) => k === 'Place')).toBe(true);
    expect(card!.rows.some(([k]) => k === 'Next up')).toBe(true);
    expect(card!.canFollow).toBe(true);

    // Hiding indoors clears all drawn city figures cleanly.
    layer.update(12.5 * 3600, 12.5 * 3600, 45, cafe.x, cafe.y, false);
    expect(layer.drawnPeople().count).toBe(0);
  });
});
