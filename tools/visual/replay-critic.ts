// Judge the actual door record and interpolated cabin poses. Independent of
// image grading so that good pictures cannot excuse an impossible handoff.
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { isDeepStrictEqual as equal } from 'node:util';
import { results, type Finding } from './critic-result.ts';

type Ticket = { serial:number; member:number; seat:string };
type Collection = Ticket & { key:number; row:number; deck:number; side:number; aisle:number; duration:number };
type Check = (location:string, name:string, value:number|string, pass:boolean, tolerance:string, fix:string) => void;
type Walker = Omit<Ticket, 'seat'> & {
  phase:string; x:number; y:number; floor:number; face:number;
  rise?:number; step?:number; belt?:number; bin?:number;
};
type Sample = { ms:number; time:number; poseTime:number; speed:number; row:Record<string,Walker>; exposure:number;
  doorAngle?: number; cases?:Record<string,{ key:number; pose:number[] }> };
type Anchor = {
  collecting?:Collection[]; strip?:string[];
  door:Ticket[]; blockers:string[]; entered:string[]; seat:string; gate:string; seed:number;
  flight:string; tick:number; hudHidden:boolean; aisle:number; rowX:number;
};
type View = {
  camera: { anchor:Anchor; worldMatrix:number[]; projection:number[]; following?:unknown; fov:number;
    quality:{ pixelRatio:number; width:number; height:number; antialias:boolean; shadows:boolean } };
  frames:Sample[]; pausedSample?:Sample & { heldMs:number };
};
export interface BoardingRecord {
  plannedViews?: string[]; arriving?: boolean;
  target:string; gate:string; flight:string; seed:number; start:number; durationMs:number; pauseMs:number;
  viewport:{ width:number; height:number }; views:Record<string,View>;
}

const key = (p: Pick<Ticket,'member'|'serial'>) => p.serial+'/'+p.member;
const hipX = (p: Walker) => p.x+.32*(p.rise ?? 0);
const phases = ['aisle','stowing','waiting','making room','entering row','seated','leaving row','retrieving'];
function valid(p: Walker) {
  return p && phases.includes(p.phase) && [p.x,p.y,p.floor,p.face].every(Number.isFinite) &&
    [p.step,p.rise,p.belt].every(k => k === undefined || (k >= 0 && k <= 1));
}

function removalCheck(view: View, tickets: Collection[], where: string, check: Check) {
  const { frames } = view;
  // In a cutaway a panel can be absent between uses. Judge the
  // measured angles in time order, including reappearances.
  let angle = 0, drop = '', pair = false, moving = '', unknown = '', clear = false;
  let witnessed = 0, rise = false;
  const first = tickets[0], second = tickets[1];
  const down = new Set<string>();
  for (const f of frames) {
    const here = f.ms+' ms';
    if (f.doorAngle !== undefined) {
      const v = f.doorAngle;
      if (!Number.isFinite(v) || v < angle - .01 || v > 90.01) drop ||= here;
      if (witnessed > 0 && v > angle + .01 && f.row[first.seat]?.phase==='retrieving') rise = true;
      if (v >= 89.99) clear = true;
      angle = v;
      witnessed++;
    }
    if (tickets.every(t=>f.cases?.[t.seat]?.pose?.length===16 && Math.abs(f.cases[t.seat].pose[5])<.01)) pair = true;
    for (const t of tickets) {
      const model = f.cases?.[t.seat];
      const carrier = f.row[t.seat];
      if (!model) {
        if (carrier?.phase==='aisle') unknown ||= t.seat+' at '+here;
        continue;
      }
      const pose = model.pose;
      if (model.key!==t.key || pose?.length!==16 || !pose.every(Number.isFinite)) {
        unknown ||= t.seat+' at '+here;
        continue;
      }
      // Long axis vertical on the wheels, horizontal on the shelf.
      const upright = pose[5];
      if (Math.abs(upright)>.01 && !clear) moving ||= t.seat+' at '+here;
      if (t===second && Math.abs(upright)>.01 && f.row[first.seat]?.phase !== 'aisle') moving ||= t.seat+' at '+here;
      if (carrier?.phase==='aisle' && upright>.99) down.add(t.seat);
    }
  }
  check(where,'One hinge stroke',drop || witnessed,witnessed>=2 && rise && clear && !drop,
    'The first carrier lifts the lid and it never lowers during either retrieval', 'Inspect the first angle loss or missing door in this bank.');
  check(where,'Cases travel with their owners',unknown || moving || [...down].join(', '),
    pair && !moving && !unknown && down.size===2,
    'Both horizontal under one lid, upright on the correct carriers, first retrieved before second',
    'Check case identifiers, the measured up axes and clearance from the lip.');
}

