# AGENTS.md — airport

## What this is

A browser simulation of San Francisco International Airport: real geometry from OpenStreetMap, and one deterministic simulation of aircraft, air traffic and ground control, road traffic, AirTrain and BART, passengers, baggage, security, shops and staff, drawn in 3D. The plan, its scope and its acceptance criteria are in [the work unit](docs/work/0_sfo-simulation/plan.md).

Non-goals: live flight data or real timetables, airline logos or liveries, satellite imagery, save files, a mobile layout, deployment.

Stack: Vite + TypeScript (strict, erasable syntax only) + three.js; Vitest for the simulation; Playwright driving headless Chromium for anything visual. Desktop browser, one canvas, and the first screen is the running airport.

<!-- FLEET-CANON:BEGIN sha=870b9c6be9bd generated from ../fleet/FLEET.md by `npm run sync-canon` — do not edit inside this block; this repo's own rules go in docs/policies/local-rules.md -->
## Fleet constitution

Shared rules for every repo under `github/`, kept in `../fleet/FLEET.md`; `../fleet/` is fleet's checkout beside this repo's primary checkout. Where a rule gives its reason, use the reason to judge cases the rule does not name; each `[Rn]`'s history is in `../fleet/docs/canon-rationale.md`. This repo's `docs/policies/local-rules.md` may add rules but cannot change these permissions or limits. [R13]

The main agent owns delivery and may implement directly. Use subagents when bounded, independent work or independent judgment materially improves speed or quality; keep small or tightly coupled work with one agent (owner directive, 2026-11-07). Also isolate noisy scans, bulk visual checks, or mechanical work in disposable subagents (smaller or lower-effort for mechanical work) to keep root context lean. [R2, R3]

The designated coordinator reads `../fleet/docs/skills/coordinator.md` before planning and after each compaction, and any agent reads that file's "Delegate" section before delegating. Before these kinds of work, read the matching section of `../fleet/docs/work-rules.md`: standing loops and unattended runs; editing skills, agent instructions or rules; handing off or stopping mid-task.

### Permissions

- Commit and push directly to `main` without asking. Force-pushing and rewriting history (they destroy history), and deploying and publishing (they reach other people), need the owner's OK. [R14]
- Ask before a major architecture or product change, a new major dependency, a change to a persistent format or a security boundary, or any other consequential action outside this machine, such as posting or sending something. [R8]
- Change fleet rules (FLEET.md, fleet skills and runbooks, agent memory) or add a rule to a repo's `docs/policies/local-rules.md` only when the owner asks, because the owner sets policy. You may add a proposal with its evidence to `../fleet/canon-candidates.md`, but not edit its entries. [R8]

### Sharing the machine

- Do all work in every repo directly on `main` in the primary checkout, including delegated work (owner directive, 2026-12-11). Do not create or use side branches or linked worktrees. Claude, Codex and Antigravity sessions share this checkout. Check the branch, index and working tree before starting or resuming. Coordinate overlapping edits and commit only your changes. Never revert, overwrite or delete changes you did not make. [R7]
- Done means verified, committed on `main` and pushed. Check the result yourself and inspect outgoing commits before pushing so you do not publish another session's unfinished work. Report where any unpublished work remains. [R14]

### Doing the work

- Commit early and often in small, coherent, single-purpose units (owner directives, 2026-11-25 and 2026-12-14), after each step that works and at every stopping point, never batching multiple steps or features into one commit, so every commit is easy to review and bisect and work is not lost if a session ends without warning. Every code commit on `main` must keep the tree working and pass fast relevant checks (say in the message which heavy gates were skipped); the repo's full gates must pass on the tree you push or deliver. Docs-only changes need content checks and any gate the repo names for docs, not runtime tests or CI waits. [R14]
- Prefer deterministic verification over code review (owner directive, 2026-11-27): encode invariants in automated tests, types, round-trips and real-runtime gates so bad code cannot pass, rather than relying on reviewers to catch it by eye. Key checks on what is required so an empty or hand-maintained list cannot pass silently, and derive full commit SHAs with `git rev-parse`, never from memory. Check the thing that should have changed (the file, the page, the number), not just the exit code or a tool's report: both can pass over a defect. Retest a blocker you inherit before repeating it. Never weaken a test or hide a failure to get green. [R9]
- Support desktop only unless the owner or product requirements specify another platform. Inspect visual and interactive work at full resolution through real controls, from fixed and random views, because passing tests say nothing about pixels; inspect bulk captures in a disposable subagent or before compacting so raw images stay out of main context. Run headless unless a visible window is needed. [R16]
- Slowness or contention timeouts on the critical path (CPU rendering on a GPU host, oversubscribed test workers) are defects to fix once, not work around. [R22]
- After pushing code, follow CI to the end; read a failed job's steps before blaming the code, since a billing limit fails jobs before any step runs. [R15]
- If a fix fails twice for one reason, rethink it. After five real repair attempts at one distinct root-cause defect, whatever the approach and counting earlier sessions, stop and report, unless the owner set another limit (docs-only record corrections do not count against the cap); for a problem that keeps winning, run the search in `../fleet/docs/skills/hard-problem.md`. Stop when the task's criteria are met; do not invent follow-up work. [R11]
- For substantial or high-risk changes, use independent review when available. Keep reviews bounded (owner directive, 2026-12-06): check whether the change solves its intended problem without side effects, catch architecture, risk and gate gaps, and ship when it does; never expand into unbounded review rounds. High-risk includes persistence and migrations, security and auth, concurrency, money, supply chain, and code changes in another repo. Review the exact revision against the task's criteria, and report if unavailable. Fix material findings, add a deterministic test for any real missed defect class, and check those fixes once without widening scope; note minor ones instead of another round. `../fleet/docs/skills/multi-cli-review.md` provides the review mechanics. [R10]
- A defect the owner reports gets a test for its whole class and an entry in `docs/learning/defect-register.md`, because a fix without a check tends to come back. [R17]
- Sessions run long: take new requests in the same session, and never hand off to a new session to shed context. Split work expected to need more than about 200k tokens of context into milestones, each landed as small commits on `main`. Keep working context lean rather than riding to the compaction ceiling: isolate bounded milestones in fresh subagents or compact between unrelated milestones when supported, and query large files, logs, diffs, and minified data by search, slice, or script instead of dumping whole files unless full content is needed. [R6]

