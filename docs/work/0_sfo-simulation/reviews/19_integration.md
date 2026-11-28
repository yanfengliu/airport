# Terminal 3 public baggage claim

## Target

The independent reviewer compared tree `10b2cff754fabde236f010d492092bf356873f0c` with `485575301e60035e93df08d095b1df55941ee091`. The corrected source is `953696f29011981e62e5741057121766a6488be9`.

## Reviewers and coverage

A fresh reviewer checked the public hall and numbered belts against the SFO maps and construction notice, traced ordinary and customs passenger routing, and inspected how tagged cases are assigned through loose and containerized handling. Nine focused tests passed during this review.

## Reports

The plan uses T1 for B/C, T2 for D, and the seven available T3 belts for E/F. Domestic and customs destinations at A and G remain separate. Each Terminal 3 directory entry corresponds to a two-sided sign on the same physical carousel. The public drawing supplies estimated furniture dimensions. Claims 5 and 6 were adjusted 4.6 m and 4.2 m towards the curb to clear a mapped wall.

## Findings and disposition

The first assignment implementation compared the number of cases on each belt. In the seven real T3 geometries a new flight selected belt 4, which had 22 cases circulating and one waiting, while belt 5 had 23 free slots. Assignment now compares registered case demand with each belt's physical number of slots.

## Verification

The reviewer repeated the same seven-belt workload on the corrected tree. The flight selected belt 5. After 40 further cases were assigned to that belt, the existing flight kept its assignment and a new flight received belt 7. The two assignment regressions passed.

A follow-up checked the rendered floor on tree `f53904716b3f43e21586ac0403e01e073e1f0db5`. The old mesh missed 473 of 540 downward rays sampled every half metre along the seven T3 belts. Adding the public-map hall polygon to the renderer's floor list covered all 540 points exactly once. A half-metre grid scan found no overlap with another mapped room. Generated glazing and curb door openings matched before and after the change. The broader floor and aisle regressions cover T2 and T3.

## Round outcome

The unequal-capacity defect is resolved. Full-day and browser measurements are recorded in the work plan.
