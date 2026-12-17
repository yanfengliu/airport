// The distribution matters. Giving every flight the same speed can match the
// median and still miss both the slow cabins and the early surge in the aisle.
import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { cabinExit, nextParty } from '../src/sim/terminal/cabin-exit.ts';
import { LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { bridgeTail } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const { rotations } = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 4 * 3600, people: false, roads: false });
const singles = rotations.filter(r => !r.customs && AIRCRAFT[r.type].body === 'narrow');

it.each(['door', 'rows'])('matches first-minute exits and the next two minutes with the %s model', model => {
  const bins: number[][] = [[], [], []];
  const step = (seconds: number) => Math.ceil(seconds / CONFIG.dt) * CONFIG.dt;
  let byEight = 0;
  for (let seed = 7; seed < 37; seed++) for (const rotation of singles) {
    const base = new Rng(seed), party = base.fork((model === 'door' ? 'parties ' : 'inbound cabin ') + rotation.id);
    const visit = { id: rotation.id, rotation, deplaned: 0 };
    const cabin = cabinExit(visit, 0, base.fork('terminals'));
    const group = () => 1 + party.weightedIndex([52, 30, 11, 7]);
    let serial = 0;
    const rows = model === 'rows' ? new LandingCabin(visit, 1, cabin, party, group, () => ++serial) : undefined;
    const counts = [0, 0, 0];
    let last = 0, free = 0;
    for (let n = 0; n < rotation.paxIn;) {
      last = Math.max(step(cabin.due), free);
      const { size, bags } = rows ? rows.release(cabin, last) : { size: Math.min(group(), rotation.paxIn - n), bags: 0 };
      const speed = party.range(1.1, 1.45) * (size >= 3 ? 0.88 : 1);
      free = last + step((bridgeTail(size, bags) + CONFIG.turnaround.bridge.gap) / speed);
      if (last < 180) counts[Math.floor(last / 60)] += size;
      if (!rows) nextParty(cabin, size, last);
      n += size;
    }
    counts.forEach((count, i) => bins[i].push(count));
    if (last <= 8 * 60) byEight++;
  }
  const n = bins[0].length;
  expect(n).toBeGreaterThan(9000);
  for (const b of bins) b.sort((x, y) => x - y);
  for (const [i, target] of [18, 23, 29].entries()) {
    const observed = bins[0][Math.round((i + 1) * (n - 1) / 4)];
    expect(Math.abs(observed - target)).toBeLessThanOrEqual(1);
  }
  expect(bins[1][n / 2]).toBeGreaterThan(bins[0][n / 2]);
  expect(bins[2][n / 2]).toBeGreaterThan(bins[1][n / 2]);
  expect(Math.abs(byEight / n - 0.91)).toBeLessThan(0.04);
}, 30_000);

it('starts with the first party after a late bridge and never takes from another flight or the parent stream', () => {
  const rng = new Rng(103), copy = new Rng(103);
  const visit = { id: 5, rotation: singles[0] };
  const early = cabinExit(visit, 10, rng), late = cabinExit(visit, 10, rng);
  const other = cabinExit({ ...visit, id: 8 }, 10, rng);
  expect(other.aisle?.rate).not.toBe(late.aisle?.rate);
  nextParty(early, 3, 10);
  nextParty(other, 4, 30);
  nextParty(late, 3, 140);
  expect(late.due).toBeGreaterThan(140);
  expect(late.due - early.due).toBeCloseTo(130, 7);
  expect(rng.next()).toBe(copy.next());
});

it('retains the separate customs and multi-door or regional rates', () => {
  for (const [type, customs] of [['A320', true], ['B77W', false], ['E75L', false], ['A359', true]] as const) {
    const cabin = cabinExit({ id: 8, rotation: { ...singles[0], type, customs } }, 100, new Rng(7));
    expect(cabin.aisle).toBeUndefined();
    nextParty(cabin, 3, 100);
    const rules = CONFIG.turnaround.deplaning;
    expect(cabin.due).toBeCloseTo(100 + 3 * (customs ? rules.international : rules.domesticPerDoor / AIRCRAFT[type].doors));
  }
});
