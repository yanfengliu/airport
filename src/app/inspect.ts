// Picking any aircraft, person (passenger, terminal staff or ramp crew) or baggage item under
// the pointer, and building simulation-grounded inspector cards with cross-entity links.

import * as THREE from 'three';
import type { AircraftLayer } from '../render/dynamic/aircraft-layer.ts';
import type { BaggageLogisticsLayer } from '../render/dynamic/baggage-logistics-layer.ts';
import type { DrawnRampCrew, GseLayer } from '../render/dynamic/gse-layer.ts';
import type { PeopleLayer } from '../render/dynamic/people-layer.ts';
import { formatClock } from '../shared/sun.ts';
import type { Aircraft } from '../sim/airside/aircraft.ts';
import { NOT_YET } from '../sim/airside/flights.ts';
import { secondsOfDay } from '../sim/behaviour/time/day.ts';
import { AIRCRAFT, AIRLINE_BY_CODE, DESTINATIONS } from '../sim/fleet.ts';
import type { Sim } from '../sim/sim.ts';
import type { InspectorInfo, InspectorLink, InspectorValue } from '../ui/inspector.ts';

export type SelectedEntity =
  | { kind: 'aircraft'; id: number }
  | { kind: 'person'; serial: number }
  | { kind: 'bag'; id: number }
  | { kind: 'rampCrew'; key: string }
  | { kind: 'baggageWorker'; id: string };

export interface PickSources {
  aircraft: AircraftLayer;
  people: PeopleLayer;
  gse: GseLayer;
  baggageLogistics: BaggageLogisticsLayer;
  interiors: {
    drawnBags(): { count: number; id: Float64Array; pos: Float32Array };
    positionOfBag(id: number): { x: number; y: number; h: number } | null;
  } | null;
}

export function sameEntity(a: SelectedEntity | null, b: SelectedEntity | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'aircraft' && b.kind === 'aircraft') return a.id === b.id;
  if (a.kind === 'person' && b.kind === 'person') return a.serial === b.serial;
  if (a.kind === 'bag' && b.kind === 'bag') return a.id === b.id;
  if (a.kind === 'rampCrew' && b.kind === 'rampCrew') return a.key === b.key;
  if (a.kind === 'baggageWorker' && b.kind === 'baggageWorker') return a.id === b.id;
  return false;
}

/** How far from the pointer, in CSS pixels, a small aircraft's middle may be and still be picked. */
const PICK_RADIUS = 28;

const scratch = new THREE.Vector3();
const scratchTop = new THREE.Vector3();
const worldPt = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function projectWorld(camera: THREE.Camera, box: DOMRect, x: number, y: number, h: number, out: THREE.Vector3): { sx: number; sy: number; dist: number } | null {
  worldPt.set(x, h, -y);
  const dist = camera.position.distanceTo(worldPt);
  out.copy(worldPt).project(camera);
  if (out.z < -1 || out.z > 1) return null;
  return { sx: box.left + ((out.x + 1) / 2) * box.width, sy: box.top + ((1 - out.y) / 2) * box.height, dist };
}

/** Project any world coordinate `(x, y, h)` to CSS viewport coordinates. */
export function screenOfWorld(camera: THREE.Camera, canvas: HTMLCanvasElement, x: number, y: number, h: number): { x: number; y: number; onScreen: boolean } {
  const box = canvas.getBoundingClientRect();
  worldPt.set(x, h, -y).project(camera);
  return {
    x: box.left + ((worldPt.x + 1) / 2) * box.width,
    y: box.top + ((1 - worldPt.y) / 2) * box.height,
    onScreen: worldPt.z > -1 && worldPt.z < 1 && Math.abs(worldPt.x) < 1 && Math.abs(worldPt.y) < 1,
  };
}

/**
 * The aircraft under the pointer: whichever drawn aircraft the pointer is over, nose to tail and
 * wingtip to wingtip; failing that, one too small on screen to hit whose middle is within reach.
 * Null if none is.
 */
