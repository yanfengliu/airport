// Pure simulation entity inspection records and human-readable formatting for people, staff,
// flights and baggage. Imports neither three.js nor DOM globals so the simulation and unit tests
// can inspect every live entity deterministically.

import { formatClock } from '../../shared/sun.ts';
import { oddKindOf } from '../../shared/odd-size.ts';
import type { Visit } from '../airside/flights.ts';
import { secondsOfDay } from '../behaviour/time/day.ts';
import { AIRLINE_BY_CODE, DESTINATIONS } from '../fleet.ts';
import type { ClaimBagStatus } from './baggage-claim.ts';
import type { FlightRampSummary, RampBagStatus } from './baggage-ramp.ts';
import { ROLE } from './people.ts';

export interface InspectedBagLink {
  id: number;
  kind: 'checked' | 'odd-size' | 'transfer' | 'carry-on';
  tagLabel: string;
  stageSummary: string;
}

export interface PersonInspection {
  serial: number;
  /** A party wholly on board has a seat record but no walking slot (-1). */
  personId: number;
  seats?: string[];
  belt?: 'Unfastened' | 'Fastening' | 'Fastened' | 'Unfastening';
  cabinClass?: string;
  boardingGroup?: number;
  category: 'passenger' | 'staff';
  roleLabel: string;
  partySize: number;
  now: string;
  headingTo: string;
  location: string;
  visitId: number | null;
  flightSummary: string | null;
  routeSummary: string | null;
  gate: string | null;
  /** The terminal entrance for an international arrival parked at a remote stand. */
  arrivalVia?: string;
  /** A receipt belongs to a travelling party, even after they leave the counter. */
  purchase?: string;
  post: string | null;
  shift: string | null;
  bags: InspectedBagLink[];
  carryOnCount: number;
  handlingBags: number[];
  x: number;
  y: number;
  h: number;
}

export interface BagInspection {
  id: number;
  tagLabel: string;
  kind: 'checked' | 'odd-size' | 'transfer' | 'carry-on';
  kindLabel: string;
  ownerSerial: number | null;
  ownerLabel: string;
  visitId: number | null;
  flightSummary: string | null;
  routeSummary: string | null;
  gate: string | null;
  now: string;
  headingTo: string;
  location: string;
  handler: string | null;
  handlerSerial: number | null;
  handlerWorkerId?: string | null;
  x: number | null;
  y: number | null;
  h: number | null;
}

export interface FlightBaggageSummary extends FlightRampSummary {
  claimOnBelt: number;
  claimWaiting: number;
  claimCollected: number;
}

export interface CaseOwnerRecord {
  serial: number;
  visitId: number;
  direction: 'departing' | 'arriving' | 'transfer';
  checkinPlace?: number;
  checkinServer?: number;
  carousel?: number;
  fromVisitId?: number;
  recordedAt: number;
}

export const STAFF_ROLE_LABELS: Record<number, string> = {
  [ROLE.security]: 'TSA Security Officer',
  [ROLE.agent]: 'Airline Check-in Agent',
  [ROLE.gate]: 'Gate Agent',
  [ROLE.shop]: 'Concessions Staff',
  [ROLE.cleaner]: 'Terminal Custodian',
  [ROLE.ramp]: 'Ramp & Baggage Handler',
  [ROLE.crew]: 'Airline Flight Crew',
  [ROLE.officer]: 'SFO Police Officer',
};

export function clockAt(t: number | undefined): string {
  return t !== undefined && Number.isFinite(t) ? formatClock(secondsOfDay(t)) : '—';
}

export function bagKindOf(id: number, direction?: 'departing' | 'arriving' | 'transfer'): { kind: BagInspection['kind']; kindLabel: string; tagLabel: string } {
  if (id < 0) return { kind: 'carry-on', kindLabel: 'Carry-on bag', tagLabel: 'Carry-on' };
  const odd = oddKindOf(id);
  if (odd === 'golf-bag') return { kind: 'odd-size', kindLabel: 'Odd-size golf bag', tagLabel: `Bag #${id} (Golf)` };
  if (odd === 'ski-bag') return { kind: 'odd-size', kindLabel: 'Odd-size ski bag', tagLabel: `Bag #${id} (Skis)` };
  if (direction === 'transfer') return { kind: 'transfer', kindLabel: 'Transfer checked bag', tagLabel: `Bag #${id}` };
  return { kind: 'checked', kindLabel: 'Checked suitcase', tagLabel: `Bag #${id}` };
}

export function formatFlightBrief(visit: Visit | undefined, direction: 'departing' | 'arriving'): { flight: string; route: string; gate: string } | null {
  if (!visit) return null;
  const r = visit.rotation;
  const airline = AIRLINE_BY_CODE[r.airline]?.name ?? r.airline;
  const gate = visit.stand || '—';
  if (direction === 'departing') {
    const to = DESTINATIONS[r.to];
    return {
      flight: `${airline} ${r.depFlight}`,
      route: `SFO → ${to ? `${to.city} (${r.to})` : r.to} · dep ${clockAt(visit.etd)}`,
      gate,
    };
  }
  const from = DESTINATIONS[r.from];
  return {
    flight: `${airline} ${r.arrFlight}`,
    route: `${from ? `${from.city} (${r.from})` : r.from} → SFO · arr ${clockAt(visit.eta)}`,
    gate,
  };
}

