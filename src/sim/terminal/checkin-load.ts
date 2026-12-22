// A family stays at the counter while each case is weighed. The cases
// are still theirs until the clerk accepts this batch. Only the belt
// takes custody then, with one physical exit for each receipt.
import { CONFIG } from '../config.ts';

const { deskTagSeconds: interval, deskBeltSeconds: duration,
  deskLoadSeconds, deskReturnSeconds, deskDwellSeconds } = CONFIG.baggageLogistics;

export interface DeskReceipt {
  id:number;
  at:number;
  place:number;
  server:number;
  index?:number;
  count?:number;
}

export interface CheckinLoad {
  x:number;
  y:number;
  heading:number;
  place:number;
  server:number;
  ids:readonly number[];
  arrived:number;
  release:number;
  period:number;
  paired:boolean;
}

/** Person id and receipt order are stable until service ends, even
 * when the desk changes staff. The queue releases on a tick boundary. */
export function loadAt(x:number, y:number, heading:number, place:number, server:number, ids:readonly number[],
  arrived:number, until:number, members=ids.length):CheckinLoad {
  const release = Math.ceil(until / CONFIG.dt - 1e-8) * CONFIG.dt;
  const period = Math.min(deskLoadSeconds, (release - arrived - deskReturnSeconds) / ids.length);
  // A large family can have one more receipt than travellers. Its
  // lead adult handles both of the first two cases, in that order.
  return {x,y,heading,place,server,ids,arrived,release,period,paired:ids.length>members};
}

/** Zero is the instant the closed case comes to rest on the front scale. */
export function sinceSetDown(load:CheckinLoad, index:number, time:number):number {
  return time - (load.release - deskReturnSeconds - (load.ids.length - 1 - index) * load.period);
}

// A scale, two places on the climb, one on the corner and a fifth on the
// return. One index moves the loaded cases out of the next person's way.
// The time parameter continues into the same drive after acceptance.
export const scaleAge = duration - 4 * interval;
export function loadingAge(load:CheckinLoad, index:number, time:number):number {
  const elapsed = sinceSetDown(load,index,time);
  if (elapsed<0) return -1;
  const behind = load.ids.length - 1 - index;
  const whole = Math.floor(elapsed/load.period);
  if (whole>=behind) return scaleAge + behind*interval;
  // The hand has opened before the belt moves. Stop the case one full
  // pitch ahead while the next member approaches and folds the handle.
  const step = Math.max(0, Math.min(interval, elapsed - whole*load.period - deskDwellSeconds));
  return scaleAge + whole*interval + step;
}

export function acceptedAge(item:DeskReceipt, time:number):number {
  // A receipt on its own can never be visible before its tag. A
  // weighed batch already occupies the desk when the tick advances.
  const since = time - item.at + (item.index ?? 0)*interval;
  if (since < (item.count===undefined ? 0 : -CONFIG.dt) - 1e-8 || time >= item.at+duration) return -1;
  const behind = (item.count ?? 1) - 1 - (item.index ?? 0);
  return Math.max(scaleAge + behind * interval, time - item.at);
}

export function onTakeaway(item:DeskReceipt,time:number):boolean {
  return time >= item.at - (item.index ?? 0)*interval - 1e-8 && time < item.at + duration;
}
