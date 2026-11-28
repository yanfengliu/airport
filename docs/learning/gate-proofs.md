# Gate proofs

For each gate added for a defect in [defect-register.md](defect-register.md) or a lesson in [lessons.md](lessons.md): the mutation that reintroduced the defect, and how the gate failed on it. Each mutation was made on the finished code, the test run, and the code restored.

## Disconnected departure-level jet bridges (2026-11-28)

With the curtain-wall openings in place and the original unbroken indoor walls still present, the mesh regression recorded 84 obstructed samples across 28 gates, including B17 and D1’s neighbouring gates. Cutting those duplicate wall spans at the same doorways cleared all 84 samples. A second ray along the walking direction found shin-height barriers in 646 stand and aircraft pairings when the cutaway retained overlapping skirts at joints. Opening those joints cleared the walk while preserving the deck.

Rays along the actual walk from the indoor grid found wall-frame hits at B23 and E3 even after perpendicular doorway rays passed. All 104 indoor approaches now clear the measured partitions and frames. An exterior ray at D3 also hit a link wall 1.99 m from the doorway. Sill-level probes found the closed A320 fuselage 9 cm before the end of the plate. These cases exercise the enclosed bridge and the aircraft as well as the cutaway. A cross-section through the fallback swivel found 31 unsupported strips across B20, D3 and E3. Covering the corners of the mating walking deck closed them, including a 0.33 m hole at E3.

## Bare terminals and lines too neat to be natural (2026-11-26)

`test/interiors.test.ts`, run with one mutation at a time:

- **The old neat line:** in `People.standAt` no side offset, in `People.room` one spacing for everyone, and in `People.stepQueues` everyone moving up the moment the line does. "keeps no line to one spacing, one centreline or one way of facing" failed: off the centreline by 0.041 m on average, under the 0.05 m a natural line keeps.
- **Everyone to the line at once:** in `Terminals.manageBoarding` no wait for a boarding group. "sits people waiting at their gates in real seats, one party to a seat, and boards them by groups" failed: a line of 81 parties, over the 55 allowed.
- **Nobody seated:** in `Terminals.atGate` no seats taken. The same test failed: 2.5% of those waiting airside were sitting, under the half required.
