// Generic service geometry in aircraft-local coordinates. A job follows an actual cart batch,
// either loose cases through the aft hatch or one ULD on a powered loader at the forward hold.
import { airframe } from '../../shared/airframe.ts';
import { CABIN_FLOOR_DEPTH } from '../../shared/cabin.ts';
import type { RampJob } from '../../shared/ramp-baggage.ts';
import type { AircraftType } from '../../sim/fleet.ts';
import { GSE_MODELS, turnaroundLayout, type GsePlace } from './gse-places.ts';

export interface CargoPort {
  x: number; sill: number; outer: number; inner: number; half: number; header: number;
}
type Position = { along: number; side: number; h: number };
type Rig = { port: CargoPort; wide: boolean; loader: GsePlace; tug: GsePlace; cart: GsePlace; head: Position; foot: Position };
const rigs = new WeakMap<AircraftType, Rig>();

export function rampRig(type: AircraftType): Rig {
  const cached = rigs.get(type);
  if (cached) return cached;
  const f = airframe(type), layout = turnaroundLayout(type, false);
  const wide = type.body === 'wide' || type.body === 'super';
  const loader = layout.find(p => p.kind === (wide ? 'kloader' : 'loader'))!;
  // Measured across/along the registered belt-loader: the conveyor runs 0.42 m left of its
  // centreline (x=-0.42 in the source mesh), between z=-3.80 and +3.71.
  const along = loader.along + (wide ? 0 : 0.42);
  // Leave the cabin floor its 8 cm depth and keep a 3 cm web above the opening.
  // The raised ULD is 1.642 m high. The smaller opening fits a crouched handler.
  const ceiling = f.doors.front.sill - CABIN_FLOOR_DEPTH;
  const sill = Math.min(f.zc - f.rz * (wide ? 0.68 : 0.61), ceiling - (wide ? 1.75 : 1.13));
  const port = { x: along, sill, half: wide ? 1.19 : 0.65, header: Math.min(ceiling - 0.03, sill + (wide ? 1.90 : 1.10)),
    outer: f.ry, inner: Math.max(0.08, f.ry - (wide ? 2.48 : 1.2)) };
  const head = { along, side: loader.side + (wide ? 4.07 : 3.71), h: sill };
  const foot = { along, side: loader.side + (wide ? 2.84 : -3.69), h: wide ? 0.55 : 0.985 };
  const trainTurn = wide ? -Math.PI / 2 : Math.PI;
  const car = wide ? 'dolly' : 'cart';
  // The container exchanges sideways at the loader's rear lifting table, clear of the cab.
  // A loose-bag cart presents its open curtain to the handler at the bottom of the belt.
  const cart: GsePlace = { task:'bags', kind:car, along:foot.along + (wide ? 3.38 : 0.2), side:foot.side - (wide ? 0 : 2.55), h:0, turn:trainTurn };
  const hitch = GSE_MODELS[car].front + 0.18 - GSE_MODELS.bagtug.back;
  const tug: GsePlace = { ...cart, kind:'bagtug',
    along:cart.along + Math.cos(trainTurn) * hitch, side:cart.side + Math.sin(trainTurn) * hitch };
  const rig = { port, wide, loader, cart, tug, head, foot };
  rigs.set(type, rig);
  return rig;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
function between(a: Position, b: Position, t: number): Position {
  return { along:a.along + (b.along - a.along) * t, side:a.side + (b.side - a.side) * t, h:a.h + (b.h - a.h) * t };
}
function ease(v: number): number {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
}
function atCart(cart: GsePlace, slot: number): Position {
  // Nine flat cases per layer in the covered cart; a second layer stays below its canopy.
  const tile = slot % 9;
  return { along:cart.along + ((tile % 3) - 1) * 0.60,
    side:cart.side + (Math.floor(tile / 3) - 1) * 0.40, h:0.56 + Math.floor(slot / 9) * 0.23 };
}

export function rampHandling(type: AircraftType, job: RampJob, now: number, out: GsePlace[]): void {
  const r = rampRig(type), fraction = clamp((now - job.startsAt) / (job.endsAt - job.startsAt));
  // An empty/loaded cart reverses the last few metres into position and pulls away at the
  // end. Offset along its own drawbar so the carts and their contents remain hitched.
  const shift = (1 - ease(fraction / 0.10) + ease((fraction - 0.90) / 0.10)) * 4;
  const dx = Math.cos(r.cart.turn) * shift, dy = Math.sin(r.cart.turn) * shift;
  const cart = { ...r.cart, along:r.cart.along + dx, side:r.cart.side + dy };
  out.push(cart, { ...r.tug, along:r.tug.along + dx, side:r.tug.side + dy });
  const t = clamp((fraction - 0.10) / 0.80);
  const stage = job.direction === 'unload' ? t : 1 - t;
  const hold: Position = { along:r.port.x, side:-r.port.inner - (r.wide ? 1.02 : 0.82), h:r.port.sill };
  const put = (kind: GsePlace['kind'], p: Position, turn: number, extras: Partial<GsePlace> = {}) =>
    out.push({ kind, task:'bags', ...p, turn, ...extras });
  // The transfer lip spans the short recess from the aircraft skin to the real loader deck.
  const edge = { ...hold, side:-r.port.outer };
  put('lip', between(edge,r.head,0.5), Math.PI / 2, { length:Math.abs(edge.side - r.head.side), width:r.wide ? 1.9 : 0.63 });
  if (r.wide) {
    const high = { ...r.foot, h:r.port.sill };
    const bedHeight = r.port.sill + (0.55 - r.port.sill) * ease((stage - 0.32) / 0.32);
    out.push({ ...r.loader, lift:bedHeight - 1.53 });
    const onDolly = { along:cart.along, side:cart.side, h:0.55 };
    let unit: Position;
    if (stage < 0.32) unit = between(hold, high, ease(stage / 0.32));
    else if (stage < 0.64) unit = { ...r.foot, h:bedHeight };
    else unit = between(r.foot, onDolly, ease((stage - 0.64) / 0.36));
    // The raised table connects transversely to the adjacent dolly when at roller height.
    if (stage >= 0.64 && stage < 1)
      put('rollers', between(r.foot,onDolly,0.5), 0, { length:Math.abs(onDolly.along - r.foot.along), width:1.40 });
    put('uld',unit,0);
    put('handler',{along:r.loader.along + 1.98,side:r.loader.side - 0.3,h:0},Math.PI,{action:'pickup',workPhase:0.42 + 0.10*Math.sin(stage*2*Math.PI)});
    return;
  }
  out.push({ ...r.loader, lift:r.port.sill - 1.80 });
  const n = job.bags;
  const completed = Math.min(n, Math.floor(stage * n));
  const step = stage * n - completed;
  // The ledger caps a loose-bag batch at sixteen. Every displayed case is owned by this batch.
  // Reach out to the moving belt and withdraw before the next case arrives.
  const receive = ease(step / 0.09) * (1 - ease((step - 0.11) / 0.18));
  put('holdHandler',{along:r.port.x - 0.21,side:-r.port.inner - 0.37,h:r.port.sill},-Math.PI/2,
    {action:'holdReach',workPhase:completed === n ? 0 : receive});
  const suitcase = (p: Position, slot: number, handLock = 0, holdGrip = false, onCart = 1) =>
    put('case',{ along:p.along + 0.28, side:p.side, h:p.h + 0.098 },0,{ tilt:-Math.PI / 2, scale:0.62, slot, caseId:job.caseIds?.[slot], handLock, holdGrip,
      stackWeight:slot>=9 ? onCart : 0, supportingCase:slot>=9 ? job.caseIds?.[slot-9] : undefined });
  for (let i = 0; i < completed; i++) suitcase(atCart(cart,i),i);
  const slot = atCart(cart,Math.min(completed,n-1));
  // Work from the cart's open side. Keep the handler out of the belt chassis and under the
  // open curtain only with their hands, moving back to the foot while the next case comes down.
  const feet = { along:r.foot.along + 0.2, side:r.foot.side - 0.78, h:0 };
  const byCart = { along:slot.along, side:cart.side + 1.20, h:0 };
  const grip = { along:slot.along, side:cart.side + 0.86, h:0.77 };
  const returning = completed === n ? 1 : ease((step - 0.82) / 0.18);
  const action = completed === n ? 'idle' : step < 0.34 ? 'idle' : step < 0.48 ? 'pickup' : step < 0.53 ? 'lift' : step < 0.80 ? 'carry' : 'walk';
  const phase = action === 'pickup' ? clamp((step-0.34)/0.14)*0.64 : action === 'lift' ? clamp((step-0.48)/0.05) :
    action === 'carry' ? clamp((step-0.53)/0.27) : step;
  const handler = step < 0.68 && completed < n ? between(feet,byCart,ease((step-0.47)/0.21)) : between(byCart,feet,returning);
  const facing = Math.PI * (0.5 - ease((step - 0.38) / 0.20) + ease((step - 0.82) / 0.18));
  put('handler',handler,facing,{ action, workPhase:phase });
  if (completed < n) {
    let bag: Position;
    if (step < 0.10) bag = between(hold,r.head,step / 0.10);
    else if (step < 0.45) bag = between(r.head,r.foot,(step-0.10)/0.35);
    else if (step < 0.68) bag = between(r.foot,grip,ease((step-0.45)/0.23));
    else bag = between(grip,slot,ease((step-0.68)/0.14));
    const atHold = step < 0.12;
    // Keep the end grip to the aft side of the opening, including on a long ski bag.
    if (step < 0.18) bag.along -= 0.09 * (1 - ease((step - 0.10) / 0.08));
    const lock = atHold ? 1 - ease((step-0.035)/0.085) : ease((step-0.40)/0.07)*(1-ease((step-0.73)/0.09));
    suitcase(bag,completed,lock,atHold,ease((step-0.68)/0.14));
  }
}
