import { expect, it } from 'vitest';
import { critiqueBoarding, observeExchange } from '../tools/visual/boarding-critic.ts';

it('keeps the same ticket and stow while only the occupied bank changes', () => {
  const trials = ['AB','DB','AE','DE'].map(bank => observeExchange(bank, 7, 30, 7));
  const { doorTime, pace, seat, serial, stow } = trials[0];
  for (const t of trials) {
    expect(t).toMatchObject({ doorTime, pace, seat, serial, stow, settled:3, finalCount:3 });
    expect(t.closest).toBeGreaterThan(.42);
  }
  expect(trials.map(t=>t.exchanges)).toEqual([[0,0,0],[1,0,0],[0,1,0],[1,1,0]]);
  expect(trials[0].wait).toBe(0);
  for (let i=1; i<trials.length; i++) expect(trials[i].released).toBeGreaterThan(trials[i-1].released);
  const [aisle,middle] = trials[3].steps;
  expect(aisle.start).toBeLessThan(middle.start);
  expect(aisle.outAt).toBeLessThan(middle.edgeAt);
  expect(middle.backAt).toBeLessThan(aisle.returnAt);
  expect(middle.end).toBeLessThan(aisle.end);
});

it('matches observed timing ranges across seeds and recovers on the same path at different display rates', () => {
  const report = critiqueBoarding();
  expect(report.summary.fail, JSON.stringify(report.findings.filter(f=>f.severity==='fail'))).toBe(0);
  expect(report.summary.pass).toBe(8);
});
