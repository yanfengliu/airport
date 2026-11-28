// A bounded, flight-owned work receipt. The terminal ledger supplies actual checked bag counts.
export interface RampJob {
  direction: 'unload' | 'load';
  startsAt: number;
  endsAt: number;
  bags: number;
  caseIds?: readonly number[];
}
export type RampJobLookup = (visitId: number, now: number) => RampJob | undefined;

export function isRampWork(job: RampJob | undefined, now: number): job is RampJob {
  return !!job && Number.isInteger(job.bags) && job.bags > 0 &&
    Number.isFinite(job.startsAt) && Number.isFinite(job.endsAt) && now >= job.startsAt && now < job.endsAt;
}
