// Tunable numbers of the simulation, in one place. Units: metres, seconds, m/s unless a name says
// otherwise.

import { CONCESSION_CONFIG } from './terminal/concession-config.ts';
import type { OddKind } from '../shared/odd-size.ts';
import type { VehicleKind } from './roads/traffic.ts';

export const OPENING = { seed: 7, time: 8.5 * 3600, weather: 'clear' } as const;

export const CONFIG = {
  concessions: CONCESSION_CONFIG,
  groundService: {
    // Airport-wide dispatch teams and travel time before each can serve its next stand.
    crews: { fuel: 12, inspection: 8, cleaning: 10 },
    transferSeconds: { fuel: 120, inspection: 90, cleaning: 120 },
    // Synthetic uplift per outbound route, in kg, and delivery rate in kg per second.
    kgPerKm: { regional: 1.7, narrow: 3.0, wide: 6.2, super: 11.5 },
    localUpliftKg: { regional: 380, narrow: 650, wide: 1700, super: 2500 },
    pumpKgPerSecond: { regional: 10, narrow: 16, wide: 32, super: 48 },
    fuelSetup: 120,
    fuelCallAfter: 150,
    inspectionCallAfter: 45,
    inspectionSeconds: { regional: 360, narrow: 480, wide: 840, super: 1080 },
    followupShare: 0.045,
    followupSeconds: [600, 1500],
    cleaningSetup: 120,
    cleaningSecondsPerPassenger: { regional: 3.2, narrow: 2.7, wide: 2.8, super: 2.7 },
    // Mid-day initialization treats these older arrivals as having cleared the cabin.
    prestartPassengersGoneAfter: 1800,
    boardingSecondsPerPassengerPerDoor: 3.34,
  },
  /** Fixed step of the simulation. */
  dt: 0.5,
  /**
   * How the app starts the airport (`Sim.warmUp`): run for `seconds` before the clock time it is
   * opened at, so that the first frame already has aircraft on approach, taxiing and at the gates,
   * the roads only for the last `roads` of them. A test or tool that looks at the airport as the
   * app opens it starts it so too.
   */
  warmUp: { seconds: 15 * 60, roads: 4.5 * 60 },
  /** Aircraft visits per day: each is one arrival and one departure. */
  visitsPerDay: 600,

  approach: {
    /** How far out on final an arrival first appears, measured from its touchdown point. */
    startDistance: 22_000,
    glideSlope: (3 * Math.PI) / 180,
    /** Where the glide path meets the runway, beyond the landing threshold: the painted aiming point. */
    aimBeyondThreshold: 320,
    /** Where the wheels touch, beyond the landing threshold: the flare carries an aircraft past the point it aimed at. */
    touchdownBeyondThreshold: 440,
    /** Slope of the path as the wheels touch, metres down per metre forward: 0.5 to 0.65 m/s of sink at approach speeds. */
    touchdownSlope: 0.0085,
    /** Speed that comes off through the flare, m/s. */
    flareBleed: 3,
    /** Nose-up attitude down the glide path, radians, and what the speed lost in the flare adds on top of the path's flattening. */
    pitch: 0.045,
    flareNoseUp: 0.012,
    /** Speed far out, and where the slow-down to final approach speed starts and ends. */
    initialSpeed: 96,
    slowFrom: 13_000,
    slowTo: 7_500,
    /** Height at which a landing is abandoned if the runway is not clear. */
    decisionHeight: 60,
  },

  /** What holds for an aircraft in the air or with its nose off the ground, in every phase. */
  flight: {
    /** Fastest the rate of climb or descent changes, m/s²: a quarter of a g, as a firm pull-up. */
    verticalAccel: 2.5,
    /** Fastest the nose is raised or lowered in the air, rad/s, and how fast it is raised to take off. */
    pitchRate: 0.05,
    rotation: 0.055,
    /** How fast the nose is lowered once the main wheels are on the runway, rad/s. */
    derotation: 0.035,
    /** Nose-up attitude a rotation stops at with the wheels still on the ground, radians: short of the tail. */
    rotationLimit: 0.2,
  },

  climb: {
    /** Rate of climb once established, m/s, by size: the twins climb steeply, the four-engined giant does not. */
    rate: { regional: 15, narrow: 14.5, wide: 13, super: 10 },
    /** How fast the rate of climb builds after the wheels leave the ground, m/s². */
    build: 1.8,
    /** Speed at lift-off and in the climb, m/s over the speed at which the nose was raised, and the acceleration between them. */
    liftOffOverRotation: 4,
    speedOverRotation: 14,
    accel: 1.1,
    /** Angle the wing meets the air at as the wheels leave the ground, radians. */
    liftOffAttitude: 0.13,
  },

  goAround: {
    /** Speed flown, m/s, the acceleration to it, the rate of climb, and the attitude without the path's angle. */
    speed: 88,
    accel: 1.6,
    climbRate: 11,
    attitude: 0.07,
  },

  runway: {
    /** Seconds between landing slots, and how many runways a slot uses, in good visibility... */
    slotVisual: 128,
    /** ...and when cloud or fog rules out side-by-side approaches. */
    slotInstrument: 120,
    /** Extra slots left empty behind a super-heavy arrival on the same runway. */
    slotsBehindSuper: 1,
    /** Shortest time between two departures from one runway, by the wake class of the first. */
    departureGap: { M: 62, H: 100, J: 130 },
    /** Margin kept between a departure passing a crossing runway and anything landing on it. */
    crossingMargin: 12,
    /** Seconds a taxiing aircraft needs to cross a runway from its hold line. */
    crossTime: 34,
    /** A landing must be this far from the threshold, in seconds, for a crossing to be allowed. */
    crossBeforeLanding: 46,
    /** Distance from a runway centreline at which crossing traffic holds when no bar is mapped. */
    holdDistance: 78,
    /**
     * Metres either side of a runway centreline within which an aircraft on the ground is on the
     * runway, whatever line it follows: crossing, lined up, turning off, or on a taxiway mapped along
     * the pavement. Beyond the widest half-span, so a wing on the runway is a body on it.
     */
    strip: 45,
    /**
     * Seconds a departure cleared onto a runway that takes no landings may be held, beyond when it
     * could otherwise roll, by traffic crossing in front of it; and the seconds it is taken to need
     * to be lined up once cleared, as far as crossing traffic is concerned.
     */
    crossHoldsDeparture: 30,
    crossLiningUp: 15,
    /** Seconds longer at the hold line that give a departure the first turn to line up. */
    firstCome: 30,
    /** A departure that has not asked to line up for this many seconds has gone elsewhere. */
    askLapses: 8,
    /** Seconds beyond the start of the approach up to which landing slots are given out. */
    slotHorizon: 240,
    /** Seconds without new landings while the runways change from one plan to the other. */
    changeover: 15 * 60,
    /**
     * Seconds after the last landing slot on a runway end before departures may take off from its
     * other end, towards where that arrival came from.
     */
    oppositeClear: 60,
    /**
     * A departure ahead on the runway is out of a landing's way once it is this far down the
     * runway, metres, and this fast, m/s; out of a following departure's way once this far.
     */
    departedAlongForLanding: 1500,
    departedSpeedForLanding: 55,
    departedAlongForTakeoff: 1700,
    /** How far down the runway, metres, the one before must be for a departure to line up behind it. */
    lineUpBehind: 600,
    /** Seconds of margin a landing leaves a departure's roll, and the line-up's own on top. */
    rollMargin: 20,
    lineUpMargin: 6,
    /** Metres past a crossing point and moving away beyond which a runway user no longer holds a crossing. */
    crossingPassed: 90,
    /** Margin on the longest roll to rotation when judging whether a runway is long enough, and metres to line up. */
    rollShare: 1.15,
    lineUpLength: 150,
    brakingHard: 2.5,
    brakingEasy: 1.4,
    takeoffAccel: { regional: 2.5, narrow: 2.3, wide: 1.9, super: 1.7 },
  },

  taxi: {
    /** Metres two parked aircraft keep between them, drawn at their true size, wings and all. */
    outlineGap: 1,
    // Largest spans with room to steer onto D16 and clear the mapped walls
    // at F12 and R102 and F9's gallery on the way into F11. Refit against
    // every approach in test/stand-clearance.test.ts.
    apronSpan: { D16: 38, F11: 38, F12: 38, R102: 64.8 } as Readonly<Record<string, number>>,
    accel: 0.9,
    decel: 1.2,
    /** Tractor at a walking pace, measured at the swivelling nose pair.
     * https://www.faa.gov/documentLibrary/media/Advisory_Circular/AC_65-9A.pdf#page=492 */
    pushbackSpeed: 5 / 3.6,
    /** Steering envelopes in degrees, used to discard physically implausible
     * routes. The 757 has 65° full steering. The A380 has 70° powered and
     * 60° under tow. The other types use fleet screening assumptions.
     * https://www.boeing.com/content/dam/boeing/v2/airports/acaps/757_Rev_H.pdf#page=74
     * https://www.fzt.haw-hamburg.de/pers/Scholz/dglr/hh/text_2008_06_05_LandingGear.pdf#page=12 */
    steering: { powered: 70, tow: 75, wideTow: 60, b752: 65 },
    /** Lateral acceleration at the main wheels (m/s²) and turn rate (rad/s).
     * 0.133 g is a rapid-exit design reference, used here as a comfort target.
     * https://www.airsafety.aero/getmedia/6a7b4810-a3e7-46a3-a6d8-2cdc26c0cbed/20250325_ALRE14_OTAC_139-34_190-16_191-1_Design_of_Aerodromes_Issue2.pdf#page=55 */
    sideways: 1.3,
    turnRate: 12 * Math.PI / 180,
    /** Seconds from the end of pushback until the aircraft taxis: engine start, tug away. */
    engineStart: [110, 200] as [number, number],
    /** Body length is padded by this much when reserving ground. */
    bodyMargin: 9,
    /** Aircraft queued for one runway before more are held at their stands. */
    queueLimit: 7,
    /** Seconds before new, overlapping tow requests give way. Six minutes
     * allows a long push and engine start before protecting the next turn. */
    pushPriority: 6 * 60,
  },

  schedule: {
    /** Space to arrive ahead of time or push back late, in seconds. */
    standBuffer: { before: 12 * 60, after: 18 * 60 },
    /** Bounded local repairs to the gate plan before the day begins. */
    recoveryPasses: 3,
    /** Departures the runways can take in a quarter of an hour, in all and on the long runways. */
    departuresPerQuarter: 11,
    longRunwayDeparturesPerQuarter: 3,
  },

  weather: {
    /** Mapped 28L and 28R run at 297.9° true, the tower uses 284° magnetic. */
    variationEast: 14,
    /** Seconds for the wind on the field to change between weather presets. */
    windChange: 10,
    /** Seconds after lift-off to establish the full wind correction. */
    crabAfterLiftOff: 4,
    /** Tailwind on the 28s, knots, beyond which the airport turns to the Southeast Plan, and below which it turns back. */
    turnSoutheast: 8,
    turnWest: 3,
    /** Side-by-side approaches need at least this ceiling, feet, and visibility, miles. */
    pairedCeiling: 1_600,
    pairedVisibility: 4,
  },

  turnaround: {
    /** Minutes before departure at which boarding starts and at which doors close. */
    boardingStarts: { regional: 28, narrow: 36, wide: 50, super: 60 },
    /** Airline boarding groups called in sequence from Group 1 (First Class) through Group 9. */
    boardingGroups: 9,
    doorsClose: 7,
    /** Estimated seconds to notice a new gate, gather belongings and stand up as a party. */
    gateNotice: [5, 180] as [number, number],
    /** Existing boarding call radius, metres. After a move, stay near enough to hear it. */
    gateCallRadius: 40,
    /**
     * Minutes before the doors close from which a passenger not yet at the gate runs for it, and
     * how fast, metres a second: about the pace of the characters' built-in run, which carries
     * them some 4.3 m a cycle. A party of three or more, with children in it, walks briskly instead.
     */
    hurryFrom: 12,
    run: [3.2, 4.0] as [number, number],
    brisk: [1.5, 1.7] as [number, number],
    /** Seconds from parking until the jet bridge is on and doors open. */
    bridgeOn: [70, 130] as [number, number],
    /** Metres between parties in file. Reserve just the last approach where readers merge. */
    bridge: {
      gap: 0.85, merge: 1.2,
      /** Leave 25 cm behind a roller for its 23 cm depth plus clearance.
       * The row, the boarding door and the bridge use the same spacing. */
      fileSpacing: 0.68, rollerSpacing: 0.93,
    },
    cabin: {
      /** Schultz (2018), Aerospace 5(1) 27. Aisle speed is the paper's
       * modelling assumption. Storage is the fit to 323 observations, Eq. 4. */
      aisleSpeed: 0.8, stowShape: 1.7, stowScale: 16,
      /** Floor for opening, lifting and closing, and end of the first
       * observed time bucket. Only the floor is an animation estimate. */
      quickStow: [4.15, 5],
      /** Seconds to bring the moving foot down when the file pauses. */
      stepSettle: 0.20,
      /** Seconds for the lift and both door movements, at most. A
       * longer stop starts with checking the row and preparing. */
      binAction: 9,
      /** Estimated seconds after sitting down before reaching for the
       * belt, or left before standing up once the buckle is open. */
      belt: { fastenAfter: [0.65, 3.2], releaseBefore: [2, 25], motion: 1.85 },
      /** Clear the aisle into an empty row, then lower onto the cushion. */
      enterRow: 2.4, sit: 1.15, shuffle: 0.52, rowOffset: 0.40, corner: 0.36,
      /** Seconds. Fitted to the four seat interference situations in
       * Schultz (2018), fig. 12. The components are estimates.
       * A pivot has two footfalls. The same pace applies on return. */
      exchange: {
        entrySpread: .92, pivot: [.83, 1.06],
        /** The next neighbour starts unbuckling as the aisle seat clears. */
        anticipate: [.12, .96],
        /** Confirm both people are clear, then let them back one by one.
         * Sitting is the fraction of the window passenger's descent. */
        invite: [.25, 1.12], pass: [.12, .56], sitting: .50,
      },
      /** Move towards the nose after clearing the door frame. Keep the
       * outside line until turning into the aisle, then centre the feet. */
      entry: { offset: 0.14, taper: 0.50 },
      /** One roller per carrying arrival party. Seconds to reserve in
       * the row queue, calibrated to single-aisle exit flow. Where there
       * is room, allow longer for the lift. The narrow domestic mean
       * and spread are fitted to exit flow, not a count of all baggage. */
      carries: 0.58, narrowCarries: 0.43, carrySpread: 0.22,
      retrieve: [3.85, 7.5], unhurried: [5.5, 9], laneGap: 0.76,
      /** Allow the case to pass the shoes coming out of the row. Metres
       * along the aisle, extra on wide seats and metres across each side
       * of the aisle to keep clear. Includes the sideways shuffle. */
      caseClearance: { aft: 0.70, extra: 0.055, right: 0.532, left: 0.382 },
      /** Metres the farthest carrier moves along the row of bins,
       * including the 16 cm offset to the last slot in a bay. */
      binReach: 0.55,
      /** Measured in treads along the upper-deck staircase. */
      stairStepsApart: 4,
      /** Measured aisle envelope during boarding. Distances in metres
       * from the end of the bin door, and from a seat turn respectively.
       * Lead fractions precede door motion and reaching into the aisle. */
      stowing: { doorFront: 0.36, doorRear: 0.23, turn: 0.75, doorLead: 0.06, reachLead: 0.18 },
      /** On arrival, a traveller can step out up to six seconds early
       * and wait. Leave room to merge past the front of either aisle. */
      readyEarly: 6, rowSpacing: 0.55, sillWait: 0.15, mergeClear: 0.235,
    },
    deplaning: {
      /** Seconds per passenger at each door on other domestic aircraft, and on one route to customs. */
      domesticPerDoor: 1.3, international: 3.8,
      /** Domestic single aisle flow, people per minute. Allow the aisle to
       * fill, then speed up over the next two minutes. See cabin-exit.ts. */
      narrow: { initial: [11.5, 33], gainPerMinute: 3, startAfter: 30, rise: 120, scatter: 0.35 },
    },
  },

  transit: {
    /** November 2026 Terminal 3 West construction. Both lines use the combined T2/T3 station. */
    closedAirTrainStation: 'Terminal 3',
    /**
     * Each kind of train's cars, metres: the length of a car coupled to the next, and the width of
     * its body. These are the bodies the shared track is worked for: wherever two of them could
     * touch, one train at a time.
     */
    cars: {
      airtrain: { length: 11.8, width: 2.8 },
      bart: { length: 21.3, width: 3.2 },
      caltrain: { length: 26, width: 3.2 },
    },
    /** Room kept between the bodies of two trains on tracks side by side; any closer, and the track there is one block. */
    passingClearance: 0.3,
  },

  /** How a road vehicle is laid along its lane. */
  driving: {
    /**
     * How drivers follow whoever is ahead, the Intelligent Driver Model blended with the ACC
     * constant-acceleration heuristic when the leader's acceleration is known (`follow` in
     * src/sim/behaviour/driving/following.ts): a gap of `minGap` metres kept standing and
     * `headway` seconds at speed; speeding up at `accel` and braking as a driver likes to at
     * `brake`, m/s², and at the hardest at `hardest`; `reaction` seconds before braking for what it
     * had not seen coming; making for `slowest` m/s at the least, whatever slower it wants; and
     * `coolness` (0.99, Kesting, Treiber and Helbing 2010) for dropping back calmly behind a
     * close cut-in instead of slamming on the brakes.
     */
    follow: { minGap: 2.2, headway: 1.2, accel: 1.8, brake: 2.6, hardest: 7, reaction: 0.5, slowest: 1, coolness: 0.99 },
    /**
     * The room a driver moving into another lane wants there (`gapAhead` and `gapBehind` in
     * src/sim/behaviour/driving/lanes.ts): `ahead` seconds to whoever is ahead for each m/s they
     * are slower, `behind` seconds to whoever is behind for each m/s they are faster and
     * `behindOwn` for each m/s of their own speed, all less the more the move presses, and never
     * less than it takes to slow braking as hard as a driver can; one that has to move now gives up
     * `squeeze` of its standing gap.
     */
    laneRoom: { ahead: 1.6, behind: 1.8, behindOwn: 0.25, squeeze: 0.5 },
    /**
     * The tightest turn, metres, the rear axle of a car makes: its front wheels turned about 33
     * degrees. A longer vehicle's is its own wheelbase where that is more, its front wheels at 45
     * degrees: a bus needs twice the room. A lane's line turns a corner at a point and nothing on
     * wheels does; see `turnHalfSpan`.
     */
    turnRadius: 4.25,
    /** Where a vehicle's front and rear axles are, as shares of its length back from the front bumper. */
    frontAxle: 0.2,
    rearAxle: 0.8,
    /**
     * The furthest apart, metres, the axles of a long vehicle are: a 12 m bus has some 6 m between
     * its axles and a long tail behind the rear one, and a lorry's rear wheels are not at its end.
     */
    longestWheelbase: 6.5,
    /** How long a vehicle takes to move across from one lane to the next, seconds. */
    laneChangeSeconds: 2.4,
    /** How long after it begins to move into another lane a driver may begin to move again, seconds. */
    changeAgain: 4,
    /**
     * A vehicle changing lane points the way its rear axle is moving, along the road and across
     * it together; its speed along the road is taken as no less than this, m/s, so that one
     * creeping across in a queue is turned some 25 degrees at most rather than square to the road.
     */
    yawSpeed: 5,
    /** The most links a vehicle remembers having come along: its rear is still on them for a while. */
    trail: 16,
    /**
     * Where lanes run together, at a slip road's end or where a road loses a lane. From `zone`
     * metres before the lanes' end each driver settles when to be at the point `file` metres
     * before it, from where the lanes are one file: after the one before, of either lane, by
     * `headway` seconds, by the time that one takes to be clear of the point, and by what it takes
     * to slow to that one's speed. Until the file, nobody brakes harder than `brake`, m/s², for
     * someone in the other lane. The metres are counted along the road, through the links a
     * freeway or a slip road is cut into.
     */
    merge: { zone: 250, file: 80, headway: 1.2, brake: 3 },
    /**
     * Making room for a change of lane that has to be made. Of two drivers side by side, the one
     * whose front is behind the other's eases back: the driver who has to move, from someone too
     * near ahead in the lane beside; a driver in that lane, from someone who has asked to come in
     * and is not yet wholly ahead. Never both, so two who want each other's lane do not slow each
     * other to a stand. Easing back is slowing by no more than `ease`, m/s², to `drop` m/s less
     * than the other is doing, and no slower than `crawl`, a share of the road's limit: it is for
     * traffic at speed, where a gap has to be made; slower traffic finds its gaps as it stops and
     * starts, and a driver crawling beside a queue to get into it holds up a lane. A share, since
     * what is at speed on a street is a queue on a freeway: at 12 m/s on a street of that limit
     * two drivers would otherwise pace each other past the turn. The driver who has to move does
     * so only once the turn is near enough that the move is as pressing as `keen`, between
     * nothing far from the turn and 1 at it, and only for someone going no more than `slower`
     * m/s slower than itself: nobody stops in a moving lane to push into a queue.
     */
    tuck: { keen: 0.5, drop: 2, slower: 4, crawl: 0.41, ease: 1.5 },
    /**
     * A driver that has to move over to another lane to stay on its way, and has found no room
     * there yet, slows so that it could still stop at the last place it can move over braking at
     * `brake` m/s²: `short` metres before the end of the link from which its lane no longer leads
     * its way. If it must it stops there, to be let in, as a driver does beside a slow file that
     * it has to join; there it waits no longer than `patience` seconds before it gives up, goes
     * on and misses its turn. Not on a freeway, where nobody stops in a running lane: a driver
     * there that cannot get over misses its exit.
     */
    moveOver: { short: 4, brake: 1.5, patience: 30 },
    /**
     * A driver with a place at the curb to pull up at comes to it in the lane beside the kerb lane
     * and slows to `speed`, m/s, from `from` metres before the place: looking for a space between
     * those already standing there, which nobody finds at the speed of the road. A space it fits,
     * with `spare` metres more than the gap kept standing at either end, it sees from `see` metres
     * short of it, and slows to stand level with it and pull in, standing there no more than
     * `wait` seconds for room to. A driver in the kerb lane whose way is past someone standing at
     * the kerb moves out to pass them from `pass` metres short of them, to come back in at a space
     * past them as it would pull in at one, at `speed` with `spare` before it; and out there it
     * does not come back in behind one pulled up within `pass` metres ahead while there is such a
     * space past them.
     */
    pullIn: { from: 70, speed: 6, see: 20, spare: 0.3, wait: 8, pass: 30 },
    /**
     * Letting a driver out from the kerb. One standing in the kerb lane close behind another
     * standing there for the curb, that wants out to the lane beside, pulls out only into a gap the
     * driver coming up there can fall in behind it in braking as it likes to (`follow.brake`): from
     * a stand there is no hurry, and it does not take the tight gap a moving driver near its turn
     * does. Having found none for `ask` seconds it asks the first driver coming up that can fall in
     * behind it a little easier than that to let it out. One doing no more than `slow` m/s does,
     * holding back for it for up to `hold` seconds, and once it holds back the driver goes. So
     * drivers let one out from a kerb in slow traffic, and nobody stops for one at speed: but for
     * one boxed in behind one of the `longStands`, a bus or shuttle loading, which stands there
     * 40 s longer than a car, some do. Of those doing more than `slow`, a driver whose `courtesy`
     * is less than `atSpeed` lets it out as one in slow traffic does, and the rest go by. On
     * Florida's arterials a third of the buses pulling out of a bay into traffic were let out by a
     * driver who yielded to them, and the rest waited for a gap (FDOT report BDK85 977-33, 2013);
     * how many drivers went by first was not counted, and the share of drivers who do, taken as
     * that third, is the sim's own. `slow` is the speed drivers look for a space at the curb at
     * (`pullIn.speed`), the sim's own, from no source.
     */
    pullOut: { ask: 2, slow: 6, hold: 10, longStands: ['bus', 'shuttle'] as readonly VehicleKind[], atSpeed: 1 / 3 },
    /**
     * How much easier, m/s², a driver holding back for another to come in ahead of it follows them
     * than one ahead in its own lane: letting a driver in from beside it, or out from the kerb, it
     * eases off for them a little sooner than it would for one in its own lane. Asked to let one out
     * from the kerb, it is asked only where it can follow them so braking no harder than it likes to
     * (`pullOut`). The sim's own, from no source.
     */
    holdBack: 0.4,
    /**
     * How fast a bend is taken. A driver slows so that the bend pushes no more across the vehicle
     * than `sideways`, m/s², for a vehicle of its kind and a driver who goes at the limit; a keener
     * one takes more, as the square of how keen. A car's is what drivers take round a street corner
     * or the loop of a slip road, some 0.3 g; a bus with people standing and a loaded lorry little
     * more than half of that. For a bend ahead a driver brakes at `brake` times as much, 2 m/s² in
     * a car, and no harder than `hardest` for one it comes on late. `room`, metres, is how far from
     * the line of its lane a driver's own line through a bend may be: a bend mapped as corners is
     * read over as long a stretch as a smooth curve through it keeps that near, so that a bend is
     * one bend however the map cuts it up, and a kink of a few degrees in a fast road's line is
     * nothing (bends.ts).
     */
    bend: { sideways: { car: 2.8, suv: 2.8, taxi: 2.8, van: 2.4, shuttle: 2, bus: 1.6, truck: 1.6 }, brake: 0.7, hardest: 4, room: 0.5 },
    /**
     * The lights of a junction. Its roads that do not cross each other have their turn at the green
     * together (`RoadNet.lights`), and a turn passes on by who is at the stop lines (`Signals`):
     * someone is at a line or coming to it who is within `zone` metres of it, or `gap` seconds
     * further off at their speed. A green lasts `least` seconds at the least. It rests while nobody
     * is at another turn's line; it is held for those still coming to it, for no longer than `most`
     * seconds after someone else first asks; and with nobody anywhere for `idle` seconds it goes
     * back to the widest road's turn. Amber lasts `amber` seconds, and longer on a faster road;
     * then all show red for `clear` seconds before the next green. A driver stops with its front
     * `short` metres short of the line (`Link.hold`). One too near the line to stop when the amber
     * came on goes through, for up to `late` seconds into the red if it is slowing for a turn; one
     * further over the line than `over` metres is in the junction, and goes on out of it whatever
     * the light shows (src/sim/behaviour/driving/signals.ts).
     */
    signal: { amber: 3, clear: 1, least: 7, most: 40, idle: 5, zone: 20, gap: 2.5, short: 0.6, late: 2, over: 1 },
    /**
     * At junctions look at least `look` seconds ahead for traffic. A left
     * turn needs a `gap` in opposing traffic. At an uncontrolled crossing
     * prefer the wider road by `lane` seconds per lane and give way to
     * someone waiting `patience` seconds. Widths in metres.
     */
    crossing: {
      look: 5, gap: 3.5, lane: 0.8, patience: 9,
      widths: { car: 1.9, suv: 2, taxi: 1.9, van: 2, shuttle: 2.4, bus: 2.5, truck: 2.5 },
    },
  },

  roadDemand: {
    /** The share of the peak hour's traffic in each hour of the day, at the hour from midnight, through traffic and the airport's errands alike (src/sim/behaviour/time/day.ts, `profileAt`). */
    hourly: [0.12, 0.08, 0.07, 0.08, 0.15, 0.36, 0.7, 0.95, 1, 0.86, 0.76, 0.75, 0.78, 0.8, 0.86, 0.95, 1, 1, 0.9, 0.7, 0.55, 0.45, 0.32, 0.2],
    /**
     * The most vehicles waiting for room where they come onto the roads, at one way onto the map
     * (the tail of a queue beyond it) or one way out of a car park (inside it): one more than that
     * is given up, and counted.
     */
    queueBeyond: 40,
  },

  curbTraffic: {
    /** Curb vehicles represented per local passenger, including shared rides and shuttles. */
    tripsPerPassenger: 0.14,
    /** Minutes after parking. Departure traffic uses the local travellers' leads below. */
    domesticArrival: [6, 22, 55],
    customsArrival: [18, 45, 90],
    /** Eligible curb frontages extend up to this far beyond the one closest to the hall, metres. */
    frontageSpread: 65,
    /** How much of a curb a vehicle on its way to it or standing at it takes up, with the gap to the next, metres: what a driver choosing among the curbs near their travellers counts as room gone. */
    vehicleSpace: 7,
  },

  /** The car parks the airport's road traffic parks in (src/sim/roads/car-parks.ts). */
  carParks: {
    /** How high a storey of a multi-storey car park is, metres: its floor is its area times the storeys its height holds. */
    storey: 3,
    /** How far short of a car park's outline a road to it may stop and still be its way in or out, metres: the map draws the road to the gate and the outline round the bays, a car's length or so apart. */
    gate: 6,
  },

  travellers: {
    /** Seconds from leaving the aircraft to onward departure. Moderate
     * waits are more common than the extremes (SFO survey, 2018).
     * The preference and width are fitted parameters, not survey quantiles. */
    connection: { least: 45 * 60, most: 4 * 3600, preferred: 105 * 60, width: 100 * 60 },
    /** Connections via customs allow for reclaim, declarations, re-check and screening.
     * Synthetic timing in seconds, centred on SFO's suggested two to three hours. */
    internationalConnection: {
      least: 120 * 60, most: 4 * 3600, preferred: 150 * 60, width: 60 * 60,
      /** Time still needed at customs exit, and a lift's wait and ride between the two floors. */
      withBags: 45 * 60, cabinOnly: 25 * 60, lift: [12, 38] as [number, number],
    },
    /** Staffed re-check rows outside customs. Line dimensions in metres. */
    recheck: { servers: 4, length: 8, width: 5 },
    /** Walking speed used to estimate how far a typical party got before a mid-day start. */
    warmWalk: 1.25,
    /**
     * Minutes before scheduled departure, converted to seconds. The weighted SFO 2018 survey
     * gives separate lead times for local travellers with and without checked bags. Knots
     * cover the bounds and the 5th, 10th, 25th, 50th, 75th and 90th percentiles.
     * The short tail is 2% of parties without checked bags. The ordinary curve allows for
     * that tail. The upper limits keep local traffic inside each flight's planning window.
     */
    showUp: {
      domestic: {
        errand: 0.473, lateShare: 0.02, late: [1200, 2700] as [number, number],
        withErrand: [50 * 60, 75 * 60, 85 * 60, 101 * 60, 125 * 60, 155 * 60, 185 * 60, 205 * 60] as const,
        ordinary: [45 * 60, 64 * 60, 72 * 60, 88 * 60, 111 * 60, 146 * 60, 181 * 60, 205 * 60] as const,
      },
      international: {
        errand: 0.804, lateShare: 0.02, late: [1800, 4050] as [number, number],
        withErrand: [90 * 60, 105 * 60, 120 * 60, 140 * 60, 175 * 60, 210 * 60, 250 * 60, 295 * 60] as const,
        ordinary: [67.5 * 60, 96 * 60, 107 * 60, 127 * 60, 156 * 60, 192 * 60, 236 * 60, 295 * 60] as const,
      },
    },
    /**
     * How long a departing party stays in a lounge or at a café table before its gate
     * (src/sim/behaviour/time/keeping.ts): as long as it means to, drawn evenly between `stay`
     * seconds, but leaving `margin` before boarding starts. The share `lose` lose track of the time
     * and stay on past when they should have gone by a time drawn evenly between `over`, 5 to 80
     * minutes; most of them still make it, running, and some miss their flight. The share is a
     * guess, chosen so that a few parties a day of the twenty thousand flying abroad miss their
     * flight with bags checked in, and their bags come off (work unit 8 M2): seed 7 has five.
     */
    keepTime: { stay: [600, 2400] as [number, number], margin: 900, lose: 0.02, over: [300, 4800] as [number, number] },
  },

  lines: {
    /** Metres the walk round a line's ropes counts as longer for each side or leg of it that goes through something standing by the line. */
    blockedLeg: 30,
    /** The wait a line shows in the operations view: the mean of the last this many people called (src/sim/behaviour/lines/line.ts). */
    recent: 40,
    /**
     * A service at a desk, lane, booth or gate reader is timed from the call, walking up included,
     * but ends only once the person called has reached it and been there at least this share of it.
     */
    atDesk: 0.5,
    /**
     * Counters open at a line (src/sim/behaviour/lines/staffing.ts): enough that those waiting are
     * called within `target` seconds, reckoning `mean` seconds of a counter for each person (not
     * the service drawn below); at least `least` by day and `leastAtNight` at night, and none at a
     * closed checkpoint once its line is empty. Opened at once, closed one at a time.
     */
    staffing: { target: 600, mean: { checkpoint: 24, checkin: 32, customs: 45 }, least: 2, leastAtNight: 1 },
    /** Night, for the least counters open: after the first hour of the day and before the second. */
    night: [23.5, 4.5] as [number, number],
    /**
     * Seconds to serve someone (src/sim/behaviour/lines/service.ts): `base`, and `each` for each
     * person of a party, or each bag at check-in, the whole times a factor drawn between `low` and
     * `high`. About 150 people an hour through a security lane, as screening goes; most people at
     * check-in have checked in online and only drop their bags; a gate reader scans a boarding pass.
     */
    service: {
      checkpoint: { base: 10, each: 16, low: 0.7, high: 1.4 },
      checkin: { base: 35, each: 18, low: 0.7, high: 1.6 },
      recheck: { base: 10, each: 9, low: 0.7, high: 1.4 },
      customs: { base: 25, each: 15, low: 0.6, high: 1.6 },
      holdroom: { base: 0, each: 4, low: 0.8, high: 1.4 },
    },
  },

  /**
   * A security lane's steps beyond the belt (src/sim/terminal/screening.ts). Seconds stood at each
   * are `stop` for a party of one, `each` more for each further member and `most` at the most: at
   * the stand where documents are looked at, in the body scanner, and taking things off the belt
   * (`pulled`: before being called aside for a bag to be opened).
   */
  screening: {
    documents: { stop: 3, each: 1.5, most: 7 },
    scan: { stop: 2, each: 1.2, most: 6 },
    collect: { stop: 5, each: 2, most: 12 },
    pulled: { stop: 3, each: 0, most: 3 },
    /** Of the parties through a lane, the share gone over with a hand wand past the scanner, and for how long, seconds. */
    wand: { share: 0.08, seconds: [8, 12] as [number, number] },
    /** The share with a bag opened at the belt's end, and for how long; no bag is opened at a lane's end while another still is. */
    search: { share: 0.06, seconds: [25, 40] as [number, number] },
    /**
     * Of those travelling alone whose bag is opened, the share held for the police, one at a time
     * at a checkpoint; how long they are kept behind the staff door before they are let go, and how
     * long the officer who led them there stays with them, seconds. And the officer leading them
     * there a step behind them: they set off `setOffAfter` seconds after they are led off, a second
     * after them, and further back than `behind`, metres, walk at `brisk` times the pace they are
     * led at until they are a step behind again.
     */
    held: { share: 0.02, away: [480, 1200] as [number, number], police: 300, setOffAfter: 1.5, behind: 1.4, brisk: 1.3 },
    /** How long a party's trays on a lane's belt are kept track of at the most, seconds. */
    trayKept: 240,
  },

  walking: {
    /**
     * What a step through the walls and glass round a shop, café, lounge or restroom adds to the
     * walking field, in tenths of a cell (a mapped wall adds 120): 150 m of walking, so the way
     * through its door is the way in and out.
     */
    roomWallThrough: 600,
    /**
     * How walkers find their way on the walking grid (`Wayfinding`, src/sim/behaviour/walking/grid.ts):
     * a cell against a wall adds `edge` tenths of a cell to a way, so routes keep off the walls;
     * of two next cells within `within` tenths of a cell of each other, `share` of walkers take the
     * second, so a crowd spreads across a hall.
     */
    way: { edge: 7, within: 4, share: 0.4 },
    /**
     * The pace a crowd allows (src/sim/behaviour/walking/steering.ts): more than `busy` people in
     * the cell a walker makes for, `busyPace` of its own speed; more than `packed`, `packedPace`.
     * In cells of 2.5 m, more than 5 is more than 0.8 people a square metre, and more than 9 more
     * than 1.44: the airport's own choice of where a crowd slows walkers, and by how much.
     */
    crowd: { busy: 5, busyPace: 0.6, packed: 9, packedPace: 0.3 },
    /**
     * A walk ends within `arrived` tenths of a cell of its goal on the walking field; someone who
     * comes onto another floor takes the walkable cell there nearest where they stand, within
     * `enterReach` metres (src/sim/terminal/people.ts).
     */
    arrived: 12,
    enterReach: 30,
    // International gallery entrances, metres from the wall to each end of the crossing,
    // extra depth under cover, half the opening, clearance to a corner, search step and body clearance.
    gallery: { outside: 2.5, inside: 2.2, cover: 1.5, halfWidth: 2, margin: 0.5, step: 0.5, clear: 0.6 },
    /**
     * How a walker picks its way ahead (`LookAhead`, src/sim/behaviour/walking/steering.ts): of the
     * next `cells` cells down the field, 40 m of it, it walks straight to the furthest it can reach
     * `clear` metres clear of the walls, ropes, furniture and seats, half a body's width; and where
     * that is the last of them, of as many again and again, to `most` cells, 320 m. Looking 20 m
     * ahead, a walk across an open hall aslant the grid bent a twentieth longer than straight;
     * 40 m and no further, it was two straight stretches with a bend of up to 27 degrees between.
     * Where the field's next step is through something with no way round into it, the corner of a
     * line's ropes, it looks for a way round to one of the next `past` cells instead. And from the
     * end of the stretch it picks it looks on at the next, and goes straight to somewhere of that
     * in clear sight, to `on` stretches on: picking from what it saw where it stood alone, a walk
     * to Checkpoint F's line went into a pocket whose way out went back past where it had been.
     */
    look: { cells: 16, most: 128, past: 5, clear: 0.25, on: 4 },
    /**
     * The ways round what stands between a walker and a place near it (`RoundSpec`,
     * src/sim/behaviour/walking/ways-round.ts): looked for over points `step` metres apart, within
     * `reach` metres of the two places (`fallback` for the last search around a long partition),
     * `clear` metres clear of things, and `tight` through a gap a
     * body only just passes, as between the armchairs of two lounge tables.
     */
    round: { step: 0.25, clear: 0.25, tight: 0.1, reach: 8, fallback: 14 },
    /** A distant boarding reader can feed an aisle narrower than a terminal grid cell.
     * Fit this walk once, in metres, through to a landing inside the door. */
    gateAisle: { local: 12, step: 0.1, clear: 0.4, tight: 0.4, reach: 9, landing: 0.8 },
    /**
     * The ways walked on the curbs and the garages' decks round the viaducts' columns (`PierSpec`,
     * src/sim/behaviour/walking/piers.ts): `clear` metres between a walker's middle and a column's
     * face, half a body and a little; the turns round one `turnOut` further out, so that the legs
     * pass clear of it; a turn on a road's paving, or a leg across a wall, `offTheWalk` metres more,
     * taken only where no other way round is clear; and a point on the walk if `walkMargin` metres
     * clear of a road's paving (`Terminals.followCurb`, src/sim/terminal/terminals.ts).
     */
    piers: { clear: 0.45, turnOut: 0.05, offTheWalk: 40, walkMargin: 0.2 },
    /**
     * Metres from where a walk ends within which someone whose next step would be through
     * something, and who is to join a line there, joins it from where they stand instead: the line
     * takes them round its own ropes. A gate's door stands at the head of its boarding line, inside
     * the ropes, and everyone walking up to board stepped through them to reach it.
     */
    lineNear: 15,
  },

  restrooms: {
    /** Of departing parties through security with more than `spare` seconds before boarding, the share who go to a restroom first, if one is within `reach` metres. */
    chance: 0.3,
    spare: 900,
    reach: 300,
    /** Seconds in a stall, and at a basin, at random between these. */
    use: [60, 240] as [number, number],
    wash: [12, 30] as [number, number],
    /** Seconds someone waits for a stall before giving up and going on. */
    patience: 600,
    /** Uses of a restroom's stalls after which a janitor comes to clean it, and seconds a janitor spends at each stall used since the last time and at each basin. */
    cleanAfter: 25,
    cleanStall: [25, 50] as [number, number],
    cleanSink: [10, 20] as [number, number],
    /** Seconds a janitor waiting for the stalls to empty waits before looking again. */
    recheck: 10,
  },

  baggageService: {
    /**
     * Of the bags off a flight within the US, the share whose owner did not fly with it: rebooked
     * after missing a connection that the bag made, as US rules let a bag fly without its owner on
     * a flight within the country (not abroad, work unit 8 M2). Such a bag comes round the belt
     * with nobody coming for it, about one in two hundred, of the order of the bags a US airline
     * mishandles.
     */
    withoutOwner: 0.005,
    /**
     * A bag nobody takes is lifted off the belt once it has gone round `after` seconds, the airline's
     * choice, long enough for a flight's passengers to have taken theirs; a runner from the hall's
     * baggage service office takes up to `carry` at a trip, one pulled in each hand, the longest
     * gone round first (src/sim/behaviour/baggage/unclaimed.ts).
     */
    sweep: { after: 1500, carry: 2 },
    /** Seconds at the office's counter, between these at random, for someone whose bag did not come to report it and leave their address. */
    report: [300, 660] as [number, number],
    /**
     * Bags of a passenger not aboard a flight abroad, taken off it (work unit 8 M2,
     * src/sim/behaviour/baggage/match.ts): seconds from the doors closing without them until a
     * crew is at the hold to dig them out, the tags sent to the ramp and the loader brought back;
     * seconds from their being off the aircraft until they are in the office's pen, by tug to the
     * bag room and on to the claim hall; and seconds at its counter for their owner to show who
     * they are and be handed them. Each drawn evenly between the two.
     */
    offload: { respond: [300, 720] as [number, number], toOffice: [900, 1500] as [number, number], handBack: [120, 300] as [number, number] },
  },

  sorting: {
    /**
     * The bag room (work unit 8 M5, src/sim/behaviour/baggage/sorting.ts). A flight's make-up opens
     * three hours before it leaves, when airlines start to take its bags at the desks, and closes
     * half an hour before, the last cart then out to be loaded in time; a bag sorted earlier waits in
     * the early bag store, and one sorted later has missed its flight.
     */
    open: 3 * 3600,
    close: 30 * 60,
    /**
     * Seconds along the belts to the make-up: from a desk, down to the bag room through the screening
     * machine, about 4 to 8 minutes; from the transfer input, 2 to 4. Of the bags screened, a fifth
     * looked at again on a screen by an officer, for half a minute to 2 minutes; of those, one in
     * eight searched by hand, 8 to 20 minutes with the wait for it; and three tags in a hundred missed
     * by the readers and keyed in by hand, 1 to 4 minutes.
     */
    belts: [240, 480] as [number, number],
    transferBelts: [120, 240] as [number, number],
    onScreen: 0.2,
    screenFor: [30, 120] as [number, number],
    searched: 0.125,
    searchFor: [480, 1200] as [number, number],
    unread: 0.03,
    keyFor: [60, 240] as [number, number],
    /** Bags a cart takes from the make-up to the aircraft. */
    cart: 16,
    /** Bags changing planes whose onward flight leaves within an hour of their being off the inbound aircraft go straight across. */
    hot: 3600,
    /** Seconds before departure after which nothing more is loaded: a run straight across that comes later is too late. */
    shut: 10 * 60,
    /**
     * The tugs pulling the carts on the apron's service roads: metres a second, the roads taken as
     * this many times the way as the crow flies, and seconds to hitch the carts and unhitch them.
     */
    tug: 5,
    road: 1.4,
    hitch: 60,
  },

  baggageLogistics: {
    /** Seconds a bag rides the check-in desk scale & rear belt before handing off to the row collector belt. */
    deskBeltSeconds: 6,
    /** Minimum spacing between receipt tags on the same takeaway belt, seconds. */
    deskTagSeconds: 1.2,
    /** Time between setting consecutive suitcases on the scale. Leave time to step back after the last. */
    deskLoadSeconds: 6.5,
    deskReturnSeconds: 3.2,
    /** Dwell while the person lets go of a weighed case, seconds. */
    deskDwellSeconds: .54,
    /** Speed of BHS conveyor belts and decline chutes, metres a second. */
    conveyorSpeed: 1.35,
    /** Minimum horizontal centre spacing for checked cases, including on bends and at merges, metres. */
    beltSpacing: 0.78,
    /** Slower roller loop beside a handler, metres a second. */
    makeUpSpeed: 0.9,
    /** Leave this many metres between cases crossing the sorter merge. */
    mergeSpacing: 1.25,
    /** Seconds a make-up or inbound intake handler takes to lift one bag between belt and cart. */
    handlerLiftSeconds: 3.5,
    /** Seconds to turn and step back to the belt after putting down a case. */
    handlerReturnSeconds: 1.5,
    /** Seconds between cancellation checks for a case waiting on the ramp. */
    cartRecheck: 30,
    /** Cruising speed of apron baggage tugs along airside service roads, metres a second (~13.5 mph). */
    tugSpeed: 6.0,
    /** Seconds an inbound tug takes to drive out to an arriving aircraft before unloading begins. */
    inboundApproachSeconds: 45,
    /** Seconds an empty tug takes to return to its BHS staging bay after finishing a stand or dock delivery. */
    emptyReturnSeconds: 50,
    /** Minimum longitudinal spacing between baggage tugs travelling the same airside lane, metres. */
    tugSpacing: 14,
    /** Seconds a bag rides the inbound feeder conveyor from intake dock through the claim feed hood. */
    intakeBeltSeconds: 18,
    /** Shift cadence for BHS and apron logistics personnel (hours). */
    shiftHours: 8,
    shiftsFrom: 6,
  },

  oddSize: {
    /**
     * Odd-size items (work unit 8 M3, src/sim/behaviour/baggage/odd-size.ts): of the parties
     * arriving with checked bags, the share with an odd-size item besides them, sports gear in a bag
     * too long for a case's place on the belt; how often each kind is the one against the other,
     * golf clubs the more, as San Francisco's golfers and skiers come home all year, the skiers in
     * winter; and seconds after it would have come with the party's bags that it comes out, carried
     * by hand from the ramp and put on the odd-size claim's belt.
     */
    share: 0.02,
    kinds: { 'golf-bag': 3, 'ski-bag': 2 } as Record<OddKind, number>,
    later: [120, 600] as [number, number],
    /** Metres from a claim hall within which an odd-size claim takes the hall's odd-size items; elsewhere they come round on the hall's own belts. */
    within: 150,
  },

  customs: {
    /**
     * Customs at the way out for arrivals from abroad (work unit 8 M4,
     * src/sim/behaviour/baggage/customs.ts): seconds the exit officer takes over a party, a look at
     * a passport or a receipt and a word, as entry is mostly settled at the booths now; the share of
     * parties sent to secondary, a few in a hundred, and of those the share whose bags are opened on
     * a bench, the rest X-rayed, as most are sent for food or plants an X-ray shows; seconds to lift
     * a bag onto the X-ray's belt or off it; and at a bench, seconds of questions and the
     * declaration, and of going through each bag.
     */
    exit: [2, 6] as [number, number],
    refer: 0.03,
    open: 0.35,
    lift: [5, 10] as [number, number],
    talk: [60, 180] as [number, number],
    search: [120, 360] as [number, number],
    /** Desks at each hall's exit, benches in each secondary room, and the X-ray's belt speed, metres a second. */
    desks: 4,
    benches: 6,
    belt: 0.25,
    /**
     * How many desks are open (`countersFor`, src/sim/behaviour/lines/staffing.ts): enough for those
     * waiting to be called within `target` seconds, each reckoned `mean` seconds of a desk, the walk
     * up to it and the look; no fewer than the lines' least by day and at night; each held open
     * `hold` seconds after it was last needed (`openHeld`). And benches: one for about each party
     * sent to them, a look in its bags reckoned at `mean` seconds, one at the least. The X-ray is
     * worked round the clock.
     */
    desksFor: { target: 30, mean: 6, hold: 600 },
    benchesFor: { target: 600, mean: 480, hold: 900 },
  },

  tickets: {
    /** Of those leaving by BART, the share with no card or ticket, who buy one at the machines first. */
    buy: 0.5,
    /** Seconds at a machine, at random between these, and seconds someone waits for one before going on without. */
    time: [40, 120] as [number, number],
    patience: 600,
  },

  kiosks: {
    /** Share of bag-checking departing parties who print bag tags at a self-check-in kiosk before joining check-in. */
    useWithBags: 0.30,
    /** Share of carry-on-only departing parties who stop at a self-check-in kiosk for a boarding pass before security. */
    useCarryOn: 0.35,
    /** Seconds spent at a self-check-in kiosk screen, and max wait behind busy kiosks before proceeding without. */
    time: [15, 28] as [number, number],
    patience: 180,
    /** Minimum seconds before departure to stop at a kiosk; late travellers skip straight to check-in or security. */
    minSpare: 2100,
  },

  curbDropOff: {
    /** Seconds stepping out beside a stopped drop-off vehicle's passenger door. */
    alight: [1.5, 2.5] as [number, number],
    /** Seconds standing at the rear trunk unloading departing suitcases or loading arriving suitcases. */
    trunk: [4.5, 7.5] as [number, number],
    /** Seconds paused beside the car saying goodbye before turning toward the terminal entrance. */
    goodbye: [3.0, 5.5] as [number, number],
    /** Seconds stepping into a waiting pick-up vehicle at Arrivals. */
    board: [1.5, 2.5] as [number, number],
    /** Seconds after farewell or boarding before the curb vehicle pulls out and drives off. */
    driveOffDelay: 1.5,
    /** Max seconds a departing curb party rides in the pending buffer waiting for an arriving drop-off vehicle before kerb fallback. */
    maxPendingWait: 30,
    /** Hard cap on how long a drop-off vehicle may be held at the kerb from when it stopped, seconds. */
    maxDropHold: 85,
    /** Hard cap on how long a pick-up vehicle may be held waiting for an arriving party walking out, seconds. */
    maxPickUpHold: 125,
    /** Seconds to leave for the last party to walk out and board after a pick-up stops taking new parties. */
    pickUpMargin: 45,
    /** People per vehicle at Arrivals, including those still walking to it. Each party travels together. */
    pickUpSeats: { bus: 40, shuttle: 14 },
    /** A vehicle at its cap stays for someone within `within` metres of the end of their walk to it, `wait` seconds more at the most. */
    lastSteps: { within: 25, wait: 40 },
  },

  garageParking: {
    /** Forward driving speed on a garage roof ramp and driving aisle, m/s. */
    driveSpeed: 4.6,
    /** Reverse speed while backing smoothly out of a painted parking stall, m/s. */
    reverseSpeed: 1.9,
    /** Seconds paused after backing out of a stall before shifting to Drive and pulling away. */
    shiftPause: 0.65,
    /** Seconds stepping out beside a newly parked car's door before unloading the trunk. */
    alight: [1.5, 2.5] as [number, number],
    /** Seconds standing at the parked car's rear trunk unloading departing suitcases or loading arriving suitcases. */
    trunk: [4.5, 7.5] as [number, number],
    /** Seconds locking the parked car before walking toward the garage elevator/stair core. */
    lockUp: [1.4, 2.4] as [number, number],
    /** Seconds getting into a parked car after loading luggage. */
    board: [1.6, 2.8] as [number, number],
    /** Seconds after the returning traveller gets in before the car backs out of its stall. */
    driveOffDelay: 1.5,
    /** Seconds inside the garage elevator and enclosed skybridge/tunnel between the roof deck and terminal hall. */
    elevatorTransit: [12, 20] as [number, number],
    /** Maximum active dynamic parked/moving cars kept per garage deck so open stalls never saturate over 24 h. */
    maxCarsPerGarage: 36,
    /** Seconds an unclaimed dynamic parked car remains in its stall before recycling when a garage nears capacity. */
    parkedRetention: 3600,
    /** Seconds a departing rider waits for a free module if every ramp on a garage is busy at once. */
    maxModuleWait: 25,
  },

  staff: {
    /** Look this far to either side of an officer's route across the hall to clear the road ramps, in metres. */
    hallReach: 20,
    /** Shifts start at this hour of the day and last this many hours: at each start the posts change hands. */
    shiftsFrom: 6,
    shiftHours: 8,
    /**
     * How the next shift comes to work (work unit 7, M2): by the ways into the building at these
     * weights, the airport's own choice (AirTrain from the long-term and staff car parks, BART, the
     * garages, a few dropped at the curb); each setting off to be at their post `early` seconds
     * before the shift, between the two at random, walking at `pace` metres a second, and none
     * setting off more than `longest` seconds before it. Those going off go home the way they came.
     */
    comeBy: [['airtrain', 35], ['bart', 25], ['garage', 30], ['curb', 10]] as [string, number][],
    early: [300, 900] as [number, number],
    pace: 1.3,
    longest: 2700,
    /**
     * Breaks (work unit 7, M3; src/sim/behaviour/work/breaks.ts), on California's terms: a rest for
     * every four hours worked or the greater part of them from three and a half, here of 15 minutes,
     * as is usual at an airport, and a meal of 30 for every five hours the day runs past. Each
     * holder's breaks come up to `stagger` seconds earlier or later, as a supervisor staggers them,
     * and a break waits up to `wait` seconds for someone to cover it before it is taken with the post
     * shut. A place has out at most `covers` of its posts held, and at least one, in covers: as many
     * as its lanes at a checkpoint, where a lane's crew covers its own; one for every two booths at
     * passport control; one for every four desks at check-in; a second hand at a shop or place to
     * eat, and at a claim hall's baggage service office; and one for every four of customs' officers
     * at a hall's way out and in its secondary room. A gate's agents take theirs between flights (M4), not here.
     */
    breaks: {
      rest: { minutes: 15, every: 4, least: 3.5 },
      meal: { minutes: 30, every: 5 },
      stagger: 1800,
      wait: 900,
      covers: { checkpoint: 1, customs: 0.5, checkin: 0.25, shop: 1, food: 1, claim: 1, secondary: 0.25 } as Partial<Record<string, number>>,
    },
    /** Hours of the day the shops and places to eat are open, staffed and taking money. */
    shopsOpen: [5, 23.5] as [number, number],
    /** Cleaners at work in the terminals (src/sim/behaviour/work/crews.ts): `day` of them between the hours `from` and `to`, `night` otherwise. */
    cleaners: { from: 5, to: 23, day: 36, night: 14 },
    /** Each cleaner's beat is within `reach` metres on foot of a staff door. Sample the public floor every `pitch` metres, leaving `clear` metres to walls and furniture. Stay for this many seconds at each stop. */
    wander: { reach: 350, pitch: 10, clear: 1, stay: [40, 200] as [number, number] },
  },
} as const;

export type BodyKey = keyof typeof CONFIG.runway.takeoffAccel;
