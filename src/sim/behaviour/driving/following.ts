// How a driver keeps its distance from whoever is ahead, and what follows from that: how long a
// run takes with nothing in the way, from how far off a driver can still stop, and how hard it
// brakes to stop within some room.
//
// Following is the Intelligent Driver Model (M. Treiber, A. Hennecke and D. Helbing, "Congested
// traffic states in empirical observations and microscopic simulations", Physical Review E 62,
// 2000), with two changes. Over the speed it wants, as on coming to a road with a lower limit, the
// model as written brakes as the fourth power of how far over, which from 65 mph onto a slip road
// of 40 is as hard as a driver can; here a driver brakes for a lower limit as for anything else it
// sees coming, no harder than `brake`, until the model as written would brake less (for the
// airport's drivers, once within a quarter over the speed it wants), and eases off from there as
// the model has it. Braking for whoever is ahead comes on top of that. And when the leader's
// acceleration is given (a moving vehicle, not a stop line), it blends in the constant-acceleration
// heuristic of the ACC model (A. Kesting, M. Treiber and D. Helbing, "Enhanced intelligent driver
// model to access the impact of driving strategies on traffic capacity", Phil. Trans. R. Soc. A
// 368:4585, 2010), so that someone cutting in at a small gap without slowing hard makes the driver
// drop back calmly instead of slamming on the brakes, while never accelerating past what it would
// on an empty road.

/** How a driver follows. */
export interface Following {
  /** The gap it keeps to whoever is ahead when both stand, metres. */
  readonly minGap: number;
  /** The time it keeps to whoever is ahead at speed, seconds. */
  readonly headway: number;
  /** How hard it speeds up, m/s². */
  readonly accel: number;
  /** How hard it likes to brake, m/s². */
  readonly brake: number;
  /** The hardest it brakes, m/s². */
  readonly hardest: number;
  /** How long it takes to begin braking for something it had not seen coming, seconds. */
  readonly reaction: number;
  /**
   * The slowest it means to go, m/s, more than nothing: wanting less, it makes for this, and
   * whoever goes slower is reckoned as going this fast where the time to cover a length is asked.
   * The model divides by the speed wanted; a stop is a stop line, a gap or a place to pull in to.
   */
  readonly slowest: number;
  /**
   * How calmly a driver takes a gap shorter than it wants when whoever is ahead is not braking
   * hard for it, from 0 (plain IDM) to 1 (the ACC constant-acceleration heuristic).
   */
  readonly coolness: number;
}

/**
 * How hard a driver doing `v` speeds up, m/s² (less than nothing to brake), wanting to do
 * `desired` (no less than its slowest), with a gap of `gap` metres to something doing `leadV`. A gap
 * of a tenth of a metre or less is touching: it brakes as hard as it can. When `leadAccel` is given
 * (the leader is a vehicle whose acceleration is known), blends in the ACC constant-acceleration
 * heuristic so a close cut-in behind a steady leader does not cause hard braking, while keeping
 * collision-free when the leader brakes or the gap is very small and never exceeding free-road
 * acceleration.
 */
export function follow(p: Following, v: number, desired: number, gap: number, leadV: number, leadAccel?: number): number {
  if (gap <= 0.1) return -p.hardest;
  const dv = v - leadV;
  const wanted = p.minGap + Math.max(0, v * p.headway + (v * dv) / (2 * Math.sqrt(p.accel * p.brake)));
  // The fourth power in the intelligent driver model. A general pow can vary
  // by an ulp between runtimes and eventually change a lane or merge decision.
  const ratio = v / Math.max(p.slowest, desired);
  const square = ratio * ratio;
  const free = Math.max(1 - square * square, -p.brake / p.accel);
  const idm = p.accel * (free - (wanted / gap) * (wanted / gap));
  if (leadAccel === undefined || p.coolness <= 0 || !Number.isFinite(gap)) return Math.max(-p.hardest, idm);
  const aLead = Math.min(leadAccel, p.accel);
  // Constant-acceleration heuristic: the largest constant acceleration that avoids a collision if
  // the leader keeps `aLead`. When the leader is braking and stops before the two match speed, the
  // follower only needs to stop before the leader's stopping point.
  const cah =
    aLead < 0 && leadV * dv <= -2 * gap * aLead
      ? (v * v * aLead) / (leadV * leadV - 2 * gap * aLead)
      : aLead - (dv > 0 ? (dv * dv) / (2 * gap) : 0);
  if (idm >= cah) return Math.max(-p.hardest, idm);
  const acc = (1 - p.coolness) * idm + p.coolness * (cah + p.brake * Math.tanh((idm - cah) / p.brake));
  return Math.max(-p.hardest, Math.min(p.accel * free, acc));
}

