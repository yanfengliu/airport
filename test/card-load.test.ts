import { expect, it, vi } from 'vitest';
import { BUSY, highestLoad, QUIET_WAIT, quietCard } from '../tools/visual/card-load.ts';

it('uses the busiest card and recognises missing utilization counters', () => {
  expect(highestLoad('4\r\n19\r\n2\r\n')).toBe(19);
  for (const unknown of ['', ' ', '[N/A]', '4\nN/A', 'NaN', '-1', '110']) expect(highestLoad(unknown)).toBeNull();
});

it('requires a fresh run of five quiet readings inside the deadline', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    for (const busyUntil of [500, QUIET_WAIT]) {
      let time = 0, quiet = 0;
      const load = await quietCard(timeout => {
        expect(timeout).toBeGreaterThan(0);
        expect(time + timeout).toBeLessThanOrEqual(QUIET_WAIT);
        const busy = time < busyUntil;
        time += Math.min(timeout, 100);
        if (!busy) quiet++;
        return busy ? BUSY + 1 : 2;
      }, () => time, async ms => { time += ms; });
      expect(time).toBeLessThanOrEqual(QUIET_WAIT);
      expect(load).toBe(busyUntil === QUIET_WAIT ? BUSY + 1 : 2);
      if (load === 2) expect(quiet).toBeGreaterThanOrEqual(5);
    }
  } finally {
    log.mockRestore();
  }
});
