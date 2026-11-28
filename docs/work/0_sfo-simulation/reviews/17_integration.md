# Recovery from a fully occupied waiting strip

## Target

Source tree `b20b5684c4eb13b6e8234e54877c8bc1e2bab098`, compared with `3804fbac157d9abf2ceca7815ba29630b62333b0`. The review covers the exit lookup, front marker and the overnight collection assertions.

## Reviewers and coverage

Two independent investigators traced the queue and inspected the physical reservations. The geometry investigator compared the staged source with the fixture source and repeated the individual-case handover after the repair.

## Reports

At 13:48, four families on Terminal 2 Claim 1 remained at the position where they had collected one case. Each still had a case awaiting feed. Their retired reservations prevented the owners of circulating cases from using 14 of the 40 pickup positions. One front reservation was held by an approaching passenger 462 m away.

## Findings and disposition

Shared claim places had no boarding-area identifier. Looking up an exit with that identifier left a passenger at their former pickup position when every waiting spot was taken. Arrivals now keep the entrance selected when they enter the hall. The original front remains protected until the owner walks clear.

## Verification

The before-and-after fixture used all 40 surveyed front options and 55 waiting points. On the earlier source, case 700044 kept circulating through simulation second 9200. On the repaired source, the original family had walked 5.19 m when its former reservation cleared. The next owner, party 134, collected case 700044 at simulation second 1657, within 0.00002 m of the assigned position. The entrance in this isolated fixture was a test point. The production full-strip regression obtains its entrance from an actual arrival script.

## Round outcome

The independent recheck matched the staged implementation and found no further defect in the reproduced handover. The fixed-seed overnight test now checks both that every arriving passenger exited and that every arriving case was collected or recorded lost.
