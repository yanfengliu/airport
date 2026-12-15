import { expect, it } from 'vitest';
import { fingerprintLine, passingDay } from '../tools/sim/fingerprint.ts';

it('only pins complete, successful benchmark days, even if a failed run printed fingerprints', () => {
  const marks = Array.from({length: 24}, (_, i) => i.toString(16).padStart(8, '0'));
  const full = { airside: marks, people: marks };
  const output = fingerprintLine(full) + '\npass: all accounted for\n';
  expect(passingDay('people.ts', 0, output)).toEqual(full);
  expect(passingDay('people.ts', 1, output)).toBeNull();
  expect(passingDay('people.ts', null, output)).toBeNull();
  expect(passingDay('people.ts', 0, output.replace('pass: all accounted for', 'FAIL: missing bag'))).toBeNull();
  expect(passingDay('people.ts', 0, output.replace('people', 'other'))).toBeNull();
  const roads = (n: number) => 'pass: roads flow\n' + fingerprintLine({ roads: marks.slice(0, n) });
  expect(passingDay('roads.ts', 0, roads(23))).toBeNull();
  expect(passingDay('roads.ts', 0, roads(24))).toEqual({ roads: marks });
});