function arrivalTimes(samples: Sample[], tickets: Collection[], where: string, check: Check) {
  const ranges: string[] = [];
  let ended = -1;
  let ok = true;
  for (const t of tickets) {
    const shoulder = samples.filter(f=>f.row[t.seat]?.phase==='retrieving');
    if (!shoulder.length) { ok=false; break; }
    const first = shoulder[0].ms, last = shoulder.at(-1)!.ms;
    const times = shoulder.map(f=>f.row[t.seat].bin);
    const continuous = samples.every(f=>f.ms<first || f.ms>last || f.row[t.seat]?.phase==='retrieving');
    if (first<=ended || !continuous || samples.at(-1)?.row[t.seat]?.phase!=='aisle' ||
        !samples.some(f=>f.ms<first && f.row[t.seat]?.phase==='leaving row') ||
        !times.every((n,i)=>n!==undefined && n>=0 && n<=t.duration+1e-6 && (!i || n>=times[i-1]!-1e-6))) ok=false;
    ranges.push(t.seat+' '+first/1000+'–'+last/1000+' s');
    ended = last;
  }
  check(where,'Step out, retrieve and leave',ranges.join(' · '),ok,
    'Two distinct retrievals in order. Each owner steps out and leaves with the case.',
    'Check the shared aisle reservation, bridge holds and start and end of the film.');
}

