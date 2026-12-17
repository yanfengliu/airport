# Review 10: implementation

## Target

Changes from `f409d696b4402e786738836dae91cce9d63f38d7` through `0e3c87e3d2fc3d909d59e653a736190606240594`.

## Reviewers and coverage

An independent local reviewer compared exit geometry and passage clearance for the three changed airframes, with unchanged layouts and disposal in the rest of the fleet as controls. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

I found no material defect or missing release check in the cabin changes from `f409d696b4402e786738836dae91cce9d63f38d7` through `0e3c87e3d2fc3d909d59e653a736190606240594`. I reviewed the seven cabin source files and two tests in that range. Stand planning, gate notices and other simulation changes were outside this review.

#### Implementation

The exit positions reuse the seat-zone boundaries. Locker ends, window runs, clear floor strips and equipment use those stations. The room still owns the shared service mesh and disposes of its geometry. The renderer reads the deck and locker plan without changing the simulation. The cabin tests exercise the actual openings, overhead clearance, sill height, walls behind the new equipment, protruding cart fasteners and both styles of folded seat. The existing forward-cart checks kept their distances and followed the renamed mesh. The scoped Git diff check passed.

Against the two exact revisions I built all 24 deck and bridge-side combinations. The seat layouts, seat meshes, bin reservations, 5,002 passenger routes and original entry galley geometry matched. All 18 builds outside the three changed types had identical geometry. No room gained a mesh. The 787 gained 23,268 triangles, the A350 21,996 and the 777 30,172. All room geometries emitted their disposal events. From both bridge sides, 764 rays through passenger windows and 24 through the new observation panes cleared both wall skins.

#### Clearance

At the reviewed revision, all 45,136 fitting triangles lay inside the conservative measurement volumes. None touched the neighbouring seats, shelf ends, liner, service panels or bin doors sampled every five degrees through opening. The smallest gaps were 466.6 mm to an aisle centre, 19 mm to a cross-aisle edge and 70.5 mm to a locker end.

I replayed boarding and deplaning on both sides of each type at 20 Hz with the isolated cabin fixture. The motion revision was `de6e40e5f1e539889426326b26eb668e1cde3757` with the final equipment volumes. Only static fittings and their tests changed between that revision and the reviewed one. All 336 adjacent seat transfers were sampled. No overlaps appeared in 10,692,940 comparisons covering 7,460,228 traveller poses and 491,590 roller poses. The skinned geometry included the blend from walking into the row and the cases included handle retraction.

For a separate stress test on the reviewed revision, I placed each of 22 adult characters at both height limits in 22 seats near the rear exits, empty-handed and with all three roller styles, in both directions. The 7,744 isolated passages produced 2,449,832 person and bag poses. I used the box separations to exclude poses that could not improve the nearest measured gap, then measured triangle distances on the remaining 86,183 poses. The closest body was a tall traveller from 777 seat 29C, 166.39 mm from the lavatory. The closest case was a soft roller from A350 seat 27C, 184.32 mm from the folded seat partition. Both were retrievals. A second calculation with the project's posed-vertex helper and the case geometry reproduced both distances to within one micrometre.

These measurements cover sampled movement against closed fittings. They do not establish clearance for open lavatories, deployed crew seats, passenger-to-passenger contacts or times between samples. I used bounded local Node checks, with no browser, full project gates or tracked edits. The integrating agent owns those gates.

## Findings and disposition

No material findings. The lavatories and crew seats remain closed and stowed when these trips take place.

## Verification

Focused room and exit checks passed. Inspected the board and exit paths from inside the crossing and both aisles, plus the galley, signs, window reveals, partitions and hardware up close. The independent clearance probes include runs from both sides of the aircraft.

## Round outcome

Pass for the closed service areas in scope. The integrated browser and day checks are separate.
