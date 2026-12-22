// Whole-class test for SFO's visible end-to-end baggage lifecycle, BHS halls, continuous check-in
// collectors & chutes, connected OSM airside apron tug logistics, inbound claim-intake docks, and
// staffed baggage personnel (owner request 2026-12-07: "baggage shouldnt disappear after it is put
// on the conveyor belt. Its entire lifecycle should be visible, and there needs to be a whole
// logistics system + personnel built for it.").

import { describe, expect, it } from 'vitest';
import { buildPath3D, samplePath3D } from '../src/shared/baggage-network.ts';
import { claimBeltPoint } from '../src/shared/claim-belt.ts';
import { pointInFlatRing } from '../src/shared/geo.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';
import { buildBaggageHalls, buildCheckinCollectors, buildClaimFeeders } from '../src/render/static/baggage-halls.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { DESK_FROM_PASSENGER } from '../src/sim/terminal/fittings.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';
import { overlap, rectangleAt } from './helpers/rectangles.ts';

const layout = loadLayoutFromDisk();
const models = loadModelsFromDisk();
const network = once(() => new Sim(layout, { seed: 7, startTime: 0, roads: false, people: true }).terminals!.baggageLogistics.network);
const yard = () => new BaggageLogistics(network(), new Rng(7), () => undefined, () => '', 0);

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
      // Chute descends cleanly from Departures into sub-deck mezzanine, and chute+trunk descend all the way to apron BHS belt height.
      expect(conv.chute.pts[0].h).toBeGreaterThan(conv.chute.pts[conv.chute.pts.length - 1].h + 1.0);
      expect(conv.chute.pts[0].h).toBeGreaterThan(conv.trunk.pts[conv.trunk.pts.length - 1].h + 2.0);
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

    // Every check-in chute, trunk, internal BHS belt and inbound claim feeder maintains realistic <= 24° slopes
    // and clears every SFO ground and elevated roadway (`paving.clear`) with zero vertical cliffs or road collisions.
    const maxSlopeOf = (pts: readonly { x: number; y: number; h: number }[]): number => {
      let best = 0;
      for (let i = 1; i < pts.length; i += 1) {
        const horiz = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        const dh = Math.abs(pts[i].h - pts[i - 1].h);
        const s = horiz > 0.05 ? dh / horiz : dh > 0.05 ? 99 : 0;
        if (s > best) best = s;
      }
      return best;
    };
    for (const conv of net.checkins) {
      expect(maxSlopeOf(conv.chute.pts), `chute slope for ${conv.placeName}`).toBeLessThanOrEqual(0.45);
      expect(maxSlopeOf(conv.trunk.pts), `trunk slope for ${conv.placeName}`).toBeLessThanOrEqual(0.45);
      for (let d = 0; d <= conv.chute.length; d += 1.5) {
        const p = samplePath3D(conv.chute, d);
        expect(paving.clear(p.x, p.y, p.h, 0.5), `chute ${conv.placeName} d=${d.toFixed(1)} clears roads`).toBe(true);
      }
      for (let d = 0; d <= conv.trunk.length; d += 1.5) {
        const p = samplePath3D(conv.trunk, d);
        expect(paving.clear(p.x, p.y, p.h, 0.5), `trunk ${conv.placeName} d=${d.toFixed(1)} clears roads`).toBe(true);
      }
    }
    for (const intake of net.claimIntakes) {
      expect(maxSlopeOf(intake.feeder.pts), `claim feeder slope for carousel ${intake.carousel}`).toBeLessThanOrEqual(0.45);
    }

    // Static BHS 3D meshes build cleanly with concrete terminal basement slabs and real Polyfork 3D-maker props.
    const halls = buildBaggageHalls(net, models, layout);
    expect(buildCheckinCollectors(net, models).children.length).toBeGreaterThan(0);
    expect(buildClaimFeeders(net, models).children.length).toBeGreaterThan(0);
    expect(halls.children.length).toBeGreaterThan(0);
    const propNames = new Set(halls.children.map((c) => c.name));
    for (const requiredProp of [
      'bhs-prop-x-ray-baggage-conveyor-b3d1cc',
      'bhs-prop-walk-through-security-arch-5c2a43',
      'bhs-prop-computer-bench-run-lit-87d9cf',
      'bhs-prop-packing-bench-302f02',
      'bhs-prop-office-desk-021eb3',
      'bhs-prop-pallet-racking-bay-bf8fc7',
    ]) {
      expect(propNames.has(requiredProp), `BHS static geometry must instantiate Polyfork prop ${requiredProp}`).toBe(true);
    }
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
        // At 2 s sampling intervals on 1.35 m/s belts or 6 m/s tugs, smooth step motion stays < 18 m,
        // from one sample to the next, seen or not. A bag out of sight goes on meanwhile: one kept out
        // of sight while its belt is too full to show it clear of the bags around it
        // (`resolveBeltBagOverlaps`) goes on along the belt. Measured from the last sample it was seen
        // at, a bag 20 s out of sight on a trunk belt on seed 7, 27 m on along it at 1.35 m/s, was
        // taken for one that jumped (with the walk that looks on past its next stretch, 11 December).
        // One held where it is while out of sight, as in the early bag store's overflow, and then set
        // down far off, is caught in the sample it is set down in.
        if (rec.lastPos) {
          const jump = Math.hypot(b.x - rec.lastPos.x, b.y - rec.lastPos.y, b.h - rec.lastPos.h);
          if (jump > rec.maxJump) rec.maxJump = jump;
        }
        rec.lastPos = { x: b.x, y: b.y, h: b.h };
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

  it('keeps all apron tugs moving forward with trailers hitched behind cabs and zero tug, static-cart, or BHS suitcase overlaps', () => {
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600, roads: false, people: true });
    sim.warmUp(1800, 0);
    const logi = sim.terminals!.baggageLogistics;
    const net = logi.network;

    const staticCarts = net.halls.flatMap((h) =>
      h.piers.map((p) => ({
        label: `${h.id} ${p.label}`,
        rect: rectangleAt({ x: p.cartSpot.x, y: p.cartSpot.y, heading: p.cartSpot.heading }, 3.16, 1.62),
      })),
    );

    const prevPos = new Map<number, { x: number; y: number }>();
    let peakVisibleTugs = 0;
    let peakVisibleBags = 0;
    let tugBackwards = 0;
    let cartInFront = 0;
    let tugOverlaps = 0;
    let staticCartHits = 0;
    let bagOverlaps = 0;

    for (let step = 0; step < 600; step += 1) {
      sim.step();
      const visTugs = logi.tugs().filter((u) => u.visible && u.phase !== 'done');
      if (visTugs.length > peakVisibleTugs) peakVisibleTugs = visTugs.length;

      const rects: { id: number; rect: ReturnType<typeof rectangleAt> }[] = [];
      for (const u of visTugs) {
        const prev = prevPos.get(u.id);
        if (prev) {
          const dx = u.x - prev.x, dy = u.y - prev.y;
          const move = Math.hypot(dx, dy);
          if (move > 0.15 && (dx * Math.cos(u.heading) + dy * Math.sin(u.heading)) / move < -0.1) {
            tugBackwards += 1;
          }
        }
        prevPos.set(u.id, { x: u.x, y: u.y });

        const cartDot = (u.cartX - u.x) * Math.cos(u.heading) + (u.cartY - u.y) * Math.sin(u.heading);
        if (cartDot > -2.0) cartInFront += 1;

        const cabR = rectangleAt({ x: u.x, y: u.y, heading: u.heading }, 3.12, 1.40);
        const cartR = rectangleAt({ x: u.cartX, y: u.cartY, heading: u.cartHeading }, 3.16, 1.62);
        rects.push({ id: u.id, rect: cabR }, { id: u.id, rect: cartR });

        for (const sc of staticCarts) {
          if (overlap(cabR, sc.rect, 0) || overlap(cartR, sc.rect, 0)) staticCartHits += 1;
        }
      }
      for (const id of [...prevPos.keys()]) {
        if (!visTugs.some((u) => u.id === id)) prevPos.delete(id);
      }
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          if (rects[i].id === rects[j].id) continue;
          if (overlap(rects[i].rect, rects[j].rect, 0)) tugOverlaps += 1;
        }
      }

      if (step % 10 === 0) {
        const beltBags = Array.from(logi.bags()).filter(
          (b) => b.zone !== 'hidden' && b.zone !== 'apron' && b.stage !== 'makeUpCart' && b.stage !== 'handlerLift' && b.stage !== 'checkinDesk' && b.stage !== 'intakeUnload',
        );
        if (beltBags.length > peakVisibleBags) peakVisibleBags = beltBags.length;
        for (let i = 0; i < beltBags.length; i += 1) {
          for (let j = i + 1; j < beltBags.length; j += 1) {
            if (Math.abs(beltBags[i].h - beltBags[j].h) > 0.35) continue;
            if (Math.hypot(beltBags[i].x - beltBags[j].x, beltBags[i].y - beltBags[j].y) < 0.65) bagOverlaps += 1;
          }
        }
        const cartBags = Array.from(logi.bags()).filter(
          (b) => b.zone !== 'hidden' && (b.stage === 'makeUpCart' || b.stage === 'intakeUnload'),
        );
        for (let i = 0; i < cartBags.length; i += 1) {
          for (let j = i + 1; j < cartBags.length; j += 1) {
            if (Math.abs(cartBags[i].h - cartBags[j].h) > 0.20) continue;
            if (Math.hypot(cartBags[i].x - cartBags[j].x, cartBags[i].y - cartBags[j].y) < 0.28) bagOverlaps += 1;
          }
        }
      }
    }

    expect(peakVisibleTugs).toBeGreaterThanOrEqual(25);
    expect(peakVisibleBags).toBeGreaterThanOrEqual(50);
    expect(tugBackwards).toBe(0);
    expect(cartInFront).toBe(0);
    expect(tugOverlaps).toBe(0);
    expect(staticCartHits).toBe(0);
    expect(bagOverlaps).toBe(0);
  }, 90_000);

  it('allows tangent cart envelopes and blocks overlapping ones, including on an oblique road', () => {
    const starts = (angle: number, spacing: number) => {
      const log = yard();
      const c = Math.cos(angle), s = Math.sin(angle);
      for (const [id, offset] of [[1, 0], [2, spacing]]) {
        log.onInboundClaimBag(id, id, 7, 1, 200);
        // Position the first train on y = 0 after the lane offset on the eastbound road.
        const at = (d: number) => ({ x: 6000 + d * c - offset * s, y: 1.45 + d * s + offset * c, h: 0 });
        log.tugs().at(-1)!.drivePath = buildPath3D([at(0), at(120)]);
      }
      log.step(1);
      log.step(1.5);
      expect(log.tug(1)!.visible).toBe(true);
      return log.tug(2)!.visible;
    };
    expect(starts(0, 2.04)).toBe(true);
    for (const heading of [0, 0.75, -1.25]) {
      expect(starts(heading, 2.04 - 1e-7)).toBe(false);
      expect(starts(heading, 2.04 + 1e-7)).toBe(true);
    }
  });

  it('lets a delayed tug train out on the first clear tick after the vehicle ahead departs', () => {
    const scene = () => {
      const log = yard();
      // Isolate a straight service road from the airport's stationary makeup carts.
      const path = (from: number, to: number) => buildPath3D([{ x: 6000 + from, y: 100, h: 0 }, { x: 6000 + to, y: 100, h: 0 }]);
      for (const [id, ready] of [[1, 35], [2, 155], [3, 190], [4, 245]]) {
        log.onInboundClaimBag(id, id, 7, 1, ready);
        const t = log.tugs().at(-1)!;
        t.approachPath = path(-20, 0);
        t.drivePath = path(0, id === 1 ? 24 : 160);
        t.returnPath = path(24, 64);
      }
      return log;
    };
    const queued = scene();
    const fresh = scene();
    let waiting = 0, behind = 0, cleared = 0, emerged = 0;
    for (let i = 2; i <= 265; i += 1) {
      if ([49, 50, 87, 88, 155].includes(i)) continue;
      // Same coordinates on new paths force every collision query to start afresh.
      for (const tug of fresh.tugs()) {
        tug.drivePath = { ...tug.drivePath };
        tug.returnPath = { ...tug.returnPath };
      }
      queued.step(i / 2);
      fresh.step(i / 2);
      expect(queued.tugs()).toEqual(fresh.tugs());
      const second = queued.tug(2)!;
      const last = queued.tug(4)!;
      if (second.visible && second.blockedTicks > 0) waiting = Math.max(waiting, second.blockedTicks);
      if (!last.visible) behind = Math.max(behind, last.blockedTicks);
      if (waiting > 18 && second.visible && !second.blockedTicks && !cleared) cleared = i / 2;
      if (behind >= 3 && last.visible && !emerged) emerged = i / 2;
    }
    expect(cleared).toBeGreaterThan(0);
    expect(emerged).toBeGreaterThanOrEqual(cleared);
    expect(queued.tug(1)).toBeUndefined();
  });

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
