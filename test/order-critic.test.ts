import { expect, it } from 'vitest';
import { critiqueOrder, inspectAdmission, loadFlight } from '../tools/visual/order-critic.ts';

it('accepts a regional jet with two seats each side and requires real conflicts on three-seat banks', () => {
  const result = critiqueOrder();
  expect(result.findings.filter(f => f.severity!=='pass')).toEqual([]);
  expect(result.coverage).toContain('352 full cabins');
  expect(result.findings.filter(f => f.check==='Two earlier neighbours' && f.value===0)
    .map(f=>f.location)).toEqual(['E75L']);
});

it('catches a window-first sorted queue, a duplicate, changed passes and missing blockers', () => {
  const rows = loadFlight('A21N',7,false);
  const score = () => inspectAdmission(rows,184);
  expect(score().reversals).toBeGreaterThan(20);
  expect(score().conflicts).toBeGreaterThan(10);
  rows.find(r => r.blockers.length)!.blockers = [];
  expect(score().missed).toBe(1);
  rows.sort((a,b) => a.group-b.group || a.row-b.row || b.depth-a.depth);
  expect(score().reversals).toBe(0);
  expect(score().conflicts).toBe(0);
  rows[1].seat = rows[0].seat;
  expect(score().lost).toBe(1);
  expect(score().changed).toBe(1);
});