export function pickAircraft(sim: Sim, camera: THREE.Camera, canvas: HTMLCanvasElement, clientX: number, clientY: number, drawn: AircraftLayer): Aircraft | null {
  const box = canvas.getBoundingClientRect();
  pointer.set(((clientX - box.left) / box.width) * 2 - 1, -((clientY - box.top) / box.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = drawn.pick(raycaster);
  if (hit) {
    const a = sim.airside.byIdMap.get(hit.id);
    if (a && a.phase !== 'gone') return a;
  }
  let best: Aircraft | null = null;
  let bestDistance = PICK_RADIUS;
  for (const a of sim.airside.aircraft) {
    if (a.phase === 'gone') continue;
    if (!drawn.projectPoint(a, scratch.set(0, 2, 0), camera) || scratch.z < -1 || scratch.z > 1) continue;
    const x = box.left + ((scratch.x + 1) / 2) * box.width;
    const y = box.top + ((1 - scratch.y) / 2) * box.height;
    const d = Math.hypot(x - clientX, y - clientY);
    if (d < bestDistance) {
      bestDistance = d;
      best = a;
    }
  }
  return best;
}

/**
 * Pick the visible entity under `(clientX, clientY)`: baggage item, person (passenger, terminal
 * staff or outdoor ramp worker) or aircraft, resolved by 3D camera depth and tight hitboxes.
 */
export function pickEntity(
  sim: Sim,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  sources: PickSources,
): SelectedEntity | null {
  const box = canvas.getBoundingClientRect();
  pointer.set(((clientX - box.left) / box.width) * 2 - 1, -((clientY - box.top) / box.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);

  // 1. Aircraft mesh hit (exact 3D distance).
  const meshHit = sources.aircraft.pick(raycaster);
  const hitAircraft = meshHit ? sim.airside.byIdMap.get(meshHit.id) : undefined;
  const aircraftMesh = hitAircraft && hitAircraft.phase !== 'gone' ? { aircraft: hitAircraft, dist: meshHit!.distance } : null;

  const fov = (camera as THREE.PerspectiveCamera).fov ?? 45;
  const pxPerRad = (box.height * 0.5) / Math.tan((fov * Math.PI) / 360);

  // 2. Visible baggage items (belt / pen / ramp bags + carried bags).
  let bestBag: { id: number; dist: number; px: number; carried: boolean } | null = null;
  const scanBags = (batch: { count: number; id: Float64Array; pos: Float32Array } | null | undefined, carried: boolean): void => {
    if (!batch) return;
    for (let i = 0; i < batch.count; i += 1) {
      const o = i * 3;
      const proj = projectWorld(camera, box, batch.pos[o], batch.pos[o + 1], batch.pos[o + 2], scratch);
      if (!proj) continue;
      const radius = Math.max(9, Math.min(22, (0.45 * pxPerRad) / Math.max(1, proj.dist) + 6));
      const d = Math.hypot(proj.sx - clientX, proj.sy - clientY);
      if (d > radius) continue;
      if (!bestBag || proj.dist < bestBag.dist - 0.8 || (Math.abs(proj.dist - bestBag.dist) <= 0.8 && d < bestBag.px)) {
        bestBag = { id: batch.id[i], dist: proj.dist, px: d, carried };
      }
    }
  };
  scanBags(sources.interiors?.drawnBags(), false);
  scanBags(sources.gse.drawnBags(), false);
  scanBags(sources.baggageLogistics.drawnBags(), false);
  scanBags(sources.people.drawnBags(), true);

  // 3. Visible people (terminal, bridge, curb, garage) and outdoor ramp crew.
  let bestPerson: { entity: SelectedEntity; dist: number; px: number } | null = null;
  const dp = sources.people.drawnPeople();
  for (let i = 0; i < dp.count; i += 1) {
    const o = i * 4;
    const x = dp.pos[o], y = dp.pos[o + 1], h = dp.pos[o + 2], height = dp.pos[o + 3];
    const feet = projectWorld(camera, box, x, y, h, scratch);
    const head = projectWorld(camera, box, x, y, h + height, scratchTop);
    if (!feet || !head) continue;
    const minY = Math.min(feet.sy, head.sy);
    const maxY = Math.max(feet.sy, head.sy);
    const span = maxY - minY;
    const padX = Math.max(10, Math.min(28, span * 0.36 + 4));
    const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
    const midX = (feet.sx + head.sx) * 0.5;
    if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
    const clampedY = Math.max(minY, Math.min(maxY, clientY));
    const px = Math.hypot(clientX - midX, clientY - clampedY);
    const dist = (feet.dist + head.dist) * 0.5;
    if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
      bestPerson = { entity: { kind: 'person', serial: dp.serial[i] }, dist, px };
    }
  }
  for (const crew of sources.gse.drawnCrew()) {
    const feet = projectWorld(camera, box, crew.x, crew.y, crew.h, scratch);
    const head = projectWorld(camera, box, crew.x, crew.y, crew.h + 1.72, scratchTop);
    if (!feet || !head) continue;
    const minY = Math.min(feet.sy, head.sy);
    const maxY = Math.max(feet.sy, head.sy);
    const span = maxY - minY;
    const padX = Math.max(10, Math.min(26, span * 0.36 + 4));
    const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
    const midX = (feet.sx + head.sx) * 0.5;
    if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
    const clampedY = Math.max(minY, Math.min(maxY, clientY));
    const px = Math.hypot(clientX - midX, clientY - clampedY);
    const dist = (feet.dist + head.dist) * 0.5;
    if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
      bestPerson = { entity: { kind: 'rampCrew', key: crew.key }, dist, px };
    }
  }
  for (const w of sources.baggageLogistics.drawnWorkers()) {
    const feet = projectWorld(camera, box, w.x, w.y, w.h, scratch);
    const head = projectWorld(camera, box, w.x, w.y, w.h + 1.72, scratchTop);
    if (!feet || !head) continue;
    const minY = Math.min(feet.sy, head.sy);
    const maxY = Math.max(feet.sy, head.sy);
    const span = maxY - minY;
    const padX = Math.max(10, Math.min(26, span * 0.36 + 4));
    const padY = Math.max(8, Math.min(16, span * 0.15 + 4));
    const midX = (feet.sx + head.sx) * 0.5;
    if (Math.abs(clientX - midX) > padX || clientY < minY - padY || clientY > maxY + padY) continue;
    const clampedY = Math.max(minY, Math.min(maxY, clientY));
    const px = Math.hypot(clientX - midX, clientY - clampedY);
    const dist = (feet.dist + head.dist) * 0.5;
    if (!bestPerson || dist < bestPerson.dist - 0.8 || (Math.abs(dist - bestPerson.dist) <= 0.8 && px < bestPerson.px)) {
      bestPerson = { entity: { kind: 'baggageWorker', id: w.id }, dist, px };
    }
  }

  // 4. Depth-aware resolution:
  // Standalone bags (on check-in belts, claim carousels, pens, ramp loaders) beat nearby people
  // when directly clicked; carried bags beat the carrier only when zoomed close enough to separate them.
  const bagHit = bestBag as { id: number; dist: number; px: number; carried: boolean } | null;
  const personHit = bestPerson as { entity: SelectedEntity; dist: number; px: number } | null;
  if (bagHit && (!aircraftMesh || bagHit.dist <= aircraftMesh.dist + 3)) {
    const personWins =
      personHit !== null &&
      bagHit.carried &&
      (bagHit.dist > 85 || personHit.px + 2 < bagHit.px);
    if (!personWins) return { kind: 'bag', id: bagHit.id };
  }
  if (personHit && (!aircraftMesh || personHit.dist <= aircraftMesh.dist + 2.5)) {
    return personHit.entity;
  }
  if (aircraftMesh) return { kind: 'aircraft', id: aircraftMesh.aircraft.id };

  // 5. Fallback small-aircraft center reach when zoomed far out.
  const far = pickAircraft(sim, camera, canvas, clientX, clientY, sources.aircraft);
  return far ? { kind: 'aircraft', id: far.id } : null;
}

/** Live world position `(x, y, h)` of any selected entity for camera Follow and screen projection. */
export function entityWorldPosition(sim: Sim, entity: SelectedEntity, sources: PickSources): { x: number; y: number; h: number } | null {
  if (entity.kind === 'aircraft') {
    const a = sim.airside.byIdMap.get(entity.id);
    return a && a.phase !== 'gone' ? { x: a.x, y: a.y, h: a.alt } : null;
  }
  if (entity.kind === 'person') {
    const drawn = sources.people.positionOfPerson(entity.serial);
    if (drawn) return drawn;
    const t = sim.terminals;
    if (!t) return null;
    const idx = t.personBySerial(entity.serial);
    return idx >= 0 ? { x: t.people.x[idx], y: t.people.y[idx], h: t.people.h[idx] } : null;
  }
  if (entity.kind === 'bag') {
    return (
      sources.interiors?.positionOfBag(entity.id) ??
      sources.baggageLogistics.positionOfBag(entity.id) ??
      sources.gse.positionOfBag(entity.id) ??
      sources.people.positionOfBag(entity.id) ??
      sim.terminals?.bagWorldHint(entity.id, sim.time) ??
      null
    );
  }
  if (entity.kind === 'baggageWorker') {
    const w = sources.baggageLogistics.positionOfWorker(entity.id) ?? sim.terminals?.inspectBaggageWorker(entity.id, sim.time);
    return w ? { x: w.x, y: w.y, h: w.h } : null;
  }
  const crew = sources.gse.positionOfCrew(entity.key);
  return crew ? { x: crew.x, y: crew.y, h: crew.h } : null;
}

const PHASES: Record<string, string> = {
  approach: 'On approach',
  goAround: 'Going around',
  landing: 'Landing',
  taxiIn: 'Taxiing to the gate',
  parked: 'At the gate',
  pushback: 'Pushing back',
  starting: 'Starting engines',
  taxiOut: 'Taxiing out',
  lineUp: 'Lined up',
  takeoff: 'Taking off',
  climb: 'Climbing out',
};

const clock = (t: number): string => (Number.isFinite(t) ? formatClock(secondsOfDay(t)) : '—');

export function describeAircraft(sim: Sim, a: Aircraft, following: boolean): InspectorInfo {
  const v = a.visit;
  const r = v.rotation;
  const airline = AIRLINE_BY_CODE[r.airline];
  const type = AIRCRAFT[r.type];
  const from = DESTINATIONS[r.from];
  const to = DESTINATIONS[r.to];
  // Once its passengers are off at the gate, an aircraft is known by the flight it leaves as.
  const departing = a.phase === 'pushback' || a.phase === 'starting' || a.phase === 'taxiOut' || a.phase === 'lineUp' || a.phase === 'takeoff' || a.phase === 'climb' || (a.phase === 'parked' && v.deplaned >= r.paxIn);
  let doing = PHASES[a.phase] ?? a.phase;
  if (a.phase === 'parked') doing = v.doorsClosed ? 'Doors closed, waiting to push back' : v.boardingOpen ? 'Boarding' : v.deplaned < r.paxIn ? 'Passengers getting off' : 'Turning round';
  if (a.waitingSince >= 0 && a.holdKind && a.phase !== 'parked') doing += `, holding (${a.holdKind})`;
  const rows: [string, InspectorValue][] = [
    ['Now', doing],
    ['Gate', v.stand || '—'],
    ['Runway', (departing ? v.departureRunway : v.arrivalRunway) || a.runwayEnd || '—'],
    ['Arrival', `${r.arrFlight} from ${from.city}: due ${clock(v.sta)}, ${v.onBlockAt !== NOT_YET ? `on stand ${clock(v.onBlockAt)}` : `expected ${clock(Math.max(v.eta, v.queuedEta))}`}`],
    ['Departure', `${r.depFlight} to ${to.city}: due ${clock(v.std)}, ${v.offBlockAt !== NOT_YET ? `off stand ${clock(v.offBlockAt)}` : `expected ${clock(v.etd)}`}`],
    ['Passengers', `${Math.round(v.deplaned)} of ${r.paxIn} off, ${Math.round(v.boarded)} of ${r.paxOut} on`],
    ['Speed', a.speed > 0.5 ? `${Math.round(a.speed * 1.944)} kt${a.alt > 3 ? `, ${Math.round(a.alt * 3.281).toLocaleString('en-US')} ft` : ''}` : 'Standing'],
  ];
  if (sim.terminals) {
    const b = sim.terminals.flightBaggageSummary(v.id, sim.time);
    const parts: string[] = [];
    if (b.unloading > 0) parts.push(`unloading ${b.unloading}`);
    if (b.claimOnBelt > 0) parts.push(`${b.claimOnBelt} on claim belt`);
    if (b.total > 0) {
      const sub: string[] = [];
      if (b.sorting + b.earlyStore > 0) sub.push(`${b.sorting + b.earlyStore} in BHS`);
      if (b.makeUp > 0) sub.push(`${b.makeUp} at make-up`);
      if (b.inTransit > 0) sub.push(`${b.inTransit} on cart`);
      if (b.loading > 0) sub.push(`${b.loading} loading`);
      if (b.loaded > 0) sub.push(`${b.loaded} loaded`);
      parts.push(`${b.total} outbound${sub.length ? ` (${sub.join(', ')})` : ''}`);
    }
    if (parts.length) rows.push(['Baggage', parts.join(' · ')]);
  }
  if (a.phase === 'parked' && v.service) {
    const s = v.service;
    const status = (kind: 'fuel' | 'inspection' | 'cleaning'): string => {
      const w = s.jobs[kind];
      if (w.status === 'done') return 'Complete';
      if (w.status === 'working') return `In progress until ${clock(Math.ceil(w.endsAt / 60) * 60)}`;
      if (!Number.isFinite(w.requestedAt)) return 'After passengers leave';
      if (w.requestedAt > sim.time) return 'Scheduled';
      return 'Crew requested';
    };
    const tonnes = (kg: number): string => (kg / 1000).toFixed(1);
    rows.push(['Fuel uplift', `${tonnes(s.fuelDeliveredKg)} / ${tonnes(s.fuelKg)} t · ${status('fuel')}`],
      [s.followup ? 'Extended inspection' : 'Maintenance inspection', status('inspection')], ['Cabin cleaning', status('cleaning')]);
  }
  if (v.delayNote) rows.push(['Delay', v.delayNote]);
  if (v.goArounds) rows.push(['Go-arounds', String(v.goArounds)]);
  return { kind: 'aircraft', badge: 'Aircraft', title: `${airline?.name ?? r.airline} ${departing ? r.depFlight : r.arrFlight}`, subtitle: `${type.name} · ${r.tail}`, rows, following };
}

function aircraftForVisit(sim: Sim, visitId: number | null): Aircraft | undefined {
  if (visitId === null) return undefined;
  return sim.airside.aircraft.find((a) => a.visit.id === visitId && a.phase !== 'gone');
}

const RAMP_CREW_ROLES: Record<string, { title: string; doing: string }> = {
  handler: { title: 'Ramp Baggage Handler', doing: 'Transferring checked luggage between cart and belt loader' },
  holdHandler: { title: 'Aircraft Hold Loader', doing: 'Stacking checked luggage inside aircraft cargo hold' },
  marshal: { title: 'Wingwalker / Ramp Agent', doing: 'Monitoring aircraft stand and ramp turnaround' },
  fueler: { title: 'Aircraft Refuelling Operator', doing: 'Operating fuel truck / hydrant cart at stand' },
  cleaner: { title: 'Cabin Cleaning Crew', doing: 'Servicing aircraft cabin between flights' },
  mechanic: { title: 'Aircraft Maintenance Technician', doing: 'Performing turnaround line inspection' },
};

export function describeRampCrew(
  sim: Sim,
  crew: DrawnRampCrew,
  following: boolean,
  onSelect: (entity: SelectedEntity) => void,
): InspectorInfo | null {
  const a = sim.airside.byIdMap.get(crew.aircraftId);
  if (!a || a.phase === 'gone') return null;
  const v = a.visit;
  const r = v.rotation;
  const airline = AIRLINE_BY_CODE[r.airline]?.name ?? r.airline;
  const job = sim.terminals?.currentRampJob(v.id, sim.time);
  const meta = RAMP_CREW_ROLES[crew.kind] ?? { title: 'Ramp Ground Crew', doing: 'Servicing parked aircraft at stand' };
  let doing = meta.doing;
  if ((crew.kind === 'handler' || crew.kind === 'holdHandler') && job) {
    if (job.digging) doing = `Offloading no-show luggage (${job.bags} bags) at Gate ${v.stand}`;
    else if (job.direction === 'load') doing = `Loading ${job.bags} checked bags into ${r.depFlight} at Gate ${v.stand}`;
    else doing = `Unloading ${job.bags} arriving bags from ${r.arrFlight} at Gate ${v.stand}`;
  }
  const rows: [string, InspectorValue][] = [
    ['Now', doing],
    ['Assigned stand', v.stand ? `Gate ${v.stand}` : 'Apron stand'],
    ['Aircraft', {
      links: [{
        label: `${airline} ${r.depFlight} (${r.tail})`,
        title: 'Inspect this aircraft',
        onClick: () => onSelect({ kind: 'aircraft', id: a.id }),
      }],
    }],
    ['Location', `SFO Airside Apron · Gate ${v.stand || '—'}`],
  ];
  if ((crew.kind === 'handler' || crew.kind === 'holdHandler') && job?.caseIds.length) {
    rows.push(['Handling bags', {
      text: `${job.caseIds.length} bags in current batch`,
      links: job.caseIds.slice(0, 4).map((id) => ({
        label: `Bag #${id}`,
        title: `Inspect Bag #${id}`,
        onClick: () => onSelect({ kind: 'bag', id }),
      })),
    }]);
  }
  return {
    kind: 'person',
    badge: 'Ramp Staff',
    title: meta.title,
    subtitle: `Gate ${v.stand || '—'} · Airside Apron`,
    rows,
    following,
  };
}

export function describeEntity(
  sim: Sim,
  entity: SelectedEntity,
  following: boolean,
  sources: PickSources,
  onSelect: (next: SelectedEntity) => void,
): InspectorInfo | null {
  if (entity.kind === 'aircraft') {
    const a = sim.airside.byIdMap.get(entity.id);
    if (!a || a.phase === 'gone') return null;
    return describeAircraft(sim, a, following);
  }
  if (entity.kind === 'rampCrew') {
    const crew = sources.gse.positionOfCrew(entity.key);
    return crew ? describeRampCrew(sim, crew, following, onSelect) : null;
  }
  const t = sim.terminals;
  if (!t) return null;

  if (entity.kind === 'baggageWorker') {
    const w = t.inspectBaggageWorker(entity.id, sim.time);
    if (!w) return null;
    const rows: [string, InspectorValue][] = [
      ['Now', w.now],
      ['Heading to', w.headingTo],
      ['Post', w.post],
      ['Shift', w.shift],
    ];
    if (w.flightSummary) {
      const plane = aircraftForVisit(sim, w.visitId);
      rows.push([
        'Flight',
        plane
          ? { links: [{ label: w.flightSummary, title: 'Inspect this aircraft', onClick: () => onSelect({ kind: 'aircraft', id: plane.id }) }] }
          : w.flightSummary,
      ]);
    }
    if (w.bagIds.length) {
      rows.push([
        'Handling bags',
        {
          text: `${w.bagIds.length} active ${w.bagIds.length === 1 ? 'bag' : 'bags'}`,
          links: w.bagIds.slice(0, 6).map((id) => ({
            label: `Bag #${id}`,
            title: `Inspect Bag #${id}`,
            onClick: () => onSelect({ kind: 'bag', id }),
          })),
        },
      ]);
    }
    rows.push(['Location', w.location]);
    return {
      kind: 'person',
      badge: 'Baggage Staff',
      title: w.roleLabel,
      subtitle: `${w.facilityName} · ${w.post}`,
      rows,
      following,
    };
  }

  if (entity.kind === 'person') {
    const p = t.inspectPerson(entity.serial, sim.time);
    if (!p) return null;
    const rows: [string, InspectorValue][] = [
      ['Now', p.now],
      ['Heading to', p.headingTo],
    ];
    if (p.category === 'passenger') {
      if (p.flightSummary) {
        const plane = aircraftForVisit(sim, p.visitId);
        const detail = [p.routeSummary, p.gate ? `Gate ${p.gate}` : null].filter(Boolean).join(' · ');
        rows.push([
          'Flight',
          plane
            ? { text: detail || undefined, links: [{ label: p.flightSummary, title: 'Inspect this aircraft', onClick: () => onSelect({ kind: 'aircraft', id: plane.id }) }] }
            : `${p.flightSummary}${detail ? ` · ${detail}` : ''}`,
        ]);
      }
      if (p.bags.length || p.carryOnCount > 0) {
        const links: InspectorLink[] = p.bags.slice(0, 6).map((b) => ({
          label: `${b.tagLabel} (${b.stageSummary})`,
          title: `Inspect ${b.tagLabel}`,
          onClick: () => onSelect({ kind: 'bag', id: b.id }),
        }));
        const summaryParts: string[] = [];
        if (p.bags.length) summaryParts.push(`${p.bags.length} checked`);
        if (p.carryOnCount > 0) summaryParts.push(`${p.carryOnCount} carry-on`);
        rows.push(['Bags', links.length ? { text: summaryParts.join(' · '), links } : summaryParts.join(' · ')]);
      } else {
        rows.push(['Bags', 'None']);
      }
    } else {
      if (p.post) rows.push(['Post', p.post]);
      if (p.shift) rows.push(['Shift', p.shift]);
      if (p.handlingBags.length) {
        rows.push(['Handling', {
          links: p.handlingBags.slice(0, 6).map((id) => ({
            label: `Bag #${id}`,
            title: `Inspect Bag #${id}`,
            onClick: () => onSelect({ kind: 'bag', id }),
          })),
        }]);
      }
    }
    rows.push(['Location', p.location]);
    return {
      kind: 'person',
      badge: p.category === 'staff' ? 'Staff' : 'Passenger',
      title: p.roleLabel,
      subtitle: `${p.category === 'staff' ? 'Staff' : 'Party'} #${p.serial} · ${p.location}`,
      rows,
      following,
    };
  }

  // Baggage
  const b = t.inspectBag(entity.id, sim.time);
  if (!b) return null;
  const rows: [string, InspectorValue][] = [
    ['Now', b.now],
    ['Heading to', b.headingTo],
  ];
  const ownerAlive = b.ownerSerial !== null && t.personBySerial(b.ownerSerial) >= 0;
  rows.push([
    'Belongs to',
    ownerAlive && b.ownerSerial !== null
      ? { links: [{ label: b.ownerLabel, title: 'Inspect owner', onClick: () => onSelect({ kind: 'person', serial: b.ownerSerial! }) }] }
      : b.ownerLabel,
  ]);
  if (b.flightSummary) {
    const plane = aircraftForVisit(sim, b.visitId);
    const detail = [b.routeSummary, b.gate ? `Gate ${b.gate}` : null].filter(Boolean).join(' · ');
    rows.push([
      'Flight',
      plane
        ? { text: detail || undefined, links: [{ label: b.flightSummary, title: 'Inspect this aircraft', onClick: () => onSelect({ kind: 'aircraft', id: plane.id }) }] }
        : `${b.flightSummary}${detail ? ` · ${detail}` : ''}`,
    ]);
  }
  if (b.handler) {
    const handlerAlive = b.handlerSerial !== null && b.handlerSerial !== b.ownerSerial && t.personBySerial(b.handlerSerial) >= 0;
    const workerAlive = Boolean(b.handlerWorkerId && t.inspectBaggageWorker(b.handlerWorkerId, sim.time));
    rows.push([
      'Handled by',
      handlerAlive && b.handlerSerial !== null
        ? { links: [{ label: b.handler, title: 'Inspect handler', onClick: () => onSelect({ kind: 'person', serial: b.handlerSerial! }) }] }
        : workerAlive && b.handlerWorkerId
          ? { links: [{ label: b.handler, title: 'Inspect baggage staff', onClick: () => onSelect({ kind: 'baggageWorker', id: b.handlerWorkerId! }) }] }
          : b.handler,
    ]);
  }
  rows.push(['Location', b.location]);
  const pos = entityWorldPosition(sim, entity, sources);
  return {
    kind: 'bag',
    badge: 'Baggage',
    title: b.tagLabel,
    subtitle: `${b.kindLabel}${b.flightSummary ? ` · ${b.flightSummary}` : ''}`,
    rows,
    following,
    canFollow: pos !== null,
  };
}
