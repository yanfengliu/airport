// Judge the actual door record and interpolated cabin poses. Independent of
// image grading so that good pictures cannot excuse an impossible handoff.
import { isDeepStrictEqual as equal } from 'node:util';
import { results, type Finding } from './critic-result.ts';

type Ticket = { serial:number; member:number; seat:string };
type Walker = Omit<Ticket, 'seat'> & {
  phase:string; x:number; y:number; floor:number; face:number;
  rise?:number; step?:number; belt?:number; bin?:number;
};
type Sample = { ms:number; time:number; poseTime:number; speed:number; row:Record<string,Walker>; exposure:number };
type Anchor = {
  door:Ticket[]; blockers:string[]; entered:string[]; seat:string; gate:string; seed:number;
  flight:string; tick:number; hudHidden:boolean; aisle:number; rowX:number;
};
type View = {
  camera: { anchor:Anchor; worldMatrix:number[]; projection:number[]; following?:unknown; fov:number;
    quality:{ pixelRatio:number; width:number; height:number; antialias:boolean; shadows:boolean } };
  frames:Sample[]; pausedSample?:Sample & { heldMs:number };
};
export interface BoardingRecord {
  target:string; gate:string; flight:string; seed:number; start:number; durationMs:number; pauseMs:number;
  viewport:{ width:number; height:number }; views:Record<string,View>;
}

const key = (p: Pick<Ticket,'member'|'serial'>) => p.serial+'/'+p.member;
const hipX = (p: Walker) => p.x+.32*(p.rise ?? 0);
const phases = ['aisle','stowing','waiting','making room','entering row','seated'];
function valid(p: Walker) {
  return p && phases.includes(p.phase) && [p.x,p.y,p.floor,p.face].every(Number.isFinite) &&
    [p.step,p.rise,p.belt].every(k => k === undefined || (k >= 0 && k <= 1));
}

export function critiqueReplay(record: BoardingRecord) {
  const findings: Finding[] = [], views = Object.entries(record.views);
  const { target, flight, gate, seed, start, durationMs, pauseMs } = record;
  const where = [gate,flight,target].join(' · '), coverage = [where,'seed '+seed];
  const limits = ['Centres include a 32 cm correction for the seated rig. The body check measures joints and grips separately.',
    'A clip ends when everyone sits. Later belt fastening is covered by the controlled run.'];
  const check = (location:string, name:string, value:number|string, pass:boolean, tolerance:string, fix:string) =>
    findings.push({ check:name, location, value, severity:pass?'pass':'fail', tolerance, suggestion:pass?'':fix });
  const source = views[0]?.[1], anchor = source?.camera?.anchor;
  if (!anchor?.blockers?.length || !source.frames?.length || !anchor.door?.length) {
    findings.push({check:'Live door record', severity:'unavailable', location:where, value:'No complete queue and row',
      tolerance:'At least one earlier arrival, full door list and live poses',
      suggestion:'Capture a fresh replay with the current recorder.'});
    return results(findings,coverage,limits);
  }
  const { door,blockers } = anchor;
  const seats = [...blockers,target], order = seats.map(s => door.findIndex(p => p.seat === s));
  const main = source.frames;
  const arrivals = seats.map((s,i) => s+' #'+(order[i]+1)).join(', ');
  coverage.push(arrivals);
  const listed = door.every(p => Number.isInteger(p.serial) && Number.isInteger(p.member) && p.member >= 0) &&
    new Set(door.map(key)).size===door.length && new Set(door.map(p => p.seat)).size===door.length;
  check(where,'Actual door order',arrivals, listed && new Set(seats).size===seats.length &&
    order.every(i => i >= 0) && order.slice(0,-1).every(i => i < order.at(-1)!) &&
    anchor.entered.includes(target) && equal(door.slice(-8).map(p => p.seat),anchor.entered),
    'Every neighbour through the door earlier, one seat per person, strip matches last eight',
    'Compare each seat and serial against admission at the door and the visible strip.');
  const matrices = new Set<string>();
  for (const [name,{ camera,frames,pausedSample:p }] of views) {
    const { anchor:a,quality:q } = camera, { width,height } = record.viewport;
    const matrix = (m:number[]) => m?.length===16 && m.every(Number.isFinite);
    const ok = a.seat===target && a.flight===flight && a.seed===seed && a.gate===gate &&
      equal(a.door,door) && equal(a.blockers,blockers) && equal(a.entered,anchor.entered);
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
    const held = frames.find(f => f.ms===pauseMs);
    check(name,'Pause and resume',p?.heldMs ?? 'missing', !!held && !!p && p.ms===pauseMs && p.heldMs>=750 &&
      p.time===held.time && p.poseTime===held.poseTime && p.speed===0 && equal(p.row,held.row) &&
      frames.at(-1)!.ms>pauseMs && frames.at(-1)!.speed===1,
      'At least 750 ms of zero drift in clock, seat poses and belongings, followed by motion at 1×',
      'Check the pause input, interpolator and fixed-step accumulator.');
    check(name,'Interpolated clock',a.tick, a.tick>0 && frames[0]?.ms===0 && frames.at(-1)?.ms===durationMs &&
      frames.every((f,i) => f.speed===1 && Math.abs(f.time-start-f.ms/1000)<1e-7 &&
        Math.abs(f.poseTime+a.tick-f.time)<1e-7 && (!i || f.ms>frames[i-1].ms && f.ms-frames[i-1].ms<=1000)),
      'Strictly increasing, 1×, pose one simulation tick behind the clock',
      'Inspect the first differing timestamp and replay step size.');
  }
  check(where,'Different viewpoints',matrices.size, matrices.size===views.length && matrices.size>=2,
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
  coverage.push(views.length+' angles',main.length+' time samples per view');
  return results(findings,coverage,limits);
}
