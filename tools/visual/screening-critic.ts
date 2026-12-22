// Re-run physical screening through the baggage simulation and the same
// instanced case matrices submitted to the baggage-room cutaway.
import { pathToFileURL } from 'node:url';
import * as T from 'three';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { type BhsHall, type Path3D } from '../../src/shared/baggage-network.ts';
import { BaggageLogisticsLayer } from '../../src/render/dynamic/baggage-logistics-layer.ts';
import { CHECKED_STYLES, checkedStyle } from '../../src/render/models/luggage.ts';
import { BELT_PART } from '../../src/render/static/roller-belt.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { Rng } from '../../src/sim/rng.ts';
import { Sim } from '../../src/sim/sim.ts';
import { BaggageLogistics, type TrackedLogisticsBag } from '../../src/sim/terminal/baggage-logistics.ts';
import { results, type Finding } from './critic-result.ts';

const { dt } = CONFIG;
const { conveyorSpeed, beltSpacing } = CONFIG.baggageLogistics;

// Input records on the third scanner lane when receipt 2453 reversed
// 2.486 m through another case. Seconds relative to 08:30:00 on seed 7.
// ID, admission after trunk, belt time, transfer, unread tag, review level.
const openingLane = [
  [2299, -508.28922, 1258.27952, 0, 0, 2],
  [3714, -268.54676, 331.15502, 1, 1, 0],
  [3877, -81.68954, 166.56585, 1, 0, 0],
  [2396, -111.19545, 255.81668, 0, 0, 0],
  [2447, -152.84582, 196.35511, 0, 0, 0],
  [2453, -114.49699, 235.28145, 0, 0, 0],
  [2511, -137.88922, 299.90618, 0, 0, 0],
  [2500, -111.40648, 221.64522, 0, 0, 0],
  [2501, -111.76474, 198.65421, 0, 0, 0],
  [2259, -101.72626, 356.54115, 0, 0, 1],
  [2283, -105.67186, 193.51217, 0, 0, 0],
  [1910, -104.60388, 169.15081, 0, 0, 0],
  [2311, -116.9337, 142.83659, 0, 0, 0],
  [2389, -76.61654, 175.24645, 0, 0, 0],
  [1893, -52.39349, 194.21907, 0, 0, 0],
  [3311, -42.68922, 276.95058, 0, 0, 0],
  [2597, -54.92342, 171.20471, 0, 0, 0],
  [2598, -66.98281, 154.99879, 0, 0, 0],
  [2149, -33.69966, 147.64487, 0, 0, 0],
];

interface XY { x: number; y: number }
type Step = XY & { px: number; py: number };

/** Closest separation between two linearly interpolated submissions.
 * Include endpoints, the middle of a frame and stationary cases. */
export function closestApproach(a: Step, b: Step): number {
  const x = a.px - b.px, y = a.py - b.py;
  const vx = a.x - a.px - (b.x - b.px), vy = a.y - a.py - (b.y - b.py);
  const t = Math.max(0, Math.min(1, -(vx * x + vy * y) / (vx * vx + vy * vy || 1)));
  return Math.hypot(x + vx * t, y + vy * t);
}

/** Independent projection onto the built route including every bend. */
function miss(p: XY, path: Path3D): number {
  let best = Infinity;
  for (let i = 1; i < path.pts.length; i++) {
    const a = path.pts[i - 1], b = path.pts[i];
    const dx = b.x - a.x, dy = b.y - a.y, x = p.x - a.x, y = p.y - a.y;
    const u = Math.min(1, Math.max(0, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, (x - dx * u) ** 2 + (y - dy * u) ** 2);
  }
  return Math.sqrt(best);
}

function scanners(hall: BhsHall) {
  return hall.equipment.filter(e => e.kind === 'eds').map(e => ({
    ...e, c: Math.cos(e.heading), s: Math.sin(e.heading),
  }));
}

export interface ScreeningSample {
  id: number;
  time: number;
  x: number;
  y: number;
  floor: number;
  left: number;
  right: number;
  top: number;
}

function initial() {
  const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 30600, roads: false, people: true });
  const network = airport.terminals!.baggageLogistics.network;
  const visit = [...airport.airside.book.visits.values()].find(v => !v.outboundCancelled && !Number.isFinite(v.offBlockAt))!;
  const models = loadModelsFromDisk([...CHECKED_STYLES]);
  const layer = new BaggageLogisticsLayer(models);
  layer.setInside('baggage');
  const yard = (area: string) => new BaggageLogistics(network, new Rng(7), () => visit, () => area, 30600);
  return { visit, layer, network, yard };
}

