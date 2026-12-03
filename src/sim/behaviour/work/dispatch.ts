// Who of a pool of workers takes a job. A job at a place goes to the nearest worker free for it;
// a job for one of a pool of crews that go from job to job (fuel, cleaning an aircraft) goes to the
// crew free soonest, and starts once both the job and the crew are ready.

/** Of `workers`, the one `free` for a job and nearest it by `distance`, the first of any as near; -1 for none. */
export function nearestFree(workers: readonly number[], free: (worker: number) => boolean, distance: (worker: number) => number): number {
  let best = -1;
  let nearest = Infinity;
  for (const worker of workers) {
    if (!free(worker)) continue;
    const d = distance(worker);
    if (d < nearest) [best, nearest] = [worker, d];
  }
  return best;
}

/** A job for a pool of crews: when it is asked for and how long it takes; which crew does it, and when. */
export interface CrewJob {
  requestedAt: number;
  duration: number;
  crew: number | null;
  startsAt: number;
  endsAt: number;
}

/**
 * Give a job to the crew of a pool free soonest, the first of any as soon (`freeAt`, seconds, one
 * for each crew): it starts once both the job and the crew are ready, and the crew is free again
 * `between` seconds after it ends, the way to its next job included. There must be a crew.
 */
export function assignEarliest(freeAt: number[], job: CrewJob, between: number): void {
  if (!freeAt.length) throw new Error('assignEarliest: no crews');
  let crew = 0;
  for (let i = 1; i < freeAt.length; i++) if (freeAt[i] < freeAt[crew]) crew = i;
  job.crew = crew;
  job.startsAt = Math.max(job.requestedAt, freeAt[crew]);
  job.endsAt = job.startsAt + job.duration;
  freeAt[crew] = job.endsAt + between;
}