/**
 * How long a driver doing `v` takes over `d` metres with nothing in its way, speeding up at
 * `accel` until it is doing `desired`, and how fast it is going at the end: into `out`. Following
 * eases off as it nears the speed it wants, so this is on the quick side: a bound, not a forecast.
 */
export function freeRun(p: Following, d: number, v: number, desired: number, out: { t: number; v: number }): void {
  if (v >= desired) {
    out.t = d / Math.max(v, 0.1);
    out.v = v;
    return;
  }
  const reach = (desired * desired - v * v) / (2 * p.accel);
  if (d <= reach) {
    out.v = Math.sqrt(v * v + 2 * p.accel * d);
    out.t = (out.v - v) / p.accel;
  } else {
    out.v = desired;
    out.t = (desired - v) / p.accel + (d - reach) / desired;
  }
}

/**
 * Whether a driver doing `v`, wanting `desired`, can fall in behind one doing `leadV` whose rear is
 * `gap` metres ahead, or comes in there, braking no harder than it likes to (`brake`), following it
 * `easier` m/s² easier than it otherwise would: so it can let them in ahead of it, or they can pull
 * out in front of it, without it braking hard. This is the safety rule of the lane-changing model
 * MOBIL (Kesting, Treiber and Helbing, 2007), with the braking a driver likes for its safe limit.
 * Behind one standing or slower, from such a gap the model brakes hardest at the start and less as
 * it closes, so that is the hardest it brakes on the way.
 */
export function fallsInBehind(p: Following, v: number, desired: number, gap: number, leadV: number, easier = 0): boolean {
  return follow(p, v, desired, gap, leadV) + easier >= -p.brake;
}

/**
 * The fastest, no faster than `most`, a driver wanting `desired` can be going and fall in behind
 * one doing `leadV` whose rear is `gap` metres ahead, braking no harder than it likes to
 * (`fallsInBehind`), to a hundredth of a metre a second; less than nothing where it cannot even
 * from a stand. A driver coming up on a queue it cannot see the end of yet, as one beyond the map's
 * edge, has slowed for it by the time it sees it.
 */
export function fallInSpeed(p: Following, desired: number, gap: number, leadV: number, most: number): number {
  if (fallsInBehind(p, most, desired, gap, leadV)) return most;
  if (!fallsInBehind(p, 0, desired, gap, leadV)) return -1;
  // Following brakes the harder the faster the driver goes, all else the same.
  let [lo, hi] = [0, most];
  while (hi - lo > 0.01) {
    const mid = (lo + hi) / 2;
    if (fallsInBehind(p, mid, desired, gap, leadV)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** How far a driver doing `v` goes before it stands, braking as it likes to once it has seen it must, metres. */
export function stoppingDistance(p: Following, v: number): number {
  return v * p.reaction + (v * v) / (2 * p.brake);
}

/**
 * The most a driver doing `v` speeds up, m/s², in a step of `dt` seconds, to be able to stop
 * within `room` metres braking at `brake`: it brakes so, once it has to, and never harder than the
 * hardest.
 */
export function stopWithin(p: Following, brake: number, v: number, room: number, dt: number): number {
  const most = Math.sqrt(2 * brake * Math.max(0, room));
  return Math.max((most - v) / dt, -p.hardest);
}
