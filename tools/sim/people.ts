#!/usr/bin/env node
// Run the airport with people in the terminals, headless, and report how they fare.
//
//   node tools/sim/people.ts [--hours 4] [--start 06:00] [--seed 7] [--every 1800]
//
// Every `every` simulated seconds: parties and staff inside, people created, boarded, missed and
// gone, security and check-in waits, bags, and the time a step takes. At the end, the books are
// balanced: everyone created must have boarded, missed, left, or still be inside; nobody walking
// may have made no way for ten minutes, nor anyone stood at another height than the floor's; over a whole day, every reclaim belt must have brought bags
// round; and the run's fingerprints, of the people and of the airside, at every hour
// (tools/sim/fingerprint.ts).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { layoutFrom } from '../../src/shared/layout-from.ts';
import { formatClock } from '../../src/shared/sun.ts';
import { Sim } from '../../src/sim/sim.ts';
import { percentile } from '../../src/sim/behaviour/lines/waits.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { ACT } from '../../src/sim/terminal/people.ts';
import { FOLD_STEPS, type Golden, type Print, fingerprintLine, mark, printSim } from './fingerprint.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const hours = Number(option('hours', '4'));
const seed = Number(option('seed', '7'));
const every = Number(option('every', '1800'));
const [hh, mm] = option('start', '06:00').split(':').map(Number);

const layout = layoutFrom((name) => JSON.parse(readFileSync(join(root, 'public', 'data', `${name}.json`), 'utf8')));
let started = performance.now();
const sim = new Sim(layout, { seed, startTime: hh * 3600 + mm * 60, people: true });
const t = sim.terminals!;
console.log(`built in ${(performance.now() - started).toFixed(0)} ms; ${t.plan.places.length} places; floors ${t.plan.grids.map((g) => g.count).join(' / ')} cells`);

