import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('detects planted image, camera and motion faults and accepts the matched controls', () => {
  const result = execFileSync(process.execPath, ['tools/visual/lens-critic.mjs', '--self-test'], {
    encoding: 'utf8', windowsHide: true,
  });
  const { pairs, checks, missing } = JSON.parse(result);
  expect(missing).toBe('rejected');
  expect(pairs).toBeGreaterThanOrEqual(20);
  expect(checks).toEqual(expect.arrayContaining([
    'Black clipping', 'White clipping', 'Transparent pixels', 'Flat fill', 'Lightness range', 'Colour separation',
    'Subject contrast', 'Alternating lines', 'Edge definition', 'Subject margin', 'Subject scale',
    'Frame change', 'Motion burst', 'Interrupted movement', 'Reversing pixels',
    'Depth instability', 'Unpaused pixels', 'Movie timeline', 'Exposure step',
  ]));
});
