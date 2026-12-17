import { expect, it } from 'vitest';
import type { Stand } from '../src/shared/layout.ts';
import { CONFIG } from '../src/sim/config.ts';
import { DAY, type Rotation } from '../src/sim/schedule.ts';
import { recoverStands } from '../src/sim/stand-recovery.ts';

function bay(id: string, span: number, x: number): Stand {
  return { id, span, area: id[0], contact: true, node: x, x, y: 0, heading: 0 };
}
function turn(id: number, stand: string, type: string, arr: number, dep: number): Rotation {
  return { id, stand, type, arr, dep, airline: 'UA', tail: 'N' + id, paxIn: 80, paxOut: 76,
    from: 'LAX', to: 'LAX', arrFlight: 'UA ' + id, depFlight: 'UA ' + (id + 10), customs: false, internationalOut: false };
}

it('can exchange two gates when a widebody needs the only wide turn and a smaller jet stays past midnight', () => {
  const day = [turn(0, 'F11', 'B789', 300, 4000), turn(1, 'F16', 'A320', DAY - 1800, DAY + 1500)];
  recoverStands(day, [bay('F11', 38, 1), bay('F16', 80, 2)], new Map());
  expect(day.map(r => [r.designStand, r.stand])).toEqual([['F11', 'F16'], ['F16', 'F11']]);
});

it('reserves a shared line through the pushback buffer, including across the end of a day', () => {
  const bays = [bay('F11', 38, 1), bay('F16', 80, 2), bay('F16A', 38, 3), bay('F21', 80, 4)];
  const { before, after } = CONFIG.schedule.standBuffer;
  const conflicts = new Map([['F16', ['F16A']], ['F16A', ['F16']]]);
  for (const gap of [-1, 0]) {
    const day = [turn(0, 'F11', 'B789', 400 + before + after + gap, 9000), turn(1, 'F16A', 'A320', DAY - 3000, DAY + 400)];
    recoverStands(day, bays, conflicts);
    expect(day.map(r => r.stand)).toEqual([gap < 0 ? 'F21' : 'F16', 'F16A']);
  }
});

it('does not displace a passenger flight into an occupied alternate or send customs to a domestic pier', () => {
  const bays = [bay('D16', 38, 1), bay('D12', 80, 2), bay('A7', 80, 3), bay('A7B', 38, 4), bay('G4', 80, 5)];
  const first = turn(0, 'D16', 'B77W', 3000, 9500);
  first.customs = true;
  const day = [first, turn(1, 'A7B', 'A320', 6000, 11000)];
  recoverStands(day, bays, new Map([['A7', ['A7B']], ['A7B', ['A7']]]));
  expect(day.map(r => r.stand)).toEqual(['G4', 'A7B']);
});

it('when every bay is busy, keeps the turn limit hard and puts the least overlap on the plan', () => {
  const day = [turn(0, 'F11', 'B789', 5000, 15000), turn(1, 'F16', 'B789', 400, 6800), turn(2, 'F21', 'B789', 6300, 14500)];
  recoverStands(day, [bay('F11', 38, 1), bay('F16', 80, 2), bay('F21', 80, 3)], new Map());
  // There are three jets for two gates for 500 seconds. Moving the
  // earlier jet to F21 leaves exactly that unavoidable overlap, instead
  // of its 1,800 seconds with the displaced jet on F16.
  expect(day.map(r => r.stand)).toEqual(['F16', 'F21', 'F21']);
  expect(day[1].dep - day[2].arr).toBe(500);
  expect(day.map(r => r.arr)).toEqual([5000, 400, 6300]);
});

it('frees the neighbours of a shared line when its occupant moves to the other paint', () => {
  // E10A rules out E8 and E10, which can themselves be used together.
  // E10 can take the A320, but is too narrow for either 757.
  const bays = [bay('E8', 39, 1), bay('E10A', 65, 2), bay('E10', 36, 3), bay('D16', 38, 4)];
  const conflicts = new Map([['E8', ['E10A']], ['E10A', ['E8', 'E10']], ['E10', ['E10A']]]);
  const day = [turn(0, 'D16', 'B752', 400, 3600), turn(1, 'E10A', 'A320', 1000, 10400), turn(2, 'D16', 'B752', 3000, 6000)];
  recoverStands(day, bays, conflicts);
  expect(day.map(r => r.stand)).toEqual(['D16', 'E10', 'E8']);
});
