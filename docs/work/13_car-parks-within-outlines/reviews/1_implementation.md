# Review 1: implementation

## Target

- Reviewed revision: `c8282cbf3caccd1bfa29d69f965bbefb9157a47d`, on main, in a scratch clone of the repository checked out at it.
- Scope: the car parks' part of its diff against `18b2abf495eaa587cb530c8048c96ce6802871b8`: `src/shared/kit-buildings.ts`, `src/shared/garage-decks.ts`, `src/sim/terminal/garage-walk.ts`, `tools/sim/people.ts`, `test/kit-buildings.test.ts`, `test/garage-decks.test.ts`, `test/garage-walking.test.ts`, `test/arrivals-curbs-seen.test.ts`, `tools/visual/controls.mjs`, and the car-park lines of `docs/design/storeys.md`, `docs/learning/defect-register.md` and `docs/learning/gate-proofs.md`. The walking change in the same commit was reviewed in [round 0](0_implementation.md) and was out of scope here. `test/goldens.json` was context.
- Reviewed after landing: the car parks landed with no independent review, and the owner asked for one on 10 December.
- The files the report cites are unchanged on main from this revision to `8bf82ce`, so its line numbers hold there too.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. It read the clone, given the problem the change means to solve and seven claims to check, and ran the car parks' tests and the day tests there.
- One lane, bounded to the car parks' part of the commit.
- The links in the report below are shortened from the scratch clone's paths to the repository's. That is the only change to it as written.

## Reports

### codex (KEEP)

## Findings

- **Minor — the least-size fallback is sampled, not exhaustive.** [`cutBack`](../../../../src/shared/kit-buildings.ts:145) checks candidate positions at most 0.25 m apart, then returns `null` if none fit. A concave outline with a valid placement window narrower than that and between the sampled positions could therefore lose a copy despite a 0.6-scale box fitting. The current map test passes, but its independent search also samples positions (at 0.1 m) in [`test/kit-buildings.test.ts`](../../../../test/kit-buildings.test.ts:211); a synthetic concave outline with a narrower fit window would expose this limitation.

- **Material verification gap — the required visual gate is unverified.** The change affects drawing and the control script, and [`AGENTS.md`](../../../../AGENTS.md:57) requires `npm run visual` and inspection of its captures. I did not run it because it writes captures and prunes older ones in this read-only tree.

## Assessment

The current-map results support the intended fix. `boxWithin` checks inset corners, interior ring vertices and boundary crossings; `kitBuildings` applies cutbacks only to `lay: 'grid'` and leaves a building mapped if no placement fits ([`kit-buildings.ts`](../../../../src/shared/kit-buildings.ts:100), [`kit-buildings.ts`](../../../../src/shared/kit-buildings.ts:245)). The renderer and garage simulation use the shared placement function, and deck stalls scale with each placement ([`world.ts`](../../../../src/render/world.ts:127), [`garage-decks.ts`](../../../../src/shared/garage-decks.ts:102)). Non-grid placement logic is unchanged.

The deck overhang limit takes the minimum across copies, and the drive-out turn adjusts for module depth; the tests check stalls and the car’s full outline against the ramp wall ([`garage-decks.ts`](../../../../src/shared/garage-decks.ts:101), [`garage-walk.ts`](../../../../src/sim/terminal/garage-walk.ts:313), [`garage-walking.test.ts`](../../../../test/garage-walking.test.ts:164)). The people-day check fails when the no-stall fallback occurs, and the visual control assertion no longer excuses the garage as a hider ([`people.ts`](../../../../tools/sim/people.ts:170), [`controls.mjs`](../../../../tools/visual/controls.mjs:739)).

The scoped additions preserve the repository boundaries: placement code imports no renderer or DOM modules, garage walking uses simulation configuration and seeded RNG interfaces, and the repo test guards the single layout path ([`kit-buildings.ts`](../../../../src/shared/kit-buildings.ts:9), [`garage-walk.ts`](../../../../src/sim/terminal/garage-walk.ts:22), [`repo.test.ts`](../../../../test/repo.test.ts:59)).

## Checks

`npx vitest run test/kit-buildings.test.ts test/garage-decks.test.ts test/garage-walking.test.ts test/arrivals-curbs-seen.test.ts` passed: 21 tests. `npx vitest run test/day.test.ts` passed: both day benchmarks, including the people run and its pinned fingerprints. I did not run the visual gate, typecheck, build or audit.

**Verdict: Not approved to ship yet.** The focused and day tests pass for the current data, but the least-fit search has a narrow-window completeness risk, and the required visual gate remains unverified.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | Minor: when no box cut back by eighths fits, `cutBack` tries boxes of the least size 0.25 m apart. On an outline whose only fitting window is narrower than that, it could leave out a copy that would fit. | Accepted as minor; not mended. This can only leave a copy out, never lay one outside its outline: `boxWithin` checks every box laid. `test/kit-buildings.test.ts` searches every tile left out for a copy of the least size, 0.1 m apart, and passes on the map as it is. So nothing is left out today that would fit at that spacing, and new map data that left one out would fail it. | Noted. |
| F1 | Material, as a gap in this round's checks: the reviewer did not run `npm run visual`, which its read-only workspace could not. | Answered. Before landing, the author ran it on this revision (87 captures, 60 of 60 control checks) and looked at the captures. For this round it was run again on a clean copy of the revision, after `npm run build`, with the same result (see Verification). | None. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- The reviewer ran the car parks' four test files (21 tests) and `test/day.test.ts` (both day runs and their pinned fingerprints) on the revision, and they passed. It did not run typecheck, build, audit or the visual run.
- For this round, `npm run build` and `npm run visual` were run on a clean copy of the revision: 87 captures, slowest 53.6 fps paused and 51.7 fps at the morning peak, and 60 of 60 control checks. The arrivals-curb check followed traveller 9972 for 1019 frames, 825 of them out of doors: none drawn picking someone else, and none of 170 looks not seeing them.
- Captures looked at: `day-fixed-terminals.png`, where the Domestic Garage's copies lie inside its loop of roads, and `day-inside-curb.png`, the arrivals curb from above, where the people at the curb are seen and the car park's decks stand beyond the roads, not over the curb.
- Before landing, the author ran typecheck, `npm test` (146 files, 1531 tests), build, audit and the visual run on this revision, and they passed (the plan's Outcome).

## Round outcome

The reviewer did not approve to ship, pending the visual run and with F0 open. The visual run passes on the revision (F1), and F0 is minor and noted. No material finding is open, and nothing in the change is to be mended.
