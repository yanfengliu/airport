# Review 0: integration

## Target

Physical queue, counter, occupancy and courtesy changes in the airport integration worktree at `836b776e0213ab2d5b2210d0f0d37d8f221da8ea`, with staged changes, compared with `9b84b41`. The complete reviewed source diff and raw reviewer output are preserved locally. The diff at `artifacts/visual/arrival-people/general-pedestrian-repairs/counter-room/line/reviewed-source.patch` has SHA-256 `e8b94744d23d297275f3f2b93d56e665aa07caede50b398ec7fb40746f1d2607`.

## Reviewers and coverage

Claude and Codex received the integration diff and the physical membership, collision, service and rendering criteria. The review runner recorded an unchanged worktree before and after. Both lanes reached their 600-second timeout.

## Reports

### Claude

Abstained. The runner received no completed result after the inspections.

### Codex

Abstained. The output report was empty at timeout.

## Findings and disposition

Neither reviewer delivered a finding or a sign-off. The owner retained both abstentions. The room, scanners and real-load observations are recorded separately in the plan.

## Verification

The integrated room gate passed 26 tests. The independent five-case observer measured services, membership and clearance on each trajectory. The mapped scanner route test also passed. The morning experiment exposed unresolved checkpoint queuing under load.

## Round outcome

The runtime candidate remains unmerged. A later review can target the smaller checkpoint correction and its reproducer.