function check(check: string, location: string, value: Finding['value'], ok: boolean, tolerance: string, remedy: string): Finding {
  return { check, location, value, severity: ok ? 'pass' : 'fail', tolerance, suggestion: ok ? '' : remedy };
}

function mm(n: number): number { return Math.round(n * 1e6) / 1e3; }

/** Read the GPU-bound float32 instance matrices. A good simulation
 * position cannot explain away a missing, duplicated or sideways mesh. */
function batches(layer: BaggageLogisticsLayer) {
  return CHECKED_STYLES.map(name => layer.group.getObjectByName('logistics-interior-bags-' + name) as T.InstancedMesh)
    .filter(Boolean);
}

type Observation = (sample: ScreeningSample) => void;

function exercise(hall: BhsHall, log: BaggageLogistics, layer: BaggageLogisticsLayer, seconds: number,
  scenario: string, mutate?: Observation) {
  const location = hall.id + ' ' + scenario;
  const scanner = scanners(hall);
  const visible = new Set<number>(), entered = new Set<number>(), crossed = new Set<number>();
  const lanes = new Set<number>(), styles = new Set<string>();
  const prev = new Map<number, { distance: number; x: number; y: number }>();
  const submitted = new Map<number, number>(), previous = new Map<number, number>();
  const receipts = [...log.bags()];
  const expected = receipts.map(b => b.sortReadyAt);
  let samples = 0, missing = 0, swept = 0, min = Infinity, back = 0;
  let drift = 0, kinks = 0, centre = 0, floor = 0, maxStep = 0, side = 0;
  let clearance = Infinity, reverse = 0, admission = 0, occupied = 0;
  let trackStart = Infinity, trackEnd = -Infinity;
  const m = new T.Matrix4(), box = new T.Box3(), origin = new T.Vector3();
  const bounds = new T.Matrix4(), basis = new T.Matrix4();

  for (let tick = 1; tick <= seconds / dt; tick++) {
    const time = 30600 + tick * dt;
    log.step(time);
    const here: TrackedLogisticsBag[] = [];
    let waiting = 0, ring = 0;
    for (const b of receipts) {
      const flow = b.screening;
      if (!flow) continue;
      const old = prev.get(b.id);
      if (b.zone !== 'baggage') {
        if (visible.has(b.id)) missing++;
        waiting++;
        continue;
      }
      const { track, distance } = flow;
      visible.add(b.id);
      if (distance >= track.merge) crossed.add(b.id);
      if (distance >= track.sorter) ring++;
      if (old) {
        back = Math.max(back, old.distance - distance);
        maxStep = Math.max(maxStep, Math.hypot(b.x - old.x, b.y - old.y));
        drift = Math.max(drift, Math.hypot(b.px - old.x, b.py - old.y));
      }
      prev.set(b.id, { distance, x: b.x, y: b.y });
      kinks = Math.max(kinks, miss(b, track.path));
      for (const other of here) {
        swept++;
        min = Math.min(min, closestApproach(b, other));
      }
      here.push(b);
    }
    admission = Math.max(admission, waiting);
    occupied = Math.max(occupied, ring);
    if (!here.length) continue;
    // Compare offsets on either side of every half-tick. The case
    // centre can pass a liner between simulation updates.
    for (const alpha of [0.25, 0.75, 1]) {
      const at = time - (1 - alpha) * dt;
      layer.update(log, alpha, 12, at);
      submitted.clear();
      for (const group of batches(layer)) {
        const mesh = group.geometry;
        if (!mesh.boundingBox) mesh.computeBoundingBox();
        for (let i = 0; i < group.count; i++) {
          const id = group.userData.caseIds[i];
          const b = log.bag(id);
          if (!b?.screening) continue;
          submitted.set(id, (submitted.get(id) ?? 0) + 1);
          styles.add(checkedStyle(id));
          group.getMatrixAt(i, m);
          const e = scanner[b.edsLane], { c, s } = e;
          mesh.boundingBox!.getCenter(origin).applyMatrix4(m);
          basis.set(c, 0, -s, -c * e.x - s * e.y, 0, 1, 0, -e.h, s, 0, c, -s * e.x + c * e.y, 0, 0, 0, 1);
          box.copy(mesh.boundingBox!).applyMatrix4(bounds.multiplyMatrices(basis, m));
          const sample = {
            id, time: at, x: origin.x, y: -origin.z, floor: box.min.y,
            left: box.min.z, right: box.max.z, top: box.max.y,
          };
          mutate?.(sample);
          const dx = sample.x - e.x, dy = sample.y - e.y;
          const x = c * dx + s * dy, y = s * dx - c * dy;

          const planX = b.px + alpha * (b.x - b.px), planY = b.py + alpha * (b.y - b.py);
          centre = Math.max(centre, Math.hypot(sample.x - planX, sample.y - planY));
          floor = Math.max(floor, Math.abs(sample.floor + e.h - (b.ph + alpha * (b.h - b.ph)
            + BELT_PART.roller.top - BELT_PART.surface)));
          if (b.stage !== 'edsScanner' || Math.abs(x) > 2.27) continue;
          samples++;
          side = Math.max(side, Math.abs(y));
          lanes.add(b.edsLane);
          if (x < -.5) entered.add(id);
          if (id === 2453) {
            trackStart = Math.min(trackStart, x);
            trackEnd = Math.max(trackEnd, x);
          }
          const prior = previous.get(id);
          if (prior !== undefined) reverse = Math.max(reverse, prior - x);
          previous.set(id, x);
          clearance = Math.min(clearance, sample.left + .265, .265 - sample.right,
            BELT_PART.roller.top + .355 - sample.top);
        }
      }
      for (const b of here) if (submitted.get(b.id) !== 1) missing++;
    }
  }
  const unchanged = receipts.every((b, i) => b.sortReadyAt === expected[i]);
  const checks = [
    check('Screening stays in order', location, [mm(back), mm(reverse), mm(maxStep)],
      back === 0 && reverse < .0002 && maxStep <= conveyorSpeed * dt + 1e-6,
      'No backwards route travel or scanner reversal. A tick covers at most ' + mm(conveyorSpeed * dt) + ' mm.',
      'Release occupied space ahead of the following case, preserving the last pose.'),
    check('Screening case spacing', location, [mm(min), swept],
      swept > 0 && min >= beltSpacing - 1e-6,
      'All continuous centre pairs clear ' + mm(beltSpacing) + ' mm, including at turns.',
      'Wait until the approaching case and its interpolated motion clear the junction.'),
    check('Screening follows the conveyor', location, [mm(kinks), mm(drift), mm(centre), mm(floor)],
      kinks <= .0001 && drift <= .0001 && centre < .0002 && floor < .0002,
      'At most 0.2 mm between rendered centre and motion, floor and roller, or paired tick endpoints.',
      'Sample the connected polyline, then seat the mesh on the roller crown.'),
    check('Scanner throat', location, [mm(clearance), mm(side), samples, lanes.size],
      samples > 0 && clearance > 0 && side < .0002,
      'Centred to 0.2 mm. All three faces clear the 530 × 355 mm aperture.',
      'Check actual submitted corners, the belt axis and case orientation.'),
    check('Screening visibility', location, [missing, visible.size, receipts.length],
      missing === 0 && visible.size === receipts.length && unchanged,
      'One case per admitted receipt at every sample. Preserve all scheduled releases.',
      'Keep the receipt visible after admission. Reserve upstream space instead of hiding an occupied case.'),
  ];
  return { checks, occupied, admission, styles, trackStart, trackEnd, lanes, entered, crossed, receipts };
}

