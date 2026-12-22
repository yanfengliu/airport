// Issue passes first. Then perturb the reader order without changing a seat.
// An ideal back-to-front or window-to-aisle queue should trip this check.
import { results, type Finding } from './critic-result.ts';
import { pathToFileURL } from 'node:url';
import { cabinOf, type CabinSeat } from '../../src/shared/cabin.ts';
import type { Visit } from '../../src/sim/airside/flights.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { Rng } from '../../src/sim/rng.ts';
import { BoardingCabin } from '../../src/sim/terminal/cabin-traffic.ts';
import { People, ROLE } from '../../src/sim/terminal/people.ts';

type Plane = keyof typeof AIRCRAFT;
export type Entry = {
  party: number; pass: string; seat: string; row: number; group: number;
  bank: string; depth: number; blockers: string[];
};

const bankOf = (s: CabinSeat) => [s.deck, s.row, s.aisle, Math.sign(s.y - s.aisle)].join('/');

export function loadFlight(type: Plane, seed: number, mixed: boolean, reverse = false) {
  const size = AIRCRAFT[type].seats;
  const visit = { id: 74, rotation: { type, paxOut: size } } as Visit;
  const cabin = new BoardingCabin(visit, 1, new Rng(seed));
  const people = new People(size, [], () => 0);
  const rng = new Rng(seed).fork('tickets'), queue = [], tickets = new Map<number, string[]>();
  for (let left = size; left;) {
    const n = mixed ? Math.min(left, rng.pick([1, 1, 1, 2, 2, 3, 4])) : 1;
    const id = people.add(ROLE.passenger, 0, 0, 0, 1.2, 0, 0, n);
    const serial = people.serial[id], { routes, group } = cabin.reserve(serial, n, rng);
    // Copy labels before any admissions so reassignment cannot fool the check.
    tickets.set(serial, routes.map(r => group + '/' + r.seat.label));
    queue.push({ id, group });
    left -= n;
  }
  rng.fork('queue').shuffle(queue);
  if (reverse) queue.reverse();
  queue.sort((a,b) => a.group - b.group);
  for (const { id } of queue) {
    cabin.admit(people, id);
    cabin.receive(people, id);
  }
  return cabin.entered.map(({ party, member, route: { seat: s }, blockers, boardingGroup }) => ({
    party: party.serial, pass: tickets.get(party.serial)![member],
    seat: s.label, row: s.row, group: boardingGroup,
    bank: bankOf(s),
    depth: Math.abs(s.y - s.aisle), blockers: (blockers ?? []).map(p => p.route.seat.label),
  }));
}

export function inspectAdmission(entries: Entry[], capacity: number) {
  const seen = new Map<string, Entry[]>(), finished = new Set<number>();
  let changed = 0, missed = 0, directions = 0, reversals = 0, last = 0, split = 0;
  let conflicts = 0, pairs = 0, doubles = 0;
  for (const [i,p] of entries.entries()) {
    if (p.pass !== p.group + '/' + p.seat) changed++;
    const prior = entries[i-1];
    if (prior && p.party !== prior.party) {
      finished.add(prior.party);
      if (finished.has(p.party)) split++;
      if (prior.group !== p.group) last = 0;
      else if (prior.row !== p.row) {
        const sign = Math.sign(p.row - prior.row);
        if (last) {
          directions++;
          if (sign !== last) reversals++;
        }
        last = sign;
      }
    }
    const bank = seen.get(p.bank) ?? [];
    const inFront = bank.filter(q => q.depth < p.depth);
    if (inFront.length !== p.blockers.length || inFront.some(q => !p.blockers.includes(q.seat))) missed++;
    if (inFront.length >= 2) doubles++;
    // A uniformly shuffled solo group has either arrival order with equal probability.
    for (const q of bank) if (p.group === q.group && p.party !== q.party) {
      pairs++;
      if (q.depth < p.depth) conflicts++;
    }
    bank.push(p);
    seen.set(p.bank, bank);
  }
  const unique = new Set(entries.map(p => p.seat)).size;
  const lost = Math.abs(capacity - entries.length) + entries.length - unique;
  return { changed, lost, split, missed, directions, reversals, conflicts, pairs, doubles };
}

export function critiqueOrder(seeds = [1, 7, 14, 38, 67, 91, 121, 319]) {
  const findings: Finding[] = [];
  let flights = 0, people = 0;
  for (const type of Object.keys(AIRCRAFT) as Plane[]) {
    let changed = 0, lost = 0, split = 0, missed = 0, reversals = 0, directions = 0, doubles = 0;
    let same = 0, conflicts = 0, pairs = 0;
    for (const seed of seeds) {
      for (const mixed of [true,false]) {
        const a = loadFlight(type,seed,mixed), b = loadFlight(type,seed,mixed,true);
        if (a.map(p => p.seat).join() === b.map(p => p.seat).join()) same++;
        for (const row of [a,b]) {
          flights++;
          people += row.length;
          const r = inspectAdmission(row,AIRCRAFT[type].seats);
          changed += r.changed; lost += r.lost; split += r.split; missed += r.missed;
          if (mixed) continue;
          reversals += r.reversals; directions += r.directions; doubles += r.doubles;
          // Use only the original, independent permutations to assess frequency.
          if (row === a) { conflicts += r.conflicts; pairs += r.pairs; }
        }
      }
    }
    const check = (name: string, value: string|number, ok: boolean, tolerance: string, fix: string) =>
      findings.push({ check:name, location:type, severity:ok?'pass':'fail', value, tolerance, suggestion:ok?'':fix });
    check('Pass, group, seat and party', [changed,lost,split,missed].join(' / '), !(changed+lost+split+missed),
      '0 changes, duplicates or losses, split entries and blocker mismatches',
      'Follow the serial from issue through admission and check the earlier seats in each bank.');
    check('Changed boarding order', same, !same, '0 identical queues after reversing each group',
      'The bridge must preserve reader order.');
    check('Row direction reversals', reversals+' / '+directions, directions > 0 && reversals/directions > .32,
      'more than 32% of eligible solo triples', 'Check for front-to-back or back-to-front sorting.');
    // The 4-sigma band is a smoke test. Comparisons sharing a passenger are correlated.
    const tolerance = Math.max(.12, 2/Math.sqrt(Math.max(1,pairs)));
    check('Earlier aisle-side arrivals', conflicts+' / '+pairs, pairs >= 20 && Math.abs(conflicts/pairs-.5) <= tolerance,
      '50% ± '+Math.ceil(100*tolerance)+' points for pairs in one group',
      'Verify seat depth is independent of position in the reader queue.');
    const banks = new Map<string, number>();
    for (const s of cabinOf(AIRCRAFT[type]).seats) banks.set(bankOf(s), (banks.get(bankOf(s)) ?? 0)+1);
    const triple = Math.max(...banks.values()) >= 3;
    check('Two earlier neighbours', doubles, triple ? doubles > 0 : doubles === 0,
      triple ? 'at least one solo traveller blocked by two others' : 'none in a two-seat bank',
      'Check whether the gate is automatically admitting window passengers first.');
  }
  return results(findings, [flights+' full cabins',people+' arrivals','seeds '+seeds.join(', ')],
    ['Controlled reader permutations with solo and mixed parties. This probes admission, not measured airport frequencies.',
      'The same-group direction and depth bounds are sorting alarms. The live replay checks an actual airport queue.']);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = critiqueOrder();
  console.log(JSON.stringify(result,null,2));
  if (result.summary.fail) process.exitCode=1;
}
