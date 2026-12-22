import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export const BUSY = 20;
export const QUIET_WAIT = 60_000;

function sample(timeout: number): number | null {
  let text: string;
  try {
    text = execFileSync('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'], {
      encoding: 'utf8', windowsHide: true, timeout: Math.min(timeout, 10_000),
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ETIMEDOUT') throw new Error('Timed out reading GPU load');
    return null;
  }
  return highestLoad(text);
}

export function highestLoad(text: string): number | null {
  const readings = text.trim().split(/\r?\n/);
  if (!readings.every(value => /^\d+$/.test(value.trim()) && Number(value) <= 100)) return null;
  return Math.max(...readings.map(Number));
}

/** Require five quiet samples within the minute. Missing counters leave the frame tests enabled. */
export async function quietCard(read = sample, now = () => performance.now(), pause: (ms: number) => Promise<void> = delay): Promise<number | null> {
  const until = now() + QUIET_WAIT;
  let busy: number | null = null;
  for (;;) {
    let peak = 0;
    for (let i = 0; i < 5; i++) {
      if (i) await pause(Math.min(300, Math.max(0, until - now())));
      const remaining = Math.floor(until - now());
      if (remaining <= 0) return busy;
      const load = read(remaining);
      if (load === null || now() > until) return busy;
      peak = Math.max(peak, load);
    }
    if (peak <= BUSY) return peak;
    busy = peak;
    const remaining = until - now();
    if (remaining <= 0) return busy;
    console.log(`  the GPU is ${busy} % busy with something else; waiting for it before timing frames`);
    await pause(Math.min(3000, remaining));
  }
}
