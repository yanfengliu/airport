# Capacity and claim-approach clearance

## Target

Base `13601ddc4cb85438945ce9cfdd20ddb357149d88`. The reviewed source is Git tree 3a0a9856114ac6562b08f56c96bbeff17871fc31. The binary Git diff is retained locally at `artifacts/reviews/baggage-20261128/airport-claim-aisles.patch`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

## Reports

### codex

Two collision-clearance defects remain in `3a0a9856` versus `13601ddc`.

1. **[P2] An arrival can wait inside a protected aisle when the rear strip is full.** The initial walk targets a holding cell before reserving a spot. If allocation fails, the party waits six seconds in place and retries. On area A’s belt index 17, I filled the strip with 15 four-person parties and walked one arrival from the mapped exit. It stopped unreserved, 1.26 m from the protected aisle at phase `0.665`, inside the required 2.10 m clearance. [Initial approach](src/sim/terminal/terminals.ts:1551) · [Retry](src/sim/terminal/terminals.ts:1648)

2. **[P2] Front allocation checks the endpoint alone.** On Terminal 2 Claim 4, the allocator selected phase `0.755` for a four-person party. The endpoint cleared a waiting family by 2.13 m, but the approach waypoint was only 1.51 m away. Running the walking script brought the party centers within 0.16 m while the waiting family still owned its spot. [Reservation check](src/sim/terminal/baggage-stands.ts:87) · [Walking script](src/sim/terminal/terminals.ts:1645)

All 20 belts accommodated 5–7 protected frontages alongside 15–21 four-person waiting parties in my static check. Owner identity checks remain intact, and seven focused tests passed. The 1,200-operation test checks index equivalence for reservations. The physical gate follows one owner through pickup and exit, but neither test measures clearance from other parties during the walk. The owner’s 13:48 replay confirms throughput recovered at both sampled belts. [Owner check](src/sim/terminal/terminals.ts:1799) · [Baggage tests](test/baggage-flow.test.ts:170)

## Findings and disposition

With the rear strip full, a new arrival could wait unreserved in a protected aisle. A different family could also occupy the path to a front position even when the endpoint itself was clear. Travellers now request a position before entering from the public arrivals entrance. The allocator checks both walking segments, from the grid entry past the approach point to the belt lip, against existing reservations.

## Verification

The arrival regression fills an A hall strip with four-person families, obtains the actual arriving passenger script and verifies the passenger waits at the entrance, clear of the belt, before taking newly vacated space. The measured Claim 4 phase .755 fixture verifies the 2.13 m clear endpoint and refuses the route in both allocation orders. Ten physical-custody and reservation tests passed.

## Round outcome

Both reproduced local collision findings were repaired. The tested release preserves the physical handoff and the requirement for multiple open pickup approaches on all twenty belts.