### Records, sized to the work

- Read `docs/learning/lessons.md` at session start; it lists this repo's known traps, and its header says how to add one. [R18]
- No devlog (`docs/devlog/`; delete retired devlogs rather than keeping stale ones on disk, since Git retains their history); write outcome-first commit messages on main so `git log --first-parent` is the history (owner directive, 2026-11-28). Put local why in tests and code comments; keep cross-cutting architectural choices and tried dead ends in a live-edited section of `docs/design/` (edited or deleted in place when superseded, never append-only). Work spanning sessions, multiple writers, or independent review keeps its plan and reviews in `docs/work/` (`../fleet/docs/work-docs.md`); other work needs none. [R24]
- Raw output (logs, captures, screenshots) stays in ignored folders. Never commit a binary over 512 KiB or any file over 1 MiB; LFS needs the owner's OK. [R23]

### Style and environment

- Plain words; one line per paragraph, no hard wrapping. A report says what changed, how it was checked (including any check skipped or failed) and what is not done. [R25]
- Node 24 is the baseline. Products pin the model IDs they call in their own repo, and nowhere else. Reviewers never hardcode CLI versions or model IDs; use the latest flagship model at highest thinking effort with fallback per `../fleet/docs/skills/multi-cli-review.md` (owner directive, 2026-11-27). Runtime model calls are allowed and paid for; make per-item calls one-shot, not agent sessions. [R28, R29]
<!-- FLEET-CANON:END -->

## Gates

`npm run typecheck` · `npm test` · `npm run build` · `npm run audit` before pushing or delivering (on intermediate code commits, run `npm run typecheck` and affected tests, noting skipped soak and audit gates in the commit message); `npm test` includes the day-long soak tests and the tracked-file size limits; the airside day's one-minute limit counts the processor's time, not the clock's, and it runs alone after the other tests, since with the machine full this machine's slower cores take it. After a change to anything drawn or clicked, `npm run visual` writes full-resolution captures under `artifacts/visual/` (look at them) and then drives every control through real input (`tools/visual/controls.mjs`). After a change to `docs/work/`, `node ../fleet/scripts/work-docs.mjs check --repo .`.

## Invariants & boundaries

- `src/sim/` and `src/shared/` import neither three.js nor anything from the DOM, and take every random number from the simulation's seeded source and every time from its clock. That is what lets the same code run under Vitest for a simulated day and give the same answer twice.
- `src/render/` and `src/ui/` read simulation state and never write it; anything the viewer changes goes through a command on the simulation.
- One place makes the layout: `layoutFrom` (`src/shared/layout-from.ts`) lays the airside roads on the apron (`onTheApron`, [cuttings](docs/design/cuttings.md)), marks the terminals' curbs (`withCurbs`, [storeys](docs/design/storeys.md)) and puts the lanes of the one-way roads where they lie (`fitRoads`, [road lanes](docs/design/road-lanes.md)) as it loads, and the app, every test and every tool takes the layout from there; `mappedLayout` is the map as generated, for what is about the map itself. `test/repo.test.ts` holds that nothing builds a layout for itself.
- `public/data/*.json` is generated: change `tools/osm/` and run `npm run data:build`, never edit the files. `npm run data:fetch` refreshes the raw extract into ignored `artifacts/osm-raw/`; the raw extract is never committed. The data is OpenStreetMap's under the ODbL, and the attribution in the app, the README and `public/data/provenance.json` stays.
- `public/models/` is generated too: change the lists in `tools/models/polyfork.ts` (Polyfork's free mesh files, CC BY 4.0) or `tools/models/original/` (our own, only for what Polyfork has no model of), run the first, never edit the files. `public/models/CREDITS.md` credits each Polyfork model and says what was changed, and the app's on-screen credit names Polyfork. Only the GLB mesh files are used: Polyfork's source modules (`.mjs`) are under its own licence and are not to be fetched into or committed to this repository. What the simulation lays out is the models' size: `test/interiors.test.ts` (furniture), `test/gse.test.ts` (ground equipment), `test/outline.test.ts` (aircraft), `test/bridges.test.ts` (jet bridges), `test/vehicles.test.ts` (road vehicles and trains), `test/parked-cars.test.ts` (parked cars) and `test/garage-decks.test.ts` (the stalls on the kit car park's deck) hold them together.
- Relative imports carry the `.ts` extension, and the code uses no enums, namespaces or parameter properties, so Node runs the tools and the simulation directly.
- Tunable numbers of the simulation live in `src/sim/config.ts`, not in the systems that use them.

## Conventions

- `docs/work/0_sfo-simulation/plan.md` is the status record; `git log --first-parent` is history; `docs/learning/lessons.md` is read at session start.
- Task output (raw OSM, captures, logs, the progress gallery at `artifacts/gallery/index.html`) stays under ignored `artifacts/`. Of its images only the newest 100 are kept (the owner's limit): each visual run deletes the older ones as it finishes, its own run kept whole and the gallery left alone (`tools/visual/prune.ts`).