/** A rushed transfer cannot reach the station in the requested 15 s.
 * A second case can catch it while it is still being inspected. Check
 * the actual cart clock and the assigned worker, not only the spline. */
function pickupChecks(log: BaggageLogistics, visit: number): Finding[] {
  const t = 30600, ids = [7101, 7102, 7103];
  const booking = new Map<number, number>(), lifts = new Map<number, number>();
  const delivered = new Set<number>();
  for (const [i, id] of ids.entries()) {
    log.onSortScheduled(id, visit, t, t + 15 + i, t, t + 900,
      { onScreen: i === 0, searched: i === 0, keyed: i === 0 }, i === 0 ? 'transfer' : 'desk');
  }
  let jumps = 0, maximum = 0, missing = 0, simultaneous = 0, delays = 0;
  for (let tick = 0; tick <= 300; tick++) {
    const at = t + tick * dt;
    for (const [i, id] of ids.entries()) if (at === t + 15 + i) {
      log.onMakeUpCart(id, visit, at, i);
      booking.set(id, log.stagedAt(id)!);
    }
    log.step(at);
    let hands = 0;
    for (const id of ids) {
      const b = log.bag(id)!;
      if (b.stage === 'makeUpCart') {
        delivered.add(id);
        continue;
      }
      if (b.zone === 'hidden') {
        if (b.screening?.active || booking.has(id)) missing++;
        continue;
      }
      const jump = Math.hypot(b.x - b.px, b.y - b.py);
      if (jump > conveyorSpeed * dt + 1e-5) jumps++;
      maximum = Math.max(maximum, jump);
      if (b.stage !== 'handlerLift') continue;
      hands++;
      if (lifts.has(id)) continue;
      lifts.set(id, b.makeUpRun!.liftAt);
      if (log.stagedAt(id)! > booking.get(id)! + 1e-5) delays++;
    }
    simultaneous = Math.max(simultaneous, hands);
  }
  const times = [...lifts.values()].sort((a, b) => a - b);
  const spacing = CONFIG.baggageLogistics.handlerLiftSeconds + CONFIG.baggageLogistics.handlerReturnSeconds;
  const turns = times.every((at, i) => !i || at - times[i - 1] >= spacing - 1e-6);
  return [
    check('Physical case pickup', 'T3 transfer and direct feeds', [delivered.size, missing, jumps, mm(maximum)],
      delivered.size === ids.length && missing === 0 && jumps === 0,
      'Three continuous visible feeds to the cart, no movement above belt speed.',
      'Keep the same occupied position through the release and the handler approach.'),
    check('Handler availability', 'T3 shared loading island', [lifts.size, simultaneous, delays],
      lifts.size === ids.length && simultaneous === 1 && delays > 0 && turns,
      'One case at a time with the full lift and return interval. Delay an unreachable pickup.',
      'Check physical arrival and worker availability before counting the case on the cart.'),
  ];
}

