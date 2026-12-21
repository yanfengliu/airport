# AGENTS.md — airport

## What this is

A browser simulation of San Francisco International Airport: real geometry from OpenStreetMap, and one deterministic simulation of aircraft, air traffic and ground control, road traffic, AirTrain and BART, passengers, baggage, security, shops and staff, drawn in 3D. The plan, its scope and its acceptance criteria are in [the work unit](docs/work/0_sfo-simulation/plan.md).

Non-goals: live flight data or real timetables, airline logos or liveries, satellite imagery, save files, a mobile layout, deployment.

Stack: Vite + TypeScript (strict, erasable syntax only) + three.js; Vitest for the simulation; Playwright driving headless Chromium for anything visual. Desktop browser, one canvas, and the first screen is the running airport.

<!-- FLEET-CANON:BEGIN sha=8b44e3e9b42d generated from ../fleet/FLEET.md by `npm run sync-canon` — do not edit inside this block; this repo's own rules go in docs/policies/local-rules.md -->
## Fleet constitution

Local rules cannot weaken `../fleet/FLEET.md`. [R13]

- Main agent owns delivery. Use subagents for independent work when they save main-thread tokens or improve speed or quality. Summarize bulky results. Keep small or tightly coupled tasks local. [R2, R3]
- `main` in primary checkout only. No side branches or linked worktrees. Check status first. Commit only your paths. Never revert or overwrite others' work. [R7]
- Push small coherent commits directly to `main`. Ask before force-pushing, history rewrites, deploying/publishing, major architecture/dependency/format/security changes, external actions or rule edits (propose in `../fleet/canon-candidates.md`). [R8, R14]
- Pass fast checks on intermediate commits. Pass full gates and inspect outgoing commits before push. Follow CI to completion. [R14, R15]
- Batch independent reads. Script routine work or lower effort. Back off after empty polls. At milestones trim stale context, keep evidence. [R5, R6]
- For substantial or high-risk changes, use independent review when available. Review the exact revision against the task's criteria; `../fleet/docs/skills/multi-cli-review.md` provides the review mechanics. [R10]
- Desktop only unless specified. Verify visuals headlessly at full resolution. Stop after 5 failed attempts per root cause. [R11, R16]
- Test or lint invariants and owner defects. Log owner defects in `docs/learning/defect-register.md`. Gitignore raw output. No binaries >512 KiB, files >1 MiB or `docs/devlog/`. Keep multi-session plans/reviews in `docs/work/`. [R9, R17, R23, R24]
- Node 24 baseline; plain words, one line per paragraph. Reviewers never hardcode CLI versions or model IDs; use the latest flagship model at highest thinking effort with fallback per `../fleet/docs/skills/multi-cli-review.md`. [R25, R28, R29]
<!-- FLEET-CANON:END -->

## Gates

`npm run typecheck` · `npm test` · `npm run build` · `npm run audit` before pushing or delivering (on intermediate code commits, run `npm run typecheck` and affected tests, noting skipped soak and audit gates in the commit message); `npm test` includes the day-long soak tests and the tracked-file size limits; the airside day's one-minute limit counts the processor's time, not the clock's, and it runs alone after the other tests, since with the machine full this machine's slower cores take it. After a change to anything drawn or clicked, `npm run visual` writes full-resolution captures under `artifacts/visual/` (look at them) and then drives every control through real input (`tools/visual/controls.mjs`). After a change to `docs/work/`, `node ../fleet/scripts/work-docs.mjs check --repo .`.

## Invariants & boundaries

- `src/sim/` and `src/shared/` import neither three.js nor anything from the DOM, and take every random number from the simulation's seeded source and every time from its clock. That is what lets the same code run under Vitest for a simulated day and give the same answer twice.
- `src/render/` and `src/ui/` read simulation state and never write it; anything the viewer changes goes through a command on the simulation.
- One place makes the layout: `layoutFrom` (`src/shared/layout-from.ts`) lays the airside roads on the apron (`onTheApron`, [cuttings](docs/design/cuttings.md)), marks the terminals' curbs (`withCurbs`, [storeys](docs/design/storeys.md)) and puts the lanes of the one-way roads where they lie (`fitRoads`, [road lanes](docs/design/road-lanes.md)) as it loads, and the app, every test and every tool takes the layout from there; `mappedLayout` is the map as generated, for what is about the map itself. `test/repo.test.ts` holds that nothing builds a layout for itself.
- `public/data/*.json` is generated: change `tools/osm/` and run `npm run data:build`, never edit the files. `npm run data:fetch` refreshes the raw extract into ignored `artifacts/osm-raw/`; the raw extract is never committed. The data is OpenStreetMap's under the ODbL, and the attribution in the app, the README and `public/data/provenance.json` stays.
- `public/models/` is generated too: change the lists in `tools/models/polyfork.ts` (Polyfork's free mesh files, CC BY 4.0) or `tools/models/original/` (our own, only for what Polyfork has no model of), run the first, never edit the files. `public/models/CREDITS.md` credits each Polyfork model and says what was changed, and the app's on-screen credit names Polyfork. Only the GLB mesh files are used: Polyfork's `.mjs` source modules are under its own licence and banned from the repository (`test/repo.test.ts`). Simulation layout dimensions must match the models' sizes.
- Relative imports carry the `.ts` extension, and the code uses no enums, namespaces or parameter properties, so Node runs the tools and the simulation directly.
- Tunable numbers of the simulation live in `src/sim/config.ts`, not in the systems that use them.

## Conventions

- `docs/work/0_sfo-simulation/plan.md` is the status record.
- Task output (raw OSM, captures, logs, the progress gallery at `artifacts/gallery/index.html`) stays under ignored `artifacts/`. Of its images only the newest 100 are kept (the owner's limit): each visual run deletes the older ones as it finishes, its own run kept whole and the gallery left alone (`tools/visual/prune.ts`).
