# Independent recheck of scanner routes, landing width and aircraft handoff

## Target

Base `fc958dd6848add26feb38da97ad5845c79df0b4a`. The reviewed source is Git tree `234c589032401e7f3c493ee7fc29cacbc88cf8a9`. The preserved patch applies to the round 5 tree `83e97543b965d7ff2bc789df2dda12ee66ae8305`. The binary Git diff is retained locally at `artifacts/reviews/sfo-boarding-release-three-1128.patch.gz`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

## Reports

### codex

Local Vitest passed all **4 tests in the 3 requested files** in 5.58 seconds.

- **Scanner to bridge, E3 and G3.** Every tested lane reached the bridge entrance clear of the rendered partitions, glazing, and readers. At E3, both front-row adults also cleared the reader at the sampled positions between simulation steps. [Lane checks](test/boarding-scanner-route.test.ts:53) · [Rendered adult checks](test/boarding-scanner-route.test.ts:83)
- **Fallback swivel decks, D3, E3, and B20.** Downward rays hit the deck at both the rotunda and cab joints at all seven lateral offsets, out to ±1.29 m, at 1 cm intervals along each joint. [Deck coverage check](test/bridge-landings.test.ts:33)
- **Family handoff, E4/A320.** With zero or four suitcases, both adults and both children cleared the aircraft doorway. Every person and bag finished within 1.5 mm of the sill in its last sampled frame. The distant-view figures met the same tolerance, and boarding completed exactly once per case. [Door clearance](test/boarding-door.test.ts:75) · [Final positions and completion](test/boarding-door.test.ts:85)

## Findings and disposition

F119, F121 and F125 passed their eligible repair recheck. The two E3 reader posts sit 0.36 m farther out from their lane centreline, and the G3 turn goes around the reader. Both swivel decks cover the full measured walking width. Each family member and bag traverses the final interpolation interval before boarding completes. F127 was independently closed by the aircraft-mesh check recorded in round 6.

## Verification

The reviewer checked the exact staged source and ran four regression cases in the three requested files. The full-width test casts 5,502 rays across both joints at three gates. The E4 family tests check the registered mesh and both rendering distances, with and without suitcases.

## Round outcome

All material boarding findings are resolved within the tested gate, aircraft, rendering and simulation cases.