/** Target the original burst and a second, independent mix. A caller
 * may corrupt an observation to exercise the detector in a test. */
export function critiqueScreening(mutate?: Observation) {
  const { yard, visit, layer, network } = initial();
  const now = 30600, opens = now + 3000, closes = opens + 1000;
  const hall = network.hallById.get('T3')!;
  const original = yard('F');
  for (const [id, offset, duration, transfer, keyed, review] of openingLane) {
    const start = now + offset;
    original.onSortScheduled(id, visit.id, start, start + duration, opens, closes,
      { keyed: Boolean(keyed), onScreen: review > 0, searched: review === 2 }, transfer ? 'transfer' : 'desk');
    original.bag(id)!.edsLane = 2;
  }
  const first = exercise(hall, original, layer, 25, '08:30 lane 3', mutate);
  const findings = [...first.checks,
    check('Receipt 2453', 'T3 lane 3', [mm(first.trackStart), mm(first.trackEnd)],
      first.trackStart < -.5 && first.trackEnd > .5,
      'The same case traverses both ends of the metre-long scanner tunnel.',
      'Repeat the historical inputs without discarding the trapped case.')];

  const burst = yard('F');
  for (let i = 0; i < 65; i++) {
    burst.onSortScheduled(i + 1, visit.id, now, now + 330 + i * 1.5, opens, closes,
      { keyed: i % 17 === 0, onScreen: i % 5 === 0, searched: i % 15 === 0 }, i % 7 ? 'desk' : 'transfer');
    burst.bag(i + 1)!.edsLane = i % hall.edsLanes.length;
  }
  const load = exercise(hall, burst, layer, 427, '65 simultaneous receipts');
  findings.push(...load.checks,
    check('Screening queue recovery', hall.id,
      [load.admission, load.occupied, load.entered.size, load.crossed.size],
      load.admission > 0 && load.occupied * beltSpacing > .8 * hall.sorterLoop.length
        && load.entered.size === load.receipts.length && load.crossed.size === load.receipts.length,
      'A backed-up inlet, over 80% occupancy and every receipt clears the scanner merge before release.',
      'Give priority to waiting feeds. Keep longer manual routes moving under pressure.'),
    check('Screening variety', hall.id, [load.lanes.size, load.styles.size],
      load.lanes.size === hall.edsLanes.length && load.styles.size === CHECKED_STYLES.length,
      'All scanner lanes and every checked case style.', 'Verify all actual instance batches.'));
  findings.push(...pickupChecks(yard('F'), visit.id));
  return results(findings, [
    '19 recorded starts from the seed 7 T3 scanner queue including receipt 2453.',
    'An oversubscribed three-lane burst with 65 receipts, transfers, manual encoding and both inspection branches.',
    'A rushed transfer and two other receipts share one make-up handler.',
    'Each half-second tick and three submitted poses per tick, including continuous pair clearance.',
  ], [
    'The burst starts at induction. Cases too early for an admission wait at the input.',
    'Direct pickups are tested. Rack entry, shelf releases, cart departure and flight outcomes require the separate integrated replay.',
    'The tunnel clearance uses a conservative oriented bounding box in the scanner frame.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = critiqueScreening();
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.fail) process.exitCode = 1;
}
