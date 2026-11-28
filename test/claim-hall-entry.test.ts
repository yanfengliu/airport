import { expect, it } from 'vitest';
import { ClaimLine, type ClaimStance, type WaitingSpot } from '../src/sim/terminal/baggage-stands.ts';

it('leaves the front available to a nearby owner while a distant owner walks into a full hall', () => {
  const front: ClaimStance = {x:0,y:0,phase:0,waitCell:0,waitPoint:0,touchPoint:0};
  const rear: WaitingSpot = {x:4,y:0,cell:1,point:1};
  const receiving: WaitingSpot = {x:12,y:0,cell:2,point:2};
  const line = new ClaimLine([front],[rear],[receiving]);
  expect(line.reserve(line.waits,1,1,4,4,0)).toBe(rear);
  expect(line.reserve(line.fronts,2,2,2,462,0,22)).toBeUndefined();
  expect(line.reserve(line.readyWaits,2,2,2,462,0)).toBe(receiving);
  expect(line.reserve(line.fronts,3,3,1,3,0,22)).toBe(front);
  expect(line.reserve(line.fronts,2,2,2,12,0,22)).toBeUndefined();
  line.leave(3);
  line.clearVacated({alive:Uint8Array.of(0,1,1,1),serial:Float64Array.of(0,1,2,3),
    x:Float32Array.of(0,4,12,-4),y:new Float32Array(4)});
  expect(line.reserve(line.fronts,2,2,2,12,0,22)).toBe(front);
});
