import type { Models } from './library.ts';

// Original roles from Form Foundry's airport-people pack. These adults share the
// existing terminal simulation, including its separately cast younger children.
export const foundryPassengers = [
  'business-flyer', 'backpacker-traveller', 'vacation-tourist', 'winter-ski-traveller',
  'commuter-student', 'senior-traveller', 'family-parent-traveller', 'luxury-first-class-guest',
  'athlete-team-traveller', 'photographer-traveller',
] as const;

export const foundryStaff = {
  security: 'tsa-security-officer', agent: 'gate-check-in-agent', gate: 'gate-check-in-agent',
  shop: 'duty-free-clerk', cleaner: 'airport-janitor', ramp: 'ramp-baggage-handler',
  crew: 'flight-attendant', officer: 'customs-border-officer',
} as const;

/** The working clothes follow the person's post, even when a second
 * variant comes from the same fitted body. The order is also the order
 * of the wardrobe contact sheet. */
export const staffOutfits = {
  [foundryStaff.agent]: 'desk', 'check-in-agent-229fce': 'desk',
  [foundryStaff.crew]: 'cabin', 'flight-attendant-befaf4': 'cabin', 'airline-pilot-63226a': 'pilot',
  [foundryStaff.security]: 'security', 'airport-security-officer-8fd38a': 'security',
  [foundryStaff.officer]: 'officer', 'police-officer-1cc379': 'officer',
  [foundryStaff.ramp]: 'ramp', 'baggage-handler-0823f5': 'ramp',
  [foundryStaff.cleaner]: 'cleaner', 'barista-505240': 'cafe',
  [foundryStaff.shop]: 'store', 'shopkeeper-be5547': 'store',
} as const;

export type Uniform = typeof staffOutfits[keyof typeof staffOutfits];
export function uniformFor(id: string): Uniform | undefined {
  return Object.hasOwn(staffOutfits,id) ? staffOutfits[id as keyof typeof staffOutfits] : undefined;
}

/** The hold receiver and outside loader use the same fitted human and palm rig. */
export function rampWorker(models: Models) {
  const fitted=models.get(foundryStaff.ramp);
  return fitted?.info.humanBase ? fitted : models.get('baggage-handler-0823f5');
}