const end = sim.time + hours * 3600;
let nextReport = sim.time;
started = performance.now();
let lastWall = started;
let lastSteps = 0;
const prints: Record<string, Print> = {};
const marks: Golden = {};
const HOUR_STEPS = Math.round(3600 / CONFIG.dt);
// Walkers who make no way. Someone walking a distance field steps to cells ever nearer its goal
// (src/sim/behaviour/walking/steering.ts), and a cell is 2.5 m, which the slowest pace in a crowd
// crosses in well under a minute: making for one cell ten minutes is being stuck, as an arriving
// pair at the head of Customs G's line was for 15 hours on 3 December, sent between the middle of
// a cell and their place in it at every step. Looked at every ten seconds.
const LOOK_STEPS = Math.round(10 / CONFIG.dt);
const NO_WAY = 600;
const makingFor = new Map<number, { serial: number; cell: number; since: number }>();
const madeNoWay = new Set<number>();
// And anyone on a floor, off the bridges, not at its height where they stand: moved straight across
// the step between two buildings' storeys, someone kept the height they left (review 0 of work
// unit 9, F12).
const offHeight = new Set<number>();
const oversold = new Set<number>();
while (sim.time < end) {
  sim.step();
  if (sim.steps % FOLD_STEPS === 0) printSim(prints, sim);
  if (sim.steps % HOUR_STEPS === 0) mark(marks, prints);
  if (sim.steps % LOOK_STEPS === 0) {
    // A transfer has to fit alongside every local traveller booked on this visit.
    for (const v of sim.airside.book.visits.values()) {
      if (v.boarded > Math.min(v.rotation.paxOut, AIRCRAFT[v.rotation.type].seats)) oversold.add(v.id);
    }
    const p = t.people;
    for (let id = 0; id < p.high; id += 1) {
      const cell = p.makingFor(id);
      const was = makingFor.get(id);
      if (cell < 0) makingFor.delete(id);
      else if (!was || was.serial !== p.serial[id] || was.cell !== cell) makingFor.set(id, { serial: p.serial[id], cell, since: sim.time });
      else if (sim.time - was.since >= NO_WAY && !madeNoWay.has(was.serial)) {
        madeNoWay.add(was.serial);
        console.log(`made no way: #${was.serial} at ${p.x[id].toFixed(1)}, ${p.y[id].toFixed(1)} on floor ${p.floor[id]}, making for cell ${cell} since ${formatClock(sim.secondsOfDay - NO_WAY)}`);
      }
      const here = p.alive[id] && p.act[id] !== ACT.bridge && !p.bridge[id] && p.act[id] !== ACT.curb && !p.curb[id] ? (t.plan.grids[p.floor[id]]?.cellAt(p.x[id], p.y[id]) ?? -1) : -1;
      if (here >= 0 && Math.abs(p.h[id] - t.plan.heights[p.floor[id]][here]) > 0.01 && !offHeight.has(p.serial[id])) {
        offHeight.add(p.serial[id]);
        if (offHeight.size <= 5) console.log(`off its floor's height: #${p.serial[id]} at ${p.x[id].toFixed(1)}, ${p.y[id].toFixed(1)} on floor ${p.floor[id]}, ${p.h[id].toFixed(2)} m where the floor is ${t.plan.heights[p.floor[id]][here].toFixed(2)} m, at ${formatClock(sim.secondsOfDay)}`);
      }
    }
  }
  if (sim.time >= nextReport) {
    nextReport += every;
    const s = t.stats;
    const a = t.audit();
    const wall = performance.now();
    const perStep = sim.steps > lastSteps ? (wall - lastWall) / (sim.steps - lastSteps) : 0;
    lastWall = wall;
    lastSteps = sim.steps;
    // Aircraft at their stands past their time, and why: the terminals decide when doors close.
    const overdue = { notDeplaned: 0, boarding: 0, closed: 0, waitingToBoard: 0 };
    for (const a of sim.airside.aircraft) {
      const v = a.visit;
      if (a.phase !== 'parked' || v.etd > sim.time - 900) continue;
      if (v.deplaned < v.rotation.paxIn) overdue.notDeplaned += 1;
      else if (v.doorsClosed) overdue.closed += 1;
      else if (v.boardingOpen) overdue.boarding += 1;
      else overdue.waitingToBoard += 1;
    }
    const tower = sim.airside.tower.stats;
    console.log(`         airside: ldg ${tower.landings} dep ${tower.takeoffs} aircraft ${sim.airside.aircraft.length} longest taxi wait ${Math.round(sim.airside.totals.longestWait)} s; parked past their time: ${JSON.stringify(overdue)}`);
    console.log(
      `${formatClock(sim.secondsOfDay)}  walkers ${t.count} (dep ${a.departingHere} arr ${a.arrivingHere} staff ${a.staffHere})  ` +
        `dep ${s.departing.created} boarded ${s.departing.boarded} missed ${s.departing.missed}  arr ${s.arriving.created} left ${s.arriving.left}  ` +
        `security p95 ${Math.round(percentile(s.security, 0.95) / 60)} min (longest ${Math.round(s.security.longest / 60)})  check-in p95 ${Math.round(percentile(s.checkin, 0.95) / 60)} min  ` +
        `customs p95 ${Math.round(percentile(s.customs, 0.95) / 60)} min  ${perStep.toFixed(2)} ms a step`,
    );
  }
}
const s = t.stats;
const a = t.audit();
console.log(`bags: ${JSON.stringify(s.bags)}`);
console.log(`customs at the way out: ${JSON.stringify(s.customsExit)}`);
console.log(`connections through customs: ${JSON.stringify(s.internationalConnections)}`);
const idle = t.idleBelts();
console.log(`reclaim belts: ${t.fittings.carousels.length - idle.length} of ${t.fittings.carousels.length} brought bags round${idle.length ? `; none came onto ${idle.join(', ')}` : ''}`);
console.log(`takings: ${Object.entries(s.takings).map(([k, v]) => `${k} $${Math.round(v)}`).join(', ')}`);
const shops = t.concessionSummary();
console.log(`concessions: ${JSON.stringify(shops)}`);
const departingBalance = s.departing.created - s.departing.boarded - s.departing.missed - s.departing.cancelled - a.departingHere - a.departingRiding;
console.log(`departing: ${JSON.stringify(s.departing)}; arriving: ${JSON.stringify(s.arriving)}; connecting, among the departing: ${JSON.stringify(s.connecting)}`);
const lines = [...t.queues.entries()].map(([id, q]) => ({ name: t.plan.places[id].name, line: q.line.length, open: q.openServers, of: q.servers.length, longest: Math.round(q.longestWait / 60) })).filter((q) => q.longest > 0).sort((p, q) => q.longest - p.longest).slice(0, 8);
console.log(`longest waits by queue (min): ${lines.map((q) => `${q.name} ${q.longest} (${q.open}/${q.of} open, ${q.line} in line)`).join('; ')}`);
const arrivingBalance = s.arriving.created - s.arriving.left - a.arrivingHere;
console.log(`balance: departing ${departingBalance} unaccounted, arriving ${arrivingBalance} unaccounted; missed ${((100 * s.departing.missed) / Math.max(1, s.departing.boarded + s.departing.missed)).toFixed(2)}% of those whose flight left`);
const landed = t.people.landings;
console.log(`changes of floor: ${landed.count}, of them ${landed.moved} to another storey's cell (${landed.far} more than a cell on, the furthest ${landed.longest.toFixed(1)} m), ${landed.none} with no cell within reach; walks begun off every cell: ${t.people.noCell}; come down with no way to where they went: ${t.noWayDown}`);
console.log(fingerprintLine(marks));
console.log(`ran ${hours} h in ${((performance.now() - started) / 1000).toFixed(1)} s; checksum ${sim.checksum()}`);

