# Bags handled as an airport handles them: unclaimed, offloaded, odd-size, inspected and sorted

Status: active
Owner: Claude, main session
Created: 2026-12-03
Updated: 2026-12-03

## Problem and outcome

Asked the life of a bag, the session found five things an airport does with bags that the simulation does not, and the owner asked on 3 December for all five: a passenger who misses an international flight has their bag fly without them, though the rules say it must come off; the odd-size belt is never used; no bag is ever left unclaimed; customs never inspects a bag; and a bag changing planes waits a fixed time and is put on the onward aircraft, with no sorting.

The outcome: some bags are left on the belts and taken by a baggage service agent to the hall's baggage service office; the bags of a passenger who does not board a flight abroad are found in the hold and taken off before it leaves, and their owner collects them at the office; odd-size items come out at the odd-size claim; customs refers some arriving passengers to secondary, where their bags are opened or X-rayed; and every bag leaving SFO, checked here or changing planes, goes through the bag room's sorter to its flight's make-up position, and out to the aircraft on its carts, or is left behind when it comes too late.

## Scope

Included, each milestone merged to main on its own:

- M1, baggage service and unclaimed bags: a baggage service office in each claim hall (a counter by a wall, a pen for the bags it holds, and an agent's post kept by the staff rules of work unit 7); some arriving bags whose owner did not fly with them (on a flight within the US a bag may fly without its owner); a bag nobody takes is lifted off the belt by the agent once it has gone round long enough, and held at the office.
- M2, bags matched to passengers on flights abroad: when a passenger with checked bags does not board a flight abroad, their bags are found in the hold and taken off before it leaves, the pushback waiting for it and the flight board saying why; the bags go to the baggage service office of the hall the passenger leaves by, and the passenger collects them there on the way out. On flights within the US the bags fly, as the rules there allow.
- M3, odd-size items: some checked items are odd-size (golf, ski and bike bags and boxes, car seats, strollers); they come out at the odd-size claim where the map has one (United's, in Terminal 3), and their owners fetch them there after the belt; elsewhere they come round on the belt as now.
- M4, customs: international arrivals pass customs' exit control after collecting their bags; a share are referred to secondary, the mapped secondary processing areas, where officers open or X-ray their bags at a table before they leave.
- M5, sorting: bags checked here and bags changing planes go through the bag room's sorter to their flight's make-up position, which opens some hours before departure and closes before it; carts leave the make-up for the aircraft; bags changing planes come from the inbound aircraft on transfer carts to the sorter, or straight to the onward aircraft when the connection is tight; a bag too late for its make-up is left behind, counted, and sent on a later flight.

Excluded: delivering held or late bags to their owners' homes; the bag room drawn in the 3D world (the baggage handling view stays an illustration); checked-bag screening as a process of its own (the sorter's time includes it); international passengers changing to domestic flights, who would re-check their bags at the mapped re-check counters (a follow-up once M4 and M5 are in).

Each milestone changes what the simulation does, so it writes the goldens anew (`node tools/sim/goldens.ts --write`) and says why in its commit; the day runs' judged criteria still pass, with every bag accounted for.

Odd-size items need models of their own. Polyfork's catalogue is checked first, and a download asks the owner first; what it has no model of is made in `tools/models/original/`.

## Approach

The rules are the behaviour library's, in a new section, `src/sim/behaviour/baggage/`, written without the airport so that another simulation can use them: when a bag left on a belt is taken off; whose bags come off a flight, and how long finding them takes; which items are odd-size; who customs refers and how long an inspection takes; when a flight's make-up opens and closes and when its carts leave. Each comes with tests on made-up scenes and an entry in `docs/design/behaviour.md`.

The airport supplies the places and the people: the offices and their agents, the odd-size claim, the secondary areas and their officers, the bag room's make-up positions, and the walks between them. The ledgers stay where they are (`src/sim/terminal/baggage-ramp.ts` outbound, `src/sim/terminal/baggage-claim.ts` inbound), each extended with the new outcomes, so that the sums the people day judges still close.

Small scenes first: one belt with a bag nobody takes; one aircraft with a passenger who does not come; one odd-size item; one referral; one flight's make-up. Then a busy morning, then the day.

## Acceptance criteria

- [ ] Every bag is accounted for at the end of the day, the ledgers' sums extended with the new outcomes (offloaded, held at baggage service, inspected, left behind at the make-up), and the people day's judged criteria pass.
- [x] M1: bags nobody takes are lifted off the belts by an agent and held at the office; none goes round longer than the rule allows; the agent's walk, lift and carry are drawn.
- [x] M2: no flight abroad leaves with a bag of a passenger who did not board it; its pushback waits for the offload, and the passenger leaves with their bags from the office.
- [x] M3: odd-size items reach the odd-size claim and are fetched there by their owners, drawn as odd-size items.
- [x] M4: a share of international arrivals is referred to secondary, and their bags are inspected there before they leave.
- [ ] M5: every outbound bag reaches its aircraft through its flight's make-up, or is left behind and counted; bags changing planes are sorted, or go straight across when the connection is tight.
- [ ] The rules are in `src/sim/behaviour/baggage/`, held by tests on made-up scenes, and in the catalogue.

## Implementation steps

- [x] M1, baggage service and unclaimed bags: an office in each of the seven claim halls with belts of their own; one bag in two hundred off a flight within the US with no owner come for it, swept off after 25 minutes by the office's runner and held in its pen; those whose bags never came reporting at its counter (`test/baggage-service.test.ts`).
- [x] M2, bags matched to passengers on flights abroad: one party in fifty sat in a lounge or at a café table loses track of the time and stays on 5 to 80 minutes past when it should have gone, and some miss their flight; the ramp's ledger keeps each hold's loads in order, and when a flight abroad closes its doors without a party that checked bags on it, here or changing planes, those bags are pulled from their carts or dug out of the hold by a crew called to it, the last load in first; the pushback waits for the hold to be shut, the board says "Offloading bags", and the party waits at its claim hall's baggage service office for its bags and leaves with them (`test/bag-match.test.ts`, `test/flight-board.test.ts`; the day: seed 7's people day has bags taken off flights abroad, every one handed back).
- [x] M3, odd-size items: one party in fifty with checked bags has a golf bag or skis in their travel bags besides them, golf three times to skis' two, carried by hand from the ramp and out 2 to 10 minutes after the party's bags; Terminal 3's go to United's odd-size claim, the only one mapped, and every other hall's come round on the party's own belt; on a belt an item lies along it over two places, put on only when both come by the feed free, resting on the plates either side of its middle; its owner takes their bags off their own belt first, then fetches it at the odd-size claim and pulls it away on its wheels in the left hand, a case carried beside it in the right; a party's things are shared out as they are checked, golf bags and skis to grown-ups and no more than one thing a hand while anyone has a hand free, each in the hand it stays in (`test/odd-size.test.ts`, `test/claim-belt-lie.test.ts`, `test/claim-pull.test.ts`, `test/behaviour-baggage.test.ts`). Not done: bike boxes, car seats and strollers, which need models (Polyfork's would be a download, which asks the owner first); odd-size items checked in by departing passengers, which the plan does not ask for.
- [x] M4, customs: four desks across the way out of A's and G's claim halls, each a post of its own, opened as the line needs and held open through a lull (`openHeld`, a new rule of the lines library), and those waiting in single file back into the hall, up to 40 places, bending round the belts and those waiting at them; a party off a flight abroad is called to a free desk, looked at for 2 to 6 seconds, and three in a hundred of those with bags are sent to secondary, none with no bag; the mapped secondary room beside each hall is walled with its door and a staff door, and those sent wait inside along its wall for the X-ray (their bags lifted on, through at 0.25 m/s, lifted off at the far end) or one of six benches (opened and gone through for the questions and 2 to 6 minutes a bag), 35 in a hundred to a bench; bags are drawn on the belt and on the bench, the party empty-handed meanwhile (`test/customs-exit.test.ts`, `test/behaviour-baggage.test.ts`, `test/behaviour-lines.test.ts`, `test/staff-breaks.test.ts`; the day: seed 7's people day has bags looked in at both the X-ray and the benches). Found and not mended here, as it is the map's and older than this work: 372 m of road is drawn across the International Terminal's arrivals floor, in its arrival waiting area, check-in hall and both secondary rooms (G's X-ray stands on the Arrivals road, at 0.6 to 1.3 m where the floor is at 0.6; a service road crosses A's room at 2 to 3 m). The map has those roads at about the ground's height where the International Terminal's Main Hall stands over them, and the simulation has the hall's arrivals floor at the ground's height too, 0.6 m.
- [ ] M5, sorting.
- [ ] Independent review of the five together, its findings fixed or recorded.

## Outcome

Pending. Record the verified revision, checks and limitations at closure.
