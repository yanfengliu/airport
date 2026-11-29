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

/** The hold receiver and outside loader use the same fitted human and palm rig. */
export function rampWorker(models: Models) {
  const fitted=models.get(foundryStaff.ramp);
  return fitted?.info.humanBase ? fitted : models.get('baggage-handler-0823f5');
}