// The acceptance criteria for people and bags, judged on this run; exit code 1 if any fails.
const b = s.bags;
const failures: string[] = [];
if (oversold.size) failures.push(`${oversold.size} departures boarded more passengers than booked or seated`);
if (shops.stock + shops.unitsSold !== shops.openingStock + shops.unitsDelivered) failures.push('missing or extra stock at concessions');
const gross = Math.round(shops.revenue * 100);
const cents = (dollars: number[]) => dollars.reduce((sum, x) => sum + Math.round(x * 100), 0);
if (gross !== cents(Object.values(shops.sales)) || gross !== cents(Object.values(s.takings))) failures.push('concession sales disagree across categories and concourses');
if (shops.estimatedRent < 0 || shops.estimatedRent > shops.revenue) failures.push('percentage rent outside gross sales');
const share = (part: number, whole: number): number => part / Math.max(1, whole);
if (departingBalance !== 0) failures.push(`${departingBalance} departing unaccounted`);
if (t.lingering() > 0) failures.push(`${t.lingering()} departing people still inside an hour after their flight left`);
if (arrivingBalance !== 0) failures.push(`${arrivingBalance} arriving unaccounted`);
if (madeNoWay.size) failures.push(`${madeNoWay.size} walking made no way for ten minutes`);
// Nobody is ever on floor cut off from where they walk to, and so sent straight there through
// whatever is in the way: arrivals from C, E and F came down onto floor an airside road cut off
// from their claim hall, and walked across the road, until 3 December.
if (t.people.cutOff > 0) failures.push(`${t.people.cutOff} walks cut off from where they went`);
if (offHeight.size) failures.push(`${offHeight.size} on a floor at another height than its own where they stood`);
// Nobody comes onto a floor with none of it within reach, nor sets off to walk from nowhere near
// its cells, the walk then over at once (review 0 of work unit 9, F10).
if (landed.none > 0) failures.push(`${landed.none} changes of floor with no cell of the new floor within reach`);
if (t.people.noCell > 0) failures.push(`${t.people.noCell} walks begun off every cell of the floor`);
// Those going to another storey come onto it at the nearest cell to where they change floor, by
// stairs, an escalator or a lift: 19.3 m at the most over the day on 4 December, going up from the
// gates' floor to check-in by Boarding Area A's exit.
if (landed.longest > 25) failures.push(`someone put ${landed.longest.toFixed(1)} m from where they changed floor`);
// Nobody comes down from the landside floor with no way down to where they are going (F14).
if (t.noWayDown > 0) failures.push(`${t.noWayDown} came down to the arrivals floor with no way to where they went`);
if (b.pendingOutbound + b.loaded + b.leftBehind + b.misrouted + b.returned + b.offloaded !== b.checked + b.transferAccepted) failures.push('checked bags without an outcome');
if (b.offloaded !== b.handedBack + t.offloadedBagsOut()) failures.push('bags taken off a flight neither handed back nor on their way to their owner');
if (b.collected + b.lost + b.swept + t.arrivingBagsInside() !== b.arrived) failures.push('arriving bags without an outcome');
// Over a whole day every belt the airport lays out is used, the odd-size claim's among them: it was
// not, until 3 December, nothing checked being odd-size.
if (hours >= 24 && idle.length) failures.push(`${idle.length} reclaim belts never used`);
// Over a whole day customs at the way out sends parties to secondary and looks in their bags, at
// the X-ray and on the benches: it never did, until 3 December.
const c = s.customsExit;
if (hours >= 24 && (c.xrayed === 0 || c.opened === 0)) failures.push('no bags looked in at secondary\'s X-ray or on its benches');
if (c.xrayed + c.opened > c.referred || c.bags < c.xrayed + c.opened) failures.push('more parties through secondary than were sent, or fewer bags looked in than parties');
if (share(s.departing.missed, s.departing.boarded + s.departing.missed) >= 0.02) failures.push('2% or more missed their flight');
if (share(s.connecting.missed, s.connecting.boarded + s.connecting.missed) >= 0.02) failures.push('2% or more missed their connection');
const through = s.internationalConnections;
if (hours >= 24 && (!through.rechecked || !through.boarded)) failures.push('no re-checked bags or onward boardings after customs');
if (through.cleared > through.booked || through.screened > through.cleared || through.boarded > through.screened ||
    through.boarded + through.missed + through.cancelled > through.cleared) failures.push('inconsistent onward journeys through customs');
