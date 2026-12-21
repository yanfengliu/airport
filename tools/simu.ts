import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Pin just the shared rules we run. A change to another Simu consumer's
// journey format should neither invalidate our morning nor alter the day.
export const SIMU_RULES = ['lines/facility.ts', 'lines/line.ts', 'time/day.ts', 'walking/grid.ts'];
export const SIMU_REVISION = '7838228fe9567a67cd139bb6a6c97119af7f9190';

export function simuFingerprint(root: string): string {
  const hash = createHash('sha256');
  for (const rule of SIMU_RULES) {
    const source = readFileSync(join(root, '../Simu/src', rule), 'utf8');
    hash.update(rule).update(source.replaceAll('\r\n', '\n'));
  }
  return hash.digest('hex');
}
