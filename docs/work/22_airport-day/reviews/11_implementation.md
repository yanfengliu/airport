# Review 11: implementation

## Target

- Reviewed revision: `16e1442a29e60888cbad6f9c0dce9220d1e3d4b1` (airport), repaired and re-checked at `4094298808c13f583995ce92446787480eb0daa2`
- Scope: diff from `3422bac9d24c9c838db6d738afaee1a4d7d62205` through `4094298808c13f583995ce92446787480eb0daa2` (baseline BHS/police-hold/test repairs, USGS 3DEP terrain relief, seated coat-hem clearance, smooth gate sit/rise transitions, custodial staff shifts and rounds, divided-junction wide right turns, 2018 SFO survey concessions and hourly cart restocking, and zero-sliver interior walls)

## Reviewers and coverage

- Tree mutation audit on external CLI attempt: PASS (`git status` and `git diff HEAD` unchanged).
- **claude** (ABSTAIN): effort=max · cost=\$0.0000 · notes: `result is_error=true (success); expected 1 model in modelUsage, got 0 (none)`.
- **codex** (ABSTAIN): model `gpt-6.3-astra` · effort=max · notes: Codex quota limit reached and `-o` report empty.
- **Independent read-only local reviewer** (APPROVE after bounded re-check): read all 39 changed files in `3422bac..16e1442` plus full surrounding context outside diff hunks across `src/sim/`, `src/render/`, `src/ui/`, `tools/`, and `test/`, empirically reproduced two pause-invariance defects in `SeatTransitions`, and verified the repair commit `4094298808c13f583995ce92446787480eb0daa2` across all 17,640 substeps (`worstPause = 0`).

## Reports

### claude (ABSTAIN)

Abstained: `result is_error=true (success); expected 1 model in modelUsage, got 0 (none)`.

### codex (ABSTAIN)

Abstained: Codex quota limit reached and `-o` report was empty.

### Independent read-only local reviewer

Initial review of `16e1442a29e60888cbad6f9c0dce9220d1e3d4b1` verified all repo boundaries (no three.js, DOM, `Math.random()`, or `Date` in `src/sim/` or `src/shared/`; read-only render/UI; explicit `.ts` imports; erasable TS syntax; file sizes under 1 MiB) and verified BHS wakeup re-spacing, police-hold cover release, USGS 3DEP terrain and camera tilt clearance, seated coat-hem clearance, custodial shifts and occupied-stall handover custody, wide right turns and crossing conflict lists, concessions whole-cent rent/stock conservation and international duty-free gating, and sub-2 cm wall-sliver filtering.

It raised one blocking defect class (`F1`): pause invariance (`dt === 0`) broke on two `SeatTransitions` phase transitions (`src/render/dynamic/seat-transition.ts:360-385` on `REJOIN -> FREE`, reproducing 74.8 mm person and 33.2 mm bag jumps at near LOD and 12.9 mm at far LOD; and `src/render/dynamic/seat-transition.ts:463-488` on `RISING -> REJOIN`, reproducing a 562.9 mm far-LOD bag teleport on pause), missed because `test/gate-rise.test.ts:109` only checked pause invariance at two hardcoded substeps. It also noted five minor items: unused `SeatPose.ownPath` (`M1`), `freeHanded` checking `!sitting` instead of `!memberSeated` during early rise (`M2`), eager deletion of `shopPlans`/`receipts` in `finishBoarding` (`M3`), inline demand constants and superseded dollar ranges in `concession-config.ts` (`M4`), and a defensive serial check in `Terminals.roam` (`M5`).

Bounded re-check at `4094298808c13f583995ce92446787480eb0daa2` returned `APPROVE`: both phase transitions return post-transition flags matching the `dt === 0` branch identically, `test/gate-rise.test.ts` checks every substep across all 14 setups (17,640 pause checks, `worstPause = 0`), and `M1`, `M2`, `M3`, and `M5` are resolved with no regressions.

## Findings and disposition

- `F1` (blocking, `src/render/dynamic/seat-transition.ts`, `test/gate-rise.test.ts`): Fixed in `4094298808c13f583995ce92446787480eb0daa2`. Clear and return `out.active = false` on the `REJOIN -> FREE` completion frame, set `out.rejoining = ph === REJOIN` and `out.canSeparate = ph === TO_ENTRY || ph === REJOIN` on `RISING -> REJOIN`, restrict `seatMoves.separate` to `canSeparate` members, gate `rejoinClear` off sub-0.25 m/s entry crawls, and assert `pauseDelta === 0` on every substep in `test/gate-rise.test.ts`.
- `M1`, `M2`, `M3`, `M5` (minor): Fixed in `4094298808c13f583995ce92446787480eb0daa2` (removed unused `SeatPose.ownPath`, switched `freeHanded` to `!memberSeated`, eagerly cleared `shopPlans` and `receipts` in `finishBoarding`, and added `duty.serial !== this.people.serial[person]` guard in `roam`).
- `M4` (minor): Noted without widening scope; demand curve constants remain documented in `docs/design/concessions.md`.

## Verification

Verified on the integrated tree through `f08aa4fd1ade3a854e2d365fedad5d53c64b459c` (which follows `4094298808c13f583995ce92446787480eb0daa2` with `5ff5acdbf261bffae842ba7b5ecb716a94c937ca` staffing only stocked concession outlets, `83aaeb2e1460310233eeaff30afe19b6be2e6e05` fixing `.fps` pill jitter and `.credit` pause-clip bounds, and `f08aa4fd1ade3a854e2d365fedad5d53c64b459c` aligning the 99-register and A11 lane-side bounds): `npm run typecheck` passed, `npm run build` passed in 688 ms, `npm run audit` found 0 vulnerabilities, `tools/visual/sweep.mjs` passed 90/90 full-resolution 2560×1440 GPU views on RTX 4090 (slowest paused 50.9 fps, slowest 60× morning peak 47.4 fps), `tools/visual/controls.mjs` passed 83/83 checks (`0` pixels and `0` of `724` objects changed while paused), and all 255 Vitest files / 1,982 tests passed (244/255 in full `npm test` including pinned 24 h `day.test.ts` and 30.1 s `soak.test.ts`, plus the 2 aligned files 4/4 and the 9 Windows concurrency-timed-out heavy files 64/64 cleanly under `--maxWorkers=2`).

## Round outcome

Approved at `4094298808c13f583995ce92446787480eb0daa2` after resolving `F1` (`0.000 mm` pause drift across all 17,640 substeps) and verified through `f08aa4fd1ade3a854e2d365fedad5d53c64b459c` with all repository gates passing.
