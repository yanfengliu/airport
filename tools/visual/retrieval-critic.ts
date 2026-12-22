// Countercheck the published disembarkation schedule against each
// compartment's hinge and the roller actually assigned to the party.
import { Matrix4 } from 'three';
import { pathToFileURL } from 'node:url';
import { cabinOf } from '../../src/shared/cabin.ts';
import { overheads, type Locker } from '../../src/shared/cabin-overheads.ts';
import type { Visit } from '../../src/sim/airside/flights.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { Rng } from '../../src/sim/rng.ts';
import { cabinExit } from '../../src/sim/terminal/cabin-exit.ts';
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { LandingCabin, type LandingPassenger } from '../../src/sim/terminal/cabin-traffic.ts';
import { arrivingLids } from '../../src/render/models/cabin-retrieval.ts';
import { binLift } from '../../src/render/models/bin-lift.ts';
import { binPhase } from '../../src/render/models/bin-timing.ts';
import { CHECKED_STYLES, personalStyle, travelModel } from '../../src/render/models/luggage.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';

export function doorChecks(open: number[], first: boolean, removal: number) {
  const issues: string[] = [];
  if (open.length < 2 || removal <= 0 || removal >= open.length ||
      open.some(v => !Number.isFinite(v) || v < 0 || v > 1)) return ['samples'];
  if (first && open[0] !== 0) issues.push('start');
  if (!first && open.some(v => v !== 1)) issues.push('repeat');
  if (open.some((v,i) => i && v < open[i-1])) issues.push('closes');
  if (open[removal] < 1) issues.push('blocked');
  return issues;
}

interface Reach {
  time: number;
  high: number;
  waist: number;
  lifted: boolean;
}

/** Frame the same action as FSEG's normal-flight observations. Start
 * on the rising hand, stop when both hands come back down. Detect an
 * actual removal before accepting a low hand as the end of the action. */
export function handTimes(samples: Reach[]) {
  if (samples.some(s=>!Number.isFinite(s.time+s.high+s.waist))) return;
  const peak = samples.findIndex(s => s.lifted && s.high > s.waist + .35);
  if (peak < 1) return;
  let start = peak, end = peak;
  while (start > 0 && samples[start].high > samples[start].waist + .06) start--;
  while (end < samples.length && samples[end].high > samples[end].waist + .06) end++;
  if (end >= samples.length || samples[start].high > samples[start].waist + .06) return;
  return { start: samples[start].time, end: samples[end].time };
}

const round = (x: number) => Math.round(x * 1000) / 1000;
const cfg = CONFIG.turnaround.cabin;

