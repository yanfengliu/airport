# Review 5: implementation

## Target

Changes from `f65f276b7c7f9afb94f9177415742adddbf54d23` through `e1619b93fd580b2db71d3de63f1aa082f20759d5`.

## Reviewers and coverage

The independent reviewer repeated only the four findings of reviews 3 and 4 against their integrated fixes. Each reproduction loaded the pinned blobs of the target commit. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

# Independent recheck of F2–F5

**F3 still fails when a cutoff moves while another hall is filling a cart. F2, F4 and F5 passed this recheck.** I reviewed airport main at `e1619b93fd580b2db71d3de63f1aa082f20759d5`. The original baggage range was `f65f276b7c7f9afb94f9177415742adddbf54d23` through `aa10b27a3316b726e0a0cb3127acdd74c0a877e8`. The cabin range ran from that endpoint through `237d846fdac6ac19bbc6d904fc3fb054bc5b8815`.

## F3 — remaining defect

I replayed two halls serving the same flight with the real ramp, logistics, cart availability and handler clocks. At +0.5 s I shifted departure by 90 s, extending the cutoff from +5 to +95. Sixteen cases finished screening at +4 in one hall. A case in the other hall finished at +10. Its track went straight from late storage to a tug at +105, skipping all seven half-second lift samples. Its tow was recorded at +95, **before** the first cart left at +100.049. The ledger totals still balanced. Delaying at +6, after rejection, correctly left the case on the spur.

`src/sim/terminal/baggage-logistics.ts` line 794 treats the original cutoff as final even before the ramp rejects the case. Line 835 guards against backdating only for cases with rack slots. The late spur has no rack slot. At +105 the handler gets a reservation for +27.549. A second controlled case shifted departure at +1.5 after the physical release at +1 but before the ledger ran at +5. The existing reservation survived until assignment at +91 and also lost all seven lift samples. I have not observed that second timing in the generated timetable.

Reproduce with `node --import ./artifacts/review-f2f5/pin.mjs ./artifacts/review-f2f5/boundary.mjs` at the reviewed revision. Omit the import for the working tree. Regressions should distinguish actual rejection from a predicted cutoff, require all seven samples and enforce cart order across halls when ETD changes. The current `test/early-store.test.ts` isolates delays and contention separately. Both isolated cases passed. The 16-seed stress replay delivered all 1,911 tags on 150 carts with full lifts. Its delays precede the affected releases.

## Other findings

- **F2 passed.** The five-case replay kept the fifth case 1.20 m from the first. In seed 7 from 08:00 to 08:20 the closest moving-to-stored pair was 0.700 m over 124,501 comparisons. The regression checks the full path at 20 Hz and delays slot reuse until the departing queue clears. Baggage repairs were `1a8bea4b14a8c66dcf384f31921d3104d22c78fd`, `67d06b9ba3a0a2d36907436318933eee75d7d6d9` and `1754660476dd458c19b601e895d93df3d1efe19f`.
- **F4 passed.** With no live terminal slot, all 229 drawn people and 10 cases at F16 arriving, and 10 people and two cases at F20 boarding, resolved to the correct member or owner. Camera picks returned seats 7B and 30A for the two sample cases. The handoff tests exercise companions, ownership and expiry when doors close. I checked the manifest lookup from `2dac539a971d38f87f526e12d1e480829cc8dcee` and member selection from `29730d1c74e61bbe990787b7a87ac9ee15c6cbcb` with later changes included.
- **F5 passed.** The change at `84e53b044d2e6819938f4413c22d81dcc591bbda` removes the retained simulation reference. After 10,000 offer queries and a jump from 08:30 to 09:30 the old simulation's weak reference cleared under forced collection. The tracked test covers same-tick replacement and bridge timing. Collection itself was checked separately.

I checked the pinned sources and tests and ran bounded Node 24 probes with roads disabled. Loaded source and test blobs matched the target revision. Supporting logs are in `artifacts/review-f2f5/`. No browser, shared test gates or unrelated review were included.

## Findings and disposition

F2, F4 and F5 passed. The original F3 reproductions passed, but the two new timing cases failed. `ff6376a` distinguishes an actual rejection from a prediction and preserves physically booked cases across a clock change. `4d7ccf4` also keeps the time of the previous tow as the lower bound on subsequent assignments.

## Verification

Three new tests failed on the reviewed revision. The six timing cases now include both sides of a physical release, both sides of ledger acceptance, and the two halls on a delayed flight. All seven handler samples now appear when the delay precedes rejection. The first tow was at +100.049 s and the second changed from +95 s to +126.883 s. The later delay correctly left the missed case on the spur. The combined replay measured 1,911 loaded tags on 150 carts, and 124,501 comparisons with 0.70 m minimum spacing in the airport. Use `boundary-current.mjs` for the renamed cart access callback after the review.

## Round outcome

The review requested the additional timing repairs. The new cases, previous reproductions and 33 focused checks pass on the repaired clock. Integrated gates remain.
