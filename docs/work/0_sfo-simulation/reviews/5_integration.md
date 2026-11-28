# Boarding repairs and full-route recheck

## Target

Base `fc958dd6848add26feb38da97ad5845c79df0b4a`. The reviewed source is Git tree `83e97543b965d7ff2bc789df2dda12ee66ae8305`. The binary Git diff is retained locally at `artifacts/reviews/sfo-passenger-bridges-repairs-1128.patch.gz`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

## Reports

### codex

Five of the eight findings pass on staged tree `83e97543b965`, based on `fc958dd`. Three still have reproducible failures.

1. **F119 · P1 — The walk from the scanner to the bridge is still obstructed.** At E3, a passenger using the first scanner hits `interior-up-walls` 1.84 m into the 3 m exit walk. Rays hit at shin, torso and head height. At G3, a passenger stepping from the scanner exit toward the selected indoor cell can cross the reader at map coordinates `(-1417.36, -173.33)`. The tested cell-to-door centerlines cleared both views at B23, E3 and G3. The regression starts at that cell and omits the scanner exit. It also misses a four-person E3 party whose front-row traveler passes through the 1.1 m reader. [Scanner exit placement](src/sim/terminal/terminals.ts:724) · [Doorway regression](test/gate-openings.test.ts:60)

2. **F121 · P2 — The fallback deck has gaps at the swivels.** Fully dock an A320 at E3 and cast downward along the tunnel-to-cab joint, 0.80 m either side of center. Both sides have a 0.33 m stretch without a deck. At the 0.31 m offset used by a front-row traveler, the gap is 2–3 cm. D3 also has a gap at the rotunda. The original D3 and E3 centerline obstructions cleared with roofs on and off. The deck regression samples only the centerline. [Fallback landing](src/render/dynamic/bridge-layer.ts:99) · [Deck raycasts](test/bridge-cutaway.test.ts:157)

3. **F125 · P3 — The rear child still disappears before reaching the sill on screen.** Start seed 7 at 08:00 with passengers enabled. On C5 visit `100527`, party `980` boards naturally. At 08:01:31, the child’s last rendered position is **0.52 m outside** the sill at interpolation fraction `0.999`. The next half-second step credits all three passengers and removes the party, so the first frame of that step already has no child. The regression uses four bags and checks completed steps, which misses this bagless handoff. [Party removal](src/sim/terminal/terminals.ts:1540) · [Rear-row regression](test/bridge-cutaway.test.ts:97)

**Passing findings.** F120 unloaded all 156 late B20 arrivals, started cleaning and released the aircraft empty. F122 accepted the E4 scan completed 0.25 s before cutoff and credited boarding at the sill. F123 kept the actual 16.69-second-old C5 arrival landside. F124 placed the moving cab correctly on its first frame, after a seek and on early reversal. F126 produced a clear physical doorway and level cabin floor on both boarding sides with model and fallback aircraft. [Boarding regressions](test/boarding-admission.test.ts:13) · [Docking and cabin regressions](test/aircraft-sill.test.ts:82)

Verification used focused Node simulations, rendered instance positions and Three.js mesh raycasts. The working tree still matches the index.

## Findings and disposition

F120, F122, F123, F124 and F126 passed. F119: rays before the first passage point found obstructions near the E3 and G3 readers. F121: off-centre rays found a 0.33 m break where a fallback swivel floor met the tunnel. F125: the last members of a family ceased rendering up to half a step before the aircraft sill. All three were accepted for a focused repair and regression.

## Verification

The reviewer checked actual Three.js mesh intersections and party positions, including warm initialization and a naturally boarding family. Both the landing and first-frame measurements used the same locked dependency versions as the application.

## Round outcome

Five findings closed. Three were returned for specific repairs at the edges of the earlier checks.
