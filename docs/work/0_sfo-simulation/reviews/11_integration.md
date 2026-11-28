# Integrated baggage handling and public claim floor

## Target

Base `d445b3633823cfb318ccb8e3ad1f19d0c80d65ef`. The reviewed source is Git tree 0fcb6c3cd8d08aafd1a61328828f19564ae475df. The binary Git diff is retained locally at `artifacts/reviews/baggage-20261128/airport-integrated-review11.patch`.

## Reviewers and coverage

- claude (claude-opus-5-5, max) — keep.

- codex (gpt-6.2-astra, max) — keep.

## Reports

### claude

I found no release-blocking regression in what I covered, and I saw no failure. Nothing was run: Bash was denied after my first command, so everything below comes from reading the source.

That first command did work. It confirmed `0fcb6c3` is a tree object, and its diff against `d445b36` lists the same 73 files as the staged status. After that I read the working-tree files with the Read tool. I couldn't confirm they are byte-identical to `0fcb6c3`.

## Findings

1. **A curved belt can turn a whole claim into "lost bags". This is unconfirmed, and could block release if it happens.**
   - The comment at `src/sim/terminal/baggage-stands.ts:8-9` says curved sections are left out only "when a straight section is available".
   - The code doesn't do that. Line 17 skips every curved spot, with no fallback, so a belt with no straight section gets zero pickup spots.
   - `terminals.ts:1536` then drops that belt and the carousel becomes `-1`. `register()` marks every case lost because there is no belt (`baggage-claim.ts:47`).
   - The party never walks to a claim (`terminals.ts:1549-1554`). It waits until 900 s after its bags are ready, then leaves counted as `lost`. Arrival areas with no mapped claim end up the same way (line 1556).
   - Whether any real claim hits this depends on the belt and claim data, which I didn't check.

2. **No free waiting spot leaves a party standing wherever it stopped. Low.** When `reserve(line.waits)` finds nothing, the party waits 6 s in place without reserving any space, which may be in an aisle (`terminals.ts:1649-1652`).

3. **An old pickup spot lingers. Cosmetic.** The random pickup spot picked on arrival (`terminals.ts:1550-1551`) stays recorded when the party is sent to a waiting spot instead. It does no harm, because the edge check requires the party to own the spot (`terminals.ts:1805`).

## Checked, no issue found
- **Bag counts balance.** Checked plus transfer-accepted bags always equal pending + loaded + returned + left-behind + misrouted, through accept, transfer, loading and cancel. Cancelling twice changes nothing.
- **Hold timing.**
  - A partly filled inbound cart takes more cases only until work on it starts.
  - Loading and unloading jobs share one list and run one after another.
  - Bags ready later than 15 minutes before departure are left behind.
  - Pushback waits for pending bags and for unloading to finish (`airside.ts:625`).
- **Case IDs.** A case keeps one ID from the inbound cart through the belt to the owner's hand. Connecting bags keep their ID from the inbound cart to the onward hold, and none reaches the claim belt.
- **Desk cart.** Bags dropped at check-in become cases at 1.2 s intervals.
- **Claim belt.**
  - A case goes onto the belt only when an empty slot passes the inlet, at most one per slot.
  - Each reach lifts one case and fails if the owner has stepped away. The slot frees when the owner touches the case.
- **Spot handoff.** A spot stays reserved while its owner walks away, until they are more than radius + 1.1 m from it. Both the front-of-belt and waiting spots use the same overlap check.
- **Baggage room replay.**
  - It only reads the belt data and never moves a case.
  - Keystrokes inside the dialog don't reach the airport.
  - It restores the renderer's viewport, scissor, exposure and clear colour after drawing.

## Not covered
- **Family members' walk from the D exit to Claim 4.** Review 10's finding was that a family member, drawn offset from the leader, ended up inside Claim 3. I didn't read `people-layer.ts`, `claim-family-trajectory.test.ts` or `claim-aisles.test.ts`, so the fix described there is unverified. The detour graph in `claim-aisles.ts` reads correctly for the party centre.
- **Ops control wiring and renderers.** I didn't read `ops-source.ts`, `ops.ts`, `main.ts`, `baggage-room-scene.ts`, the claim and ramp renderers, `gse-layer`, the arrivals floor, the terminal map, or any tests.
- **Reviews 9 and 10.** I read both. Their recorded fixes (glazed curb door, café and restroom storeys, inset drawing order and cropping) I took as written and didn't check against the source.

### codex

**Two release blockers reproduced** in staged tree `0fcb6c3c` against `d445b36`.

1. **Collected cases lose their identity on the way out.** In seed 7 at 08:08:00.5, party 1690 still owned case 2084 after moving to the landside floor. At both 50 m and 650 m, the renderer submitted no instance of that case. Both rendering paths look up owned cases only on the arrivals floor. Garage, AirTrain and BART exits all use the landside floor. [Near rendering](src/render/dynamic/people-layer.ts:289) · [Distant rendering](src/render/dynamic/people-layer.ts:391) · [Exit routing](src/sim/terminal/terminals.ts:1397)
2. **A claimant who steps back can keep a clear front spot reserved.** At 9 of Claim 4’s 36 front spots, a solo claimant moved to the nearest assigned waiting spot and still blocked a second solo claimant from taking the old spot. At belt phase `0.935`, their centers would be 0.790 m apart. The allocator permits 0.780 m between solo claimants, but the old reservation requires 1.490 m of movement to clear. It stays held while the first claimant waits for another bag. [Reservation and clearing](src/sim/terminal/baggage-stands.ts:45) · [Step-back path](src/sim/terminal/terminals.ts:1666)

I traced inbound unload through cart timing, intake, reclaim and owner pickup, plus outbound desk acceptance, connecting case IDs, actual hold loading, pushback timing, equipment clearing and case accounting. I also inspected the illustrative Ops control, its typed data sources, the public floor and inset repairs, and reviews 9 and 10. A four-member family reached all 12 sampled Claim 4 stances from the D exit, with a minimum sampled member-center clearance of 0.88 m from the surveyed belts. Verification used source and focused read-only probes. Full gates, simulated days and browser runs remain with the owner.

## Findings and disposition

The cross-storey replay showed that sampled owners kept their tags upstairs but their renderer stopped displaying those tags. A second replay found that a waiting passenger could retain a front reservation after returning to a clear rear position. Both receive targeted simulation/rendering regressions. The curved-belt caveat did not reproduce at SFO: the fixture explicitly verifies at least one available front position on every configured belt. Waiting parties can still occupy the larger hall when the available waiting strip fills.

## Verification

Pure and actual-runtime checks cover real check-in case releases, incoming and outgoing loads, warm starts, cancellation, domestic onward transfers, belt slot conservation, no duplicate owner at hand contact, the generic baggage-room replay and clearance for described SFO family paths. The browser showed ordinary case 2489 leaving the carousel with its owner and preserving ownership more than eight metres later. Operations replayed case 4705 from cart to handler to intake and returned to the same paused camera and clock.

## Round outcome

The release candidate is held for the two reproduced handoff findings.
