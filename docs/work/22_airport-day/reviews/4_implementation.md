# Review 4: implementation

## Target

Changes from `aa10b27a3316b726e0a0cb3127acdd74c0a877e8` through `237d846fdac6ac19bbc6d904fc3fb054bc5b8815`.

## Reviewers and coverage

The cabin reviewer checked the journey between gate, bridge and assigned place, identity while picking and state retention after changing the clock. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer (summary)

A click on a passenger or cabin bag could lose its owner between the terminal and the seat. A cached pick offer could still refer to the previous simulation after jumping in time.

## Findings and disposition

F4. Tie the inspection target to the individual party member and their case as they cross the door. Preserve the link while stowing and retrieving the case.

F5. Discard offers from the previous simulation on a time jump.

## Verification

At seed 7 the F16 case at 08:30 followed party 2982 to 7B through 1,054 inspections. At F20 at 08:31:10 the case followed party 119 to 30A through 33 inspections. Both had zero missing links. The forced-collection replay released its weak reference to the old simulation. Probes are under `artifacts/cabin-review/`.

## Round outcome

Changes requested. Both reproductions passed after the inspection and lifetime changes. Review 5 checks the repairs.
