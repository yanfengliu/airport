# Clear the curbs near customs G at the midday peak

Status: active
Owner: Claude, main session
Created: 2026-12-04
Updated: 2026-12-04

## Problem and outcome

At the midday peak the road traffic jams at the arrivals curbs near the International Terminal's customs hall G and Terminal 3. With the app opened at 11:30 on seed 7 (its own start: 30 minutes run first, the roads for the last 7), the hall's pick-up road (road-network link 1215, map edge 691) has more than 15 vehicles standing on it waiting to pull up for 49 of the next 100 minutes, 36 at the most; on seed 3, for 80 of 100 minutes, 38 at the most. Terminal 3's arrivals curb on link 2839 has up to 46 vehicles bound for it standing on the three links before it. Work unit 9 left this as a known limit of its curbs: at the peak every curb near customs G is full, and drivers go by length.

Where it comes from, measured on seed 7 five minutes at a time: from 11:50 to 12:05 the flights clearing customs G send about 400 vehicles an hour to the curbs near it, while the hall's 91 m pull-up stretch makes about 135 stops an hour, link 2839 about 110 and link 3342 about 50, each with a queue behind it the whole time. A third of the vehicles bound for the hall's road are taxis, shuttles and buses, which at SFO load at the centre islands and not at the kerb. And vehicles held more than 22 m short of their place wait behind those loading, so a curb serves well below what a real one of its length does.

The outcome: at that peak no curb road has more than 15 vehicles waiting to pull up and no more than 10 bound for one curb stand on the links before it, with every pick-up and drop-off still made, by rules the real airport follows, the same for every terminal.

## Scope

Included: who loads at which kerb, where drivers wait before their traveller is ready, and how a kerb turns over, as far as the evidence needs; the tests, tunables and design notes that go with them.

Excluded: less demand (the trips per passenger, the waves, who comes by car) without a source; a curb longer than the map's road beside its building; the roads' heights and the map, which the raw extract (not on this machine) would be needed to change; new places on the map that the map does not have.

## Approach

Pending: three independent branches, one per family of mechanism (who loads at which kerb; drivers waiting off the road until their traveller is out; how fast a kerb turns over), each measured on the same fixed benchmark; the strongest supported route, or a combination, is integrated here. The benchmark starts the simulation as the app does and steps a minute at a time; per curb link per minute it counts the vehicles waiting to pull up on it and those bound for it standing on the three links before it, and over the run the stops, pick-ups, drop-offs, given-up stops and turned-away errands. Five tuning runs (seed 7 at 11:30, 10:00 and 19:30; seeds 3 and 8 at 11:30) and four held-out runs not shown to the branches (seeds 11 and 12 at 11:30, seed 7 at 13:00, seed 5 at 17:00).

## Acceptance criteria

- [ ] On every tuning and held-out run, no curb link ever has more than 15 vehicles waiting to pull up, and no more than 10 bound for one curb stand on the three links before it.
- [ ] Every run makes at least 97% of the baseline's pick-ups and of its drop-offs, counting only stops made, and gives up no more stops than the baseline's plus 10% plus 5, with no more errands turned away.
- [ ] The queue is not moved: no other curb road, the links before them or the loop roads fill instead.
- [ ] What the change adds that the real airport does is backed by a source, and anything it changes about where or how vehicles pick up or set down holds for every terminal by one rule.
- [ ] The gates pass with no test weakened; `test/flight-curbs.test.ts` keeps its bound, and a test holds the peak.

## Implementation steps

- [ ] Fix the benchmark and its baselines, and the acceptance above, before any candidate (done 2026-12-04, against 750a538).
- [ ] Run the three branches and score them on the tuning and held-out runs, with an audit against the disqualifiers.
- [ ] Integrate the strongest route on main with its tests, tunables and design notes.
- [ ] Independent review of the change; mend its findings.
- [ ] Gates, goldens, visual check at the peak; close the unit.

## Outcome

Pending.
