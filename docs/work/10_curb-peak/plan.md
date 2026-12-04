# Clear the curbs near customs G at the midday peak

Status: active
Owner: Claude, main session
Created: 2026-12-04
Updated: 2026-12-04

## Problem and outcome

At the midday peak the road traffic jams at the arrivals curbs near the International Terminal's customs hall G and Terminal 3. With the app opened at 11:30 on seed 7 (its own start: 30 minutes run first, the roads for the last 7), the hall's pick-up road (road-network link 1215, map edge 691) has more than 15 vehicles standing on it waiting to pull up for 49 of the next 100 minutes, 36 at the most; on seed 3, for 80 of 100 minutes, 38 at the most. Terminal 3's arrivals curb on link 2839 has up to 46 vehicles bound for it standing on the four links before it (the next one on its way and the three after: this plan said three until the review, though the benchmark has counted four from the start). Work unit 9 left this as a known limit of its curbs: at the peak every curb near customs G is full, and drivers go by length.

Where it comes from, measured on seed 7 five minutes at a time: from 11:50 to 12:05 the flights clearing customs G send about 400 vehicles an hour to the curbs near it, while the hall's 91 m pull-up stretch makes about 135 stops an hour, link 2839 about 110 and link 3342 about 50, each with a queue behind it the whole time. A third of the vehicles bound for the hall's road are taxis, shuttles and buses, which at SFO load at the centre islands and not at the kerb. And vehicles held more than 22 m short of their place wait behind those loading, so a curb serves well below what a real one of its length does.

The outcome: at that peak no curb road has more than 15 vehicles waiting to pull up and no more than 10 bound for one curb stand on the links before it, with every pick-up and drop-off still made, by rules the real airport follows, the same for every terminal.

## Scope

Included: who loads at which kerb, where drivers wait before their traveller is ready, and how a kerb turns over, as far as the evidence needs; the tests, tunables and design notes that go with them.

Excluded: less demand (the trips per passenger, the waves, who comes by car) without a source; a curb longer than the map's road beside its building; the roads' heights and the map, which the raw extract (not on this machine) would be needed to change; new places on the map that the map does not have.

## Approach

Three independent branches, one per family of mechanism (who loads at which kerb; drivers waiting off the road until their traveller is out; how fast a kerb turns over), each given the same brief and the same fixed benchmark and no sight of the others, were measured on the five tuning runs; the coordinator scored each on the four held-out runs it was not shown, and audited each for a jam moved where the benchmark does not count (vehicles standing anywhere on the network, the worst link that is no curb, trips round for a stop, errands that could not start, by kind). The benchmark starts the simulation as the app does and steps a minute at a time; per curb link per minute it counts the vehicles waiting to pull up on it and those bound for it standing on the four links before it, and over the run the stops, pick-ups, drop-offs, given-up stops and turned-away errands. Five tuning runs (seed 7 at 11:30, 10:00 and 19:30; seeds 3 and 8 at 11:30) and four held-out runs (seeds 11 and 12 at 11:30, seed 7 at 13:00, seed 5 at 17:00).

The route taken, how fast a kerb turns over. The kerb lane was both the queue for a curb and where vehicles stood to load: every driver bound for a curb was held to its kerb lane from up to 320 m back, so whoever stood at the kerb held up everyone behind whose place was further on. From the app's start at 11:30 on seed 7, over the next hour the hall's pick-up curb (115 m) stood 86% empty on average, 3 vehicles pulled up at it, while 21 stood in the kerb lane behind them, each driver nearly 10 minutes on its road before pulling up; on the same run after the change it makes 151 stops an hour where it made 134, each driver 37 s on its road before pulling up, and none stands in the kerb lane. Now a driver with a place at a curb comes along it in the lane beside the kerb lane, slows from 70 m before its place (on the road before as well, where the place is near the curb's start), pulls in at a space near its place and has pulled up only once it is across; a driver whose way keeps it in the kerb lane goes round one pulled up there where the lane beside lets it by and it can come back in past them, into a space with room to stop behind the next one standing from the speed it will have by then, or before the link's end, and otherwise waits behind them. So the kerb lane is a row of spaces, as an airport curb is reckoned: where nobody may stand two deep, as many at once as its length over the length a vehicle needs (ACRP Research Report 266), about 7.6 m a car (FAA AC 150/5360-13). The design is in [road lanes](../../design/road-lanes.md), The kerb. With the repairs of its review ([review 0](reviews/0_implementation.md)), on all nine runs: at most 1 waiting on a curb's road (11 to 38 before), at most 4 bound for a curb standing on the four links before it (14 to 46), no stop given up (2 to 36), pick-ups 1.6% to 24% more than before, drop-offs 0.3% fewer (seed 5 at 17:00) to 11% more, errands turned away 2 to 15 more on four runs, as many on two and 10 to 25 fewer on three; vehicles standing anywhere on the network 6 to 22 on average where 49 to 143 were, the worst links traffic signals as before.

Tried and not taken, each recorded in [road lanes](../../design/road-lanes.md), Tried and dropped: drivers for a full curb waiting in the map's cell phone lot until one near their traveller has room (no curb road over 12 waiting on any run, but up to 19 bound for Terminal 3 still stood before it, behind those pulled up at Terminals 1 and 2); and ride apps and taxis loading where SFO has them, at the garages' zones and the centre islands (up to 20 waiting on the hall's road, 26 before Terminal 3). With the kerb turning over, no curb near G fills at the peak, so neither is needed.

## Acceptance criteria

- [ ] On every tuning and held-out run, no curb link ever has more than 15 vehicles waiting to pull up, and no more than 10 bound for one curb stand on the four links before it.
- [ ] Every run makes at least 97% of the baseline's pick-ups and of its drop-offs, counting only stops made, and gives up no more stops and turns away no more errands than the baseline's plus 10% plus 5. Corrected after the review: this said "with no more errands turned away", where the done-condition fixed before the search counted errands turned away only where turning them away cleared the road, and its scoring allowed the baseline's plus 10% plus 5. As first written it is not met: four of the nine runs turn away 2 to 15 more (1% to 7%), most of them errands to or from a car park with no way on the map's roads, which the change in how the roads run draws again ([review 0](reviews/0_implementation.md), F10).
- [ ] The queue is not moved: no other curb road, the links before them or the loop roads fill instead.
- [ ] What the change adds that the real airport does is backed by a source, and anything it changes about where or how vehicles pick up or set down holds for every terminal by one rule.
- [ ] The gates pass with no test weakened; `test/flight-curbs.test.ts` keeps its bound, and a test holds the peak.

## Implementation steps

- [x] Fix the benchmark and its baselines, and the acceptance above, before any candidate (done 2026-12-04, against 750a538).
- [x] Run the three branches and score them on the tuning and held-out runs, with an audit against the disqualifiers.
- [x] Integrate the strongest route on main with its tests, tunables and design notes.
- [x] Independent review of the change; mend its findings ([review 0](reviews/0_implementation.md), mended in the commit that adds it).
- [ ] Gates, goldens, visual check at the peak; close the unit.

## Outcome

Pending.