// Over a whole day bags go through the bag room's make-ups on carts, some through its early store,
// and bags changing planes both ways, sorted and straight across: they only waited, until 3 December.
if (hours >= 24 && (b.carts === 0 || b.stored === 0 || b.tailToTail === 0 || b.sortedTransfers === 0)) failures.push('no bags out of the make-ups on carts, kept in the early bag store, or changing planes both ways');
if (b.carted > b.carts * CONFIG.sorting.cart) failures.push('carts out of the make-ups with more bags than they take');
// A bag sent on a later flight, having missed its own, reaches its owner late: mishandled too.
if (share(b.leftBehind + b.misrouted + b.lost + b.sentOn, b.checked + b.transferAccepted + b.arrived) >= 0.01) failures.push('1% or more of bags mishandled');
if (percentile(t.waitsWithLines('checkpoint'), 0.95) >= 30 * 60) failures.push('the 95th-percentile security wait, those still in line counted, is 30 minutes or more');
// Everyone who drives to a terminal's garage parks in it: Garage A, its copies of the kit's car park
// cut back further as they were first laid within its outline (10 December), had fewer open stalls
// than the cars a garage keeps, and 230 a day went in without parking.
if (t.garageWalks.stats.departingWithoutCar > 0) failures.push(`${t.garageWalks.stats.departingWithoutCar} drove to a garage and went in without parking, no stall free`);
console.log(failures.length ? `FAIL: ${failures.join('; ')}` : `pass: everyone and every bag accounted for${hours >= 24 ? ', every reclaim belt used, bags looked in at secondary, bags through the make-ups and changing planes both ways' : ''}, everyone driving to a garage parked, nobody walking stuck or cut off or off the floor's height or coming onto a floor with none in reach, misses, mishandling and security waits within their limits`);
process.exit(failures.length ? 1 : 0);