// First-use identity is judged from the actual reservation times,
// independently of the value assigned to the door by the renderer.
export function critiqueRetrieval(seeds = 8) {
  const records: Finding[] = [];
  const matrix = new Matrix4();
  const models = loadModelsFromDisk(CHECKED_STYLES);
  let opened = 0, shared = 0, flights = 0, violations = 0, overlaps = 0, missing = 0, traces = 0;
  let issue = '', overlap = '';
  const swings: number[] = [], stops: number[] = [];
  for (const type of Object.values(AIRCRAFT)) for (let seed = 1; seed <= seeds; seed++) {
    const visit = { id: seed, rotation: { type: type.id, paxIn: type.seats }, deplaned: 0 } as Visit;
    const rng = new Rng(seed);
    const door = cabinExit(visit, 80, rng);
    let serial = 0;
    const landing = new LandingCabin(visit, 1, door, rng, () => 1+rng.weightedIndex([52,30,11,7]), () => ++serial);
    const cabin = cabinOf(type);
    flights++;
    for (let level = 0; level < cabin.decks.length; level++) {
      const { bySeat } = overheads(cabin, level);
      const work = arrivingLids(landing,bySeat,0,()=>{});
      const uses = new Map<Locker, LandingPassenger[]>();
      for (const party of landing.parties) for (const rider of party.travellers) {
        if (rider.route.seat.deck !== level || !rider.bagTime) continue;
        const bay = bySeat.get(rider.route.seat);
        if (!bay) { missing++; continue; }
        const riders = uses.get(bay.locker) ?? [];
        riders.push(rider);
        uses.set(bay.locker, riders);
      }
      for (const riders of uses.values()) {
        const end = (r: LandingPassenger) => r.freeAt-r.route.length/cfg.aisleSpeed;
        const start = (r: LandingPassenger) => end(r)-r.bagTime;
        riders.sort((a,b)=>start(a)-start(b));
        for (const [i,rider] of riders.entries()) {
          const { seat } = rider.route, dur = rider.bagTime, bay = bySeat.get(seat)!;
          const where = type.id+' '+seat.label+' · seed '+seed;
          if (i && start(rider) < end(riders[i-1])-1e-7) { overlaps++; overlap ||= where; }
          const key = carryOnKey(rider.party.serial, rider.member);
          const roller = travelModel(models,personalStyle(key),key);
          if (!roller || !Number.isFinite(dur) || dur <= 0) { missing++; continue; }
          const lid = work(rider), angles: number[] = [];
          if (i) shared++; else opened++;
          let removal = -1, from = -1, to = -1;
          // Include both endpoints. Sample the full stroke at 30 Hz.
          for (let j=0; j<=Math.ceil(dur*30); j++) {
            const elapsed = Math.min(j/30,dur);
            const phase = binPhase(dur-elapsed,dur,lid);
            const { open, push } = binLift(matrix, roller, bay, seat.x+cfg.rowOffset, true, phase, 0, lid);
            angles.push(open);
            if (open > 0 && from < 0) from = elapsed;
            if (open === 1 && to < 0) to = elapsed;
            if (push < 1 && removal < 0) removal = j;
          }
          traces += angles.length;
          const bad = doorChecks(angles,!i,removal);
          if (bad.length) { violations++; issue ||= where+' · '+bad.join(', '); }
          if (!i) swings.push(to-from);
          stops.push(dur);
        }
      }
    }
  }
  const place = flights+' full flights';
  function count(check: string, value: number, target: string, ok: boolean, suggestion: string, detail = '') {
    records.push({ check, location:detail || place, value, tolerance:target,
      severity:ok ? 'pass' : 'fail', suggestion:ok ? '' : suggestion });
  }
  count('First use of a compartment',opened,'At least one usable compartment per flight',opened>=flights && !!flights,
    'Check cabin and case registration.');
  count('Shared use after the first lift',shared,'At least one shared compartment per flight on average',shared>=flights && !!flights,
    'Check assignment of bags to seats and shelves.');
  count('Missing cases or compartments',missing,'Zero',!missing,'Check each luggage style and the deck index.');
  count('Hinge sequence errors',violations,'One opening, no closing and no removal through the panel',!violations,
    'Follow the first person who opens this bin and the next person to use it.',issue);
  count('Overlapping reservations under one lid',overlaps,'Zero',!overlaps,'Check the order of neighbouring passengers.',overlap);
  const q = (list: number[]) => {
    list.sort((a,b)=>a-b);
    return [.1,.5,.9].map(f=>round(list[Math.round((list.length-1)*f)]));
  };
  if (swings.length) {
    const value = q(swings);
    const ok = Math.abs(value[1]-1) <= .3;
    records.push({ check:'Door travel in seconds',location:place,value,severity: ok ? 'pass' : 'warn',
      tolerance:'10th, 50th, 90th percentiles. Review a median more than 0.3 s from the approximate 1 s reference.',
      suggestion:ok ? '' : 'Check spring speed and the time reserved for the opening stroke.' });
  }
  return results(records,[place+' · '+seeds+' seeds per type',traces+' hinge positions at 30 Hz',
    'Total stop deciles and median in seconds · '+q(stops).join(' / ')],[
    'Full synthetic cabins. This checks reserved use, independent of whether a camera is watching or the bridge is held.',
    'FSEG normal-flight observations (Galea et al., 2024, table 15). Total stops also include turning and extending the handle. The motion report measures the reach separately.',
    'The number of openings depends on the shelf layout and party size. The reference did not specify a starting cabin layout.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const study = critiqueRetrieval();
  console.log(JSON.stringify(study, null, 2));
  if (study.summary.fail || study.summary.unavailable) process.exitCode = 1;
}
