// Whole-class test for SFO's visible end-to-end baggage lifecycle, BHS halls, continuous check-in
// collectors & chutes, connected OSM airside apron tug logistics, inbound claim-intake docks, and
// staffed baggage personnel (owner request 2026-12-07: "baggage shouldnt disappear after it is put
// on the conveyor belt. Its entire lifecycle should be visible, and there needs to be a whole
// logistics system + personnel built for it.").

import { describe, expect, it } from 'vitest';
import { samplePath3D } from '../src/shared/baggage-network.ts';
import { claimBeltPoint } from '../src/shared/claim-belt.ts';
import { pointInFlatRing } from '../src/shared/geo.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';
import { buildBaggageStatic } from '../src/render/static/baggage-halls.ts';
import { Sim } from '../src/sim/sim.ts';
import { DESK_FROM_PASSENGER } from '../src/sim/terminal/fittings.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { overlap, rectangleAt } from './helpers/rectangles.ts';

const layout = loadLayoutFromDisk();
const models = loadModelsFromDisk();

describe('SFO visible end-to-end baggage lifecycle, logistics and personnel', () => {
  it('sites all five SFO BHS halls cleanly inside their real terminal buildings with zero overlaps and connected OSM apron roads', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: false, people: true });
    const t = sim.terminals!;
    const net = t.baggageLogistics.network;
    const paving = pavingOf(layout.roads.edges);
    const arrGrid = t.plan.grids[FLOOR.arrivals];

    expect(net.halls.map((h) => h.id)).toEqual(['T1', 'T2', 'T3', 'INTL_A', 'INTL_G']);

    for (const hall of net.halls) {
      const building = layout.terminals.buildings.find((b) => b.name === hall.buildingName);
      expect(building, `BHS ${hall.id} building ${hall.buildingName} exists`).toBeTruthy();
      const isIntl = hall.buildingName.startsWith('International');
      const c = Math.cos(hall.heading), s = Math.sin(hall.heading);

      // Every sampled point inside the 44 m × 22 m BHS hall slab stays inside its real SFO building,
      // clear of road paving, and (for domestic ground-level halls) clear of public Arrivals walking cells.
      for (let u = -hall.halfL + 1; u <= hall.halfL - 1; u += 4) {
        for (let v = -hall.halfW + 1; v <= hall.halfW - 1; v += 3) {
          const px = hall.x + c * u - s * v;
          const py = hall.y + s * u + c * v;
          expect(pointInFlatRing(px, py, building!.poly.outer), `${hall.id} (${u},${v}) inside ${hall.buildingName}`).toBe(true);
          expect(paving.clear(px, py, hall.h, 1.0), `${hall.id} (${u},${v}) clear of road paving`).toBe(true);
          if (!isIntl) {
            expect(arrGrid.cellAt(px, py), `${hall.id} (${u},${v}) clear of public Arrivals walkable cells`).toBeLessThan(0);
          }
        }
      }

      // Equipment boxes inside every BHS hall must never overlap each other.
      const rects = hall.equipment.map((eq) => ({
        label: eq.label,
        rect: rectangleAt({ x: eq.x, y: eq.y, heading: eq.heading }, eq.length, eq.width),
      }));
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          expect(
            overlap(rects[i].rect, rects[j].rect, 0.05),
            `${hall.id}: ${rects[i].label} must not overlap ${rects[j].label}`,
          ).toBe(false);
        }
      }
    }

    // All 26 SFO check-in desk rows connect continuously onto collector belts, decline chutes and trunks.
    const checkinPlaces = t.plan.places.filter((p) => p.kind === 'checkin' && (t.queues.get(p.id)?.servers.length ?? 0) > 0);
    expect(net.checkins.length).toBe(checkinPlaces.length);
    for (const conv of net.checkins) {
      const q = t.queues.get(conv.placeId)!;
      expect(conv.serverExits.length).toBe(q.servers.length);
      const c = Math.cos(conv.heading), s = Math.sin(conv.heading);
      // First and last desk exits match CheckinBelt's exact rear exit position at age = 6 s.
      for (const idx of [0, q.servers.length - 1]) {
        const srv = q.servers[idx];
        const expectedX = srv.x + c * (DESK_FROM_PASSENGER + 0.90) + s * 0.02;
        const expectedY = srv.y + s * (DESK_FROM_PASSENGER + 0.90) - c * 0.02;
        expect(Math.hypot(conv.serverExits[idx].x - expectedX, conv.serverExits[idx].y - expectedY)).toBeLessThan(0.05);
      }
      expect(conv.collector.length).toBeGreaterThan(1);
      expect(conv.chute.length).toBeGreaterThan(4);
      expect(conv.trunk.length).toBeGreaterThan(2);
      // Chute descends cleanly from Departures height to apron BHS belt height (or overhead perimeter ceiling).
      expect(conv.chute.pts[0].h).toBeGreaterThan(conv.chute.pts[conv.chute.pts.length - 1].h + 2);
      // Trunk conveyors must route outside the BHS hall perimeter and never slice across its floor/machinery at belt height.
      const hall = net.hallById.get(conv.hallId)!;
      const hc = Math.cos(hall.heading), hs = Math.sin(hall.heading);
      for (let d = 0; d < Math.max(0, conv.trunk.length - 2.0); d += 2.0) {
        const p = samplePath3D(conv.trunk, d);
        if (p.h >= hall.h + 3.0) continue;
        const dx = p.x - hall.x, dy = p.y - hall.y;
        const u = dx * hc + dy * hs, v = -dx * hs + dy * hc;
        expect(
          Math.abs(u) < hall.halfL - 0.5 && Math.abs(v) < hall.halfW - 0.5,
          `trunk for ${conv.placeName} must not cut across ${hall.id} interior (u=${u.toFixed(1)}, v=${v.toFixed(1)})`,
        ).toBe(false);
      }
    }

    // All 27 claim carousels have a back-of-house intake dock whose feeder reaches right into the claimFeed hood without slicing any BHS hall.
    expect(net.claimIntakes.length).toBe(t.fittings.carousels.length);
    for (const intake of net.claimIntakes) {
      const belt = t.fittings.carousels[intake.carousel];
      const [fx, fy] = claimBeltPoint(belt, 0);
      const end = intake.feeder.pts[intake.feeder.pts.length - 1];
      expect(Math.hypot(end.x - fx, end.y - fy)).toBeLessThan(2.0);
      expect(Math.abs(end.h - (belt.level + 0.82))).toBeLessThan(0.2);
      for (const hall of net.halls) {
        const hc = Math.cos(hall.heading), hs = Math.sin(hall.heading);
        for (let d = 0; d <= intake.feeder.length; d += 2.0) {
          const p = samplePath3D(intake.feeder, d);
          const dx = p.x - hall.x, dy = p.y - hall.y;
          const u = dx * hc + dy * hs, v = -dx * hs + dy * hc;
          expect(
            Math.abs(u) < hall.halfL - 0.5 && Math.abs(v) < hall.halfW - 0.5,
            `inbound feeder for carousel ${intake.carousel} must not cut across ${hall.id} interior (u=${u.toFixed(1)}, v=${v.toFixed(1)})`,
          ).toBe(false);
        }
      }
    }

    // Connected SFO OSM airside apron road network reaches every BHS hall, intake dock and all 104 contact stands.
    const osmEdges = net.apron.edges.filter((e) => e.osm);
    expect(osmEdges.length).toBeGreaterThan(400);
    const contactStands = layout.airfield.stands.filter((st) => st.contact);
    for (const st of contactStands) {
      const sNode = net.apron.standNode.get(st.id)!;
      const hall = net.hallById.get(net.hallForArea(st.area))!;
      const path = net.apron.route(hall.apronNode, sNode);
      expect(path.length, `route ${hall.id} -> ${st.id}`).toBeGreaterThan(10);
      expect(path.pts.length).toBeGreaterThanOrEqual(2);
    }

    // Static BHS 3D meshes build cleanly with real geometry on all three cutaway layers.
    const staticBhs = buildBaggageStatic(net, models);
    expect(staticBhs.departures.children.length).toBeGreaterThan(0);
    expect(staticBhs.arrivals.children.length).toBeGreaterThan(0);
    expect(staticBhs.baggage.children.length).toBeGreaterThan(0);
  }, 60_000);

  it('tracks checked and arriving bags continuously without disappearing after check-in, runs live apron tug trains and staffs all baggage roles', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: false, people: true });
    sim.warmUp(2400, 0);
    const t = sim.terminals!;
    const logi = t.baggageLogistics;

    // Sample check-in drops as they happen and watch them remain continuously tracked past age > 6 s!
    const watched = new Map<number, { droppedAt: number; seenPastSix: boolean; stages: Set<string>; maxJump: number; lastPos?: { x: number; y: number; h: number } }>();
    const stagesSeenAirportWide = new Set<string>();
    const tugKindsSeen = new Set<string>();
    let peakActiveTugs = 0;

    // Step 20 simulated minutes (2400 steps at 0.5 s) so bags flow through check-in, collectors,
    // chutes, BHS scanners, TSA review, EBS, make-up, apron tugs, stand loads, inbound tugs & claim feeders.
    for (let step = 0; step < 2400; step += 1) {
      sim.step();
      if (step % 4 !== 0) continue;

      for (const drop of t.recentCheckinCases()) {
        if (drop.at >= sim.time - 2 && !watched.has(drop.id) && watched.size < 40) {
          watched.set(drop.id, { droppedAt: drop.at, seenPastSix: false, stages: new Set(), maxJump: 0 });
        }
      }

      for (const [id, rec] of watched) {
        const age = sim.time - rec.droppedAt;
        if (age < 7) continue;
        const b = logi.bag(id);
        if (!b || b.stage === 'stowed') continue;
        rec.seenPastSix = true;
        rec.stages.add(b.stage);
        if (b.zone !== 'hidden') {
          if (rec.lastPos) {
            const jump = Math.hypot(b.x - rec.lastPos.x, b.y - rec.lastPos.y, b.h - rec.lastPos.h);
            // At 2 s sampling intervals on 1.35 m/s belts or 6 m/s tugs, smooth step motion stays < 18 m.
            if (jump > rec.maxJump) rec.maxJump = jump;
          }
          rec.lastPos = { x: b.x, y: b.y, h: b.h };
        }
      }

      for (const b of logi.bags()) stagesSeenAirportWide.add(b.stage);
      const tugs = logi.tugs();
      if (tugs.length > peakActiveTugs) peakActiveTugs = tugs.length;
      for (const tug of tugs) tugKindsSeen.add(tug.kind);
    }

    // 1. Bags checked at check-in desks MUST continue visibly past age = 6 s through collector -> chute -> BHS!
    expect(watched.size).toBeGreaterThan(10);
    let progressed = 0;
    for (const [id, rec] of watched) {
      expect(rec.seenPastSix, `bag #${id} must NOT disappear after 6 s on check-in belt`).toBe(true);
      if (rec.stages.size >= 3) progressed += 1;
      expect(rec.maxJump, `bag #${id} must move smoothly along conveyors without teleporting`).toBeLessThan(25);
    }
    expect(progressed).toBeGreaterThan(5);

    // 2. Full end-to-end pipeline stages active across SFO.
    for (const required of ['checkinCollector', 'dropChute', 'trunkBelt', 'edsScanner', 'makeUpCart', 'apronTug', 'inboundTug', 'intakeBelt']) {
      expect(stagesSeenAirportWide.has(required), `stage '${required}' must be actively simulated`).toBe(true);
    }
    expect(peakActiveTugs).toBeGreaterThanOrEqual(5);
    expect(tugKindsSeen.has('outbound')).toBe(true);
    expect(tugKindsSeen.has('inbound')).toBe(true);

    // 3. All 6 baggage personnel roles staffed and inspectable with real simulation data.
    const rolesSeen = new Set<string>();
    for (const w of logi.workers()) {
      rolesSeen.add(w.role);
      const info = t.inspectBaggageWorker(w.id, sim.time);
      expect(info, `worker ${w.id} must inspect`).not.toBeNull();
      expect(info!.now.length).toBeGreaterThan(4);
      expect(info!.shift).toContain('On duty');
      expect(info!.post.length).toBeGreaterThan(3);
    }
    for (const role of ['tsa_screener', 'tsa_search', 'encoder', 'makeup_handler', 'intake_handler', 'tug_driver']) {
      expect(rolesSeen.has(role), `role '${role}' must be staffed`).toBe(true);
    }

    // 4. Every live logistics bag inspects cleanly via Terminals.inspectBag with grounded stage & position.
    let inspectedInBhs = 0;
    for (const b of logi.bags()) {
      if (b.zone === 'hidden') continue;
      const info = t.inspectBag(b.id, sim.time);
      expect(info, `logistics bag #${b.id} (${b.stage}) must inspect`).not.toBeNull();
      expect(info!.now.length).toBeGreaterThan(5);
      expect(info!.x).not.toBeNull();
      inspectedInBhs += 1;
      if (inspectedInBhs >= 80) break;
    }
    expect(inspectedInBhs).toBeGreaterThan(30);

    // 5. Dynamic GPU layer renders live bags, tugs and workers and stays bit-identical when paused.
    const layer = new BaggageLogisticsLayer(models);
    layer.setInside('baggage');
    layer.update(logi, 0.5, 80, sim.time);
    expect(layer.drawnBags().count).toBeGreaterThan(20);
    expect(layer.drawnWorkers().length).toBeGreaterThan(20);
    const snap1 = Array.from(layer.drawnBags().pos.slice(0, layer.drawnBags().count * 3));
    layer.update(logi, 0.5, 80, sim.time);
    const snap2 = Array.from(layer.drawnBags().pos.slice(0, layer.drawnBags().count * 3));
    expect(snap2).toEqual(snap1);
  }, 90_000);

  it('is strictly deterministic on identical seeds', () => {
    const run = () => {
      const s = new Sim(layout, { seed: 11, startTime: 8 * 3600, roads: false, people: true });
      s.warmUp(900, 0);
      for (let i = 0; i < 120; i += 1) s.step();
      return {
        checksum: s.terminals!.baggageLogistics.mixChecksum(0),
        stats: s.terminals!.baggageLogistics.stats(),
      };
    };
    const a = run();
    const b = run();
    expect(b).toEqual(a);
  }, 60_000);
});
