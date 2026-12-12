# Review 0: implementation

## Target

The reviewed base was `b8e18863c1f104e12dc179908e5e20caf8da8ea3`. The paths below in `e8aac6ce6c8e297eedc469bf26edcc689e3b1100` reproduce the reviewed contents byte for byte. The 13 files under `src`, `test` and `tools` excluding `test/mapped-baggage-claim.test.ts`, `src/app/inspect.ts` and `test/passenger-picking.test.ts` match `review.patch` with SHA-256 `f8d7aff065cf63201f52b916e1367f68633a736ccdd00968354cfa838cfae9e9`.

## Reviewers and coverage

An independent local Codex reviewer checked the geometry, floor switching, bridge passengers, bags, picking and existing captures. I ran the game and the gates. External command-line review was unavailable because automatic approval had blocked sharing private repository contents with those tools. The review excluded documentation.

## Reports

### Local Codex reviewer

No material findings. I verified that the 13-file diff under src, test and tools on main at b8e18863c1f104e12dc179908e5e20caf8da8ea3 matches review.patch, SHA-256 f8d7aff065cf63201f52b916e1367f68633a736ccdd00968354cfa838cfae9e9.

The matching G1 captures show the loose bridge, display, partitions and box gone, with the passage into passport control intact. The A and G captures show continuous galleries over pavement. The footprint keeps the Terminal 1 walkway, clips unsupported walls and leaves openings for service roads. The new geometry checks cover both wings and the adjoining G1 partition. The existing split-floor test checks every walking cell at its own height.

I traced the floor switch through both bridge groups and the near and far passenger draws. Hiding a party also removes its luggage and pick targets. The level hint in src/sim/planned-path.ts already keeps bridge travellers and their carry-ons in Departures until they enter the terminal. The control check verifies that the bridge meshes and docking displays leave Arrivals and return with the roofs.

I reviewed the patch, surrounding code and existing captures and visibility log. I did not run the gates or drive a live passenger follow.

## Findings and disposition

The reviewer found no material issue. The full run then exposed an incomplete canvas stub in the baggage claim tests. The fixture change is covered by [review 1](1_integration.md).

## Verification

The 34 focused checks passed. I inspected G1, the A and G galleries and the Terminal 1 connection. In the first full run the new pavement texture called stroke() on a test canvas that lacked it, so four baggage claim tests did not run. The other 1,555 passed.

## Round outcome

The cutaway and its focused checks passed review. The baggage claim fixture required a correction.