export function critiqueReplay(record: BoardingRecord) {
  const findings: Finding[] = [], views = Object.entries(record.views);
  const { target, flight, gate, seed, start, durationMs, pauseMs } = record;
  const where = [gate,flight,target].join(' · '), coverage = [where,'seed '+seed];
  const limits = ['Centres include a 32 cm correction for the seated rig. The body check measures joints and grips separately.',
    record.arriving ? 'The hinge and the long axes of both cases come from the rendered instances. A cutaway may hide the panel between uses.' :
      'A clip ends when everyone sits. Later belt fastening is covered by the controlled run.'];
  const check = (location:string, name:string, value:number|string, pass:boolean, tolerance:string, fix:string) =>
    findings.push({ check:name, location, value, severity:pass?'pass':'fail', tolerance, suggestion:pass?'':fix });
  const source = views[0]?.[1], anchor = source?.camera?.anchor;
  const collecting = record.arriving ? anchor?.collecting : undefined;
  const ready = record.arriving ? collecting?.length===2 && !!anchor?.strip?.length :
    !!anchor?.blockers?.length && !!anchor?.door?.length;
  if (!ready || !source?.frames?.length) {
    findings.push({check:record.arriving?'Shared compartment':'Live door record', severity:'unavailable', location:where, value:'No complete queue and row',
      tolerance:record.arriving?'Two adjacent carriers, strip and live poses':'At least one earlier arrival, full door list and live poses',
      suggestion:'Capture a fresh replay with the current recorder.'});
    return results(findings,coverage,limits);
  }
  const { blockers } = anchor;
  const door = collecting ?? anchor.door;
  const seats = collecting ? collecting.map(t=>t.seat) : [...blockers,target];
  const order = seats.map(s => door.findIndex(p => p.seat === s));
  const main = source.frames;
  const listed = door.every(p => Number.isInteger(p.serial) && Number.isInteger(p.member) && p.member >= 0) &&
    new Set(door.map(key)).size===door.length && new Set(door.map(p => p.seat)).size===door.length;
  if (collecting) {
    const bank = collecting[0];
    coverage.push('Shared compartment · '+seats.join(' then '));
    check(where,'Same compartment',seats.join(' and '), listed && bank.seat===target && !!anchor.strip?.includes(target) &&
      collecting.every(p=>p.key===carryOnKey(p.serial,p.member) && p.duration>0 && p.row===bank.row &&
        p.deck===bank.deck && p.aisle===anchor.aisle && p.side===bank.side),
      'Two different owners in one bank with the selected person first',
      'Check the clicked seat, deck, aisle and case identifiers.');
  } else {
    const arrivals = seats.map((s,i) => s+' #'+(order[i]+1)).join(', ');
    coverage.push(arrivals);
    check(where,'Actual door order',arrivals, listed && new Set(seats).size===seats.length &&
      order.every(i => i >= 0) && order.slice(0,-1).every(i => i < order.at(-1)!) &&
      anchor.entered.includes(target) && equal(door.slice(-8).map(p => p.seat),anchor.entered) &&
      (!anchor.strip || anchor.strip.includes(target)),
      'Every neighbour through the door earlier, one seat per person, strip matches last eight',
      'Compare each seat and serial against admission at the door and the visible strip.');
  }
  const matrices = new Set<string>();
  for (const [name,{ camera,frames,pausedSample:p }] of views) {
    const { anchor:a,quality:q } = camera, { width,height } = record.viewport;
    const matrix = (m:number[]) => m?.length===16 && m.every(Number.isFinite);
    const ok = a.seat===target && a.flight===flight && a.seed===seed && a.gate===gate &&
      equal(a.door,anchor.door) && equal(a.blockers,blockers) && equal(a.entered,anchor.entered) &&
      equal(a.collecting,collecting) && equal(a.strip,anchor.strip);
    check(name,'Repeatable flight',frames.length, ok && frames.length===main.length && frames.every((f,i) =>
      f.ms===main[i].ms && equal(f.row,main[i].row)), 'Same people and poses across every angle',
      'Check seed, clicked passenger and pose sampling relative to the fixed tick.');
    if (matrix(camera.worldMatrix)) matrices.add(camera.worldMatrix.map(n=>n.toFixed(4)).join(','));
    check(name,'Camera evidence',q.width+'×'+q.height+' · '+camera.fov+'°',
      !camera.following && a.hudHidden && width===2560 && height===1440 && width===q.width && height===q.height &&
      q.pixelRatio===1 && q.antialias && q.shadows && camera.fov>0 && camera.fov<180 &&
      matrix(camera.worldMatrix) && matrix(camera.projection) && frames.every(f => f.exposure>0 && Number.isFinite(f.exposure)),
      'Native 2560×1440, fixed camera, HUD hidden, matrices and exposure present',
      'Verify the capture buffer, live lens and native quality settings.');
    if (collecting) removalCheck({ camera,frames },collecting,name,check);
    const held = frames.find(f => f.ms===pauseMs);
    check(name,'Pause and resume',p?.heldMs ?? 'missing', !!held && !!p && p.ms===pauseMs && p.heldMs>=750 &&
      equal(p.cases,held.cases) && p.doorAngle===held.doorAngle && p.time===held.time && p.poseTime===held.poseTime && p.speed===0 && equal(p.row,held.row) &&
      frames.at(-1)!.ms>pauseMs && frames.at(-1)!.speed===1,
      'At least 750 ms of zero drift in clock, seat poses and belongings, followed by motion at 1×',
      'Check the pause input, interpolator and fixed-step accumulator.');
    check(name,'Interpolated clock',a.tick, a.tick>0 && frames[0]?.ms===0 && frames.at(-1)?.ms===durationMs &&
      frames.every((f,i) => f.speed===1 && Math.abs(f.time-start-f.ms/1000)<1e-7 &&
        Math.abs(f.poseTime+a.tick-f.time)<1e-7 && (!i || f.ms>frames[i-1].ms && f.ms-frames[i-1].ms<=1000)),
      'Strictly increasing, 1×, pose one simulation tick behind the clock',
      'Inspect the first differing timestamp and replay step size.');
  }
  check(where,'Different viewpoints',matrices.size, matrices.size===views.length && matrices.size>=2 &&
    (!record.plannedViews || equal(Object.keys(record.views),record.plannedViews)),
    'At least two distinct camera transforms', 'Include a wide and an interaction camera.');
  let min = Infinity, at = '', jump = 0, when = '', wrong = '', missing = '';
  for (const [i,f] of main.entries()) {
    for (const [j,s] of seats.entries()) {
      const w = f.row[s], pass = door[order[j]];
      if (!valid(w)) { missing ||= s+' at '+f.ms+' ms'; continue; }
      if (!pass || key(pass)!==key(w)) wrong ||= s+' at '+f.ms+' ms';
      const last = main[i-1]?.row[s];
      if (last && valid(last)) {
        const distance = Math.hypot(hipX(w)-hipX(last),w.y-last.y,w.floor-last.floor);
        // A rig change can move the estimated centre by 8 cm.
        const excess = distance-1.8*(f.ms-main[i-1].ms)/1000;
        if (excess>jump) { jump=excess; when=s+' at '+f.ms+' ms'; }
      }
      for (const other of seats.slice(0,j)) {
        const b = f.row[other];
        if (!valid(b)) continue;
        const d = Math.hypot(hipX(b)-hipX(w),b.y-w.y);
        if (d<min) { min=d; at=other+' and '+s+' at '+f.ms+' ms'; }
      }
    }
  }
  check(where,'Seat ownership',wrong || missing || main.length, !missing && !wrong,
    'Valid poses and same party member at each instant', 'Trace this passenger through the row and seat handoff.');
  check(at || where,'Live separation',min.toFixed(3)+' m', Number.isFinite(min) && min>.42,
    'Centres more than 42 cm apart', 'Inspect the aisle reservation and the return path at this time.');
  check(when || where,'Row discontinuity',Math.round(jump*1000)+' mm', jump<.085 && !missing,
    'Below 85 mm beyond 1.8 m/s, allowing one change of pose origin', 'Review the step pivot and the seated rig origin.');
  if (collecting) arrivalTimes(main,collecting,where,check);
  else {
    const waiting = main.find(f => f.row[target]?.phase==='waiting' && blockers.every(s => f.row[s]?.phase==='making room'));
    const entry = main.find(f => f.row[target]?.phase==='entering row');
    const end = main.at(-1)!;
    const seated = main.find(f => f.row[target]?.phase==='seated');
    const terminal = seats.every(s => end.row[s]?.phase==='seated' && Math.abs(end.row[s].x-anchor.rowX)<.01);
    const back = blockers.map(s => main.find(f => f.ms>(waiting?.ms ?? Infinity) && f.row[s]?.phase==='seated')?.ms);
    check(where,'Wait, cross and sit', [waiting?.ms,entry?.ms,seated?.ms,...back].map(n=>n===undefined?'?':n/1000).join(' / ')+' s',
      !!waiting && !!entry && !!seated && waiting.ms<entry.ms && entry.ms<seated.ms && terminal &&
      back.every(n => n!==undefined && n>entry.ms) && blockers.every(s => {
        if (!main.some(f => f.row[s]?.phase==='making room' && Math.abs(f.row[s].y-anchor.aisle)<.10 &&
          f.ms<=entry.ms && f.row[target]?.phase==='waiting')) return false;
        const w = end.row[s], targetSeat = end.row[target];
        return (w.y-anchor.aisle)*(targetSeat.y-w.y)>0;
      }), 'All blockers step out, window passenger waits, enters and sits, everyone ends in the assigned row',
      'Check independent reservation intervals and the last return to the row.');
  }
  coverage.push(views.length+' angles',main.length+' time samples per view');
  return results(findings,coverage,limits);
}