export function describeRampStage(
  status: RampBagStatus,
  gate: string | null,
  fromGate: string | null,
): { now: string; short: string; handler: string | null } {
  const stand = gate ? `Gate ${gate}` : 'assigned gate';
  switch (status.stage) {
    case 'sorting':
      return { now: 'Riding baggage handling conveyor through inline X-ray screening', short: 'In BHS sorting', handler: 'Baggage Handling System' };
    case 'onScreen':
      return { now: 'Under TSA remote X-ray screen review in baggage screening room', short: 'TSA screen review', handler: 'TSA Checked-Baggage Officer' };
    case 'searched':
      return { now: 'Under TSA manual ETD bag inspection in baggage screening room', short: 'TSA manual search', handler: 'TSA Checked-Baggage Officer' };
    case 'keyed':
      return { now: 'At manual tag encoding station in baggage room', short: 'Manual tag encoding', handler: 'Baggage Encoding Clerk' };
    case 'earlyStore':
      return {
        now: `Held in Early Bag Store awaiting flight make-up (opens ${clockAt(status.makeUpOpens)})`,
        short: 'Early Bag Store',
        handler: 'Baggage Handling System',
      };
    case 'makeUp':
      return { now: `On flight make-up belt, being stacked on cart for ${stand}`, short: 'At flight make-up', handler: 'Baggage Make-Up Handler' };
    case 'cartTransit':
      return { now: `On baggage cart en route from bag room to ${stand}`, short: `Cart en route to ${stand}`, handler: 'Apron Baggage Tug Driver' };
    case 'tailToTail':
      return {
        now: `Hot tail-to-tail transfer across apron${fromGate ? ` from Gate ${fromGate}` : ''} to ${stand}`,
        short: `Transfer to ${stand}`,
        handler: 'Apron Transfer Driver',
      };
    case 'loading':
      return { now: `Being loaded into aircraft cargo hold at ${stand}`, short: `Loading at ${stand}`, handler: 'Ramp Loading Crew' };
    case 'stowed':
      return { now: `Stowed in aircraft cargo hold (${stand})`, short: 'Stowed in aircraft hold', handler: 'Aircraft Cargo Hold' };
    case 'offloading':
      return { now: `Being offloaded from aircraft at ${stand} (owner not aboard)`, short: 'Offloading (bag match)', handler: 'Ramp Baggage Crew' };
    case 'unloading':
      return { now: `Being unloaded from arriving aircraft at ${stand}`, short: `Unloading at ${stand}`, handler: 'Ramp Unloading Crew' };
    case 'late':
      return { now: 'Missed flight make-up cut-off; held in bag room for next flight', short: 'Missed make-up', handler: 'Baggage Control' };
    case 'misrouted':
      return { now: 'Misrouted in baggage handling system', short: 'Misrouted', handler: 'Baggage Service' };
    case 'returned':
      return { now: 'Flight cancelled; returning bag to terminal', short: 'Flight cancelled', handler: 'Baggage Service' };
    case 'leftBehind':
      return { now: 'Held in baggage room awaiting rebooking', short: 'Held in bag room', handler: 'Baggage Service' };
  }
}

export function describeClaimStage(
  status: ClaimBagStatus,
  hallName: string,
  beltLabel: string,
  now: number,
): { now: string; short: string; handler: string | null } {
  if (status.lost) {
    return {
      now: status.settled ? 'Reported missing at Baggage Service Office' : 'Delayed / missing from flight arrival',
      short: status.settled ? 'Reported missing' : 'Delayed',
      handler: 'Baggage Service',
    };
  }
  if (status.carried) {
    if (status.swept) return { now: `Carried by baggage service runner from ${beltLabel} to office`, short: 'Swept to office', handler: 'Baggage Service Runner' };
    return { now: `Collected from ${beltLabel} and carried by owner`, short: 'Collected by owner', handler: 'Owner' };
  }
  if (status.lifting) {
    if (status.swept) return { now: `Being lifted off ${beltLabel} by baggage service runner`, short: 'Being swept', handler: 'Baggage Service Runner' };
    return { now: `Being lifted off ${beltLabel} by owner`, short: 'Being picked up', handler: 'Owner' };
  }
  if (status.onBelt) {
    return {
      now: status.party < 0 ? `Circling ${hallName} ${beltLabel} (unclaimed)` : status.swept ? `Circling ${hallName} ${beltLabel} (unclaimed), baggage service runner on the way` : `Circling ${hallName} ${beltLabel}, awaiting owner`,
      short: `On ${beltLabel}`,
      handler: 'Baggage Claim Belt',
    };
  }
  if (now < status.ready) {
    return { now: `In transit from aircraft stand to ${hallName} ${beltLabel}`, short: `To ${beltLabel}`, handler: 'Inbound Baggage Crew' };
  }
  return { now: `Queued on intake belt feeding ${hallName} ${beltLabel}`, short: `Feeding ${beltLabel}`, handler: 'Inbound Baggage Handler' };
}

/** Personal bags keep one key from the curb through the overhead bin. */
export function carryOnKey(serial: number, member: number): number {
  return -(serial * 8 + member + 1);
}

export function decodeCarryOnKey(key: number): { serial: number; member: number } | null {
  if (key >= 0 || !Number.isSafeInteger(key)) return null;
  const raw = -key - 1;
  const member = raw % 8;
  const serial = Math.floor(raw / 8);
  return serial > 0 ? { serial, member } : null;
}
