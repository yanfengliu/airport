# Depth: what keeps surfaces from fighting, and what checks it

How it stands now. Edit this in place when the code changes; what was considered and not taken is at the end.

## Depth fine enough where it is needed

The scene is drawn into the canvas's own depth buffer, 24 bits of fixed point. What makes that enough is the near plane, which follows the camera's distance from the point it looks at (`apply` in `src/render/camera.ts`): 2% of it, kept between 0.6 m and 60 m, and never more than 4% of it or a preset's `nearLimit`. A step of depth at a distance z is about z² / near × 2⁻²⁴, so 4.5 mm at 1,500 m with the near plane at 30 m, 7 cm at the overview's 8,200 m with it at 60 m, and 20 cm at the overview's far edge 14 km off.

What lies flat on the ground in one plane (the ground's covers, the airfield's shoulders and paint) is drawn as decals (`decalMaterial` in `src/render/static/common.ts`): after everything solid, in a fixed order, without writing depth, and pulled a little towards the camera by a polygon offset. So layers that share the ground plane cannot fight one another, and they do not show through what stands on them. Other flat things laid on flat things are held apart where they are made, by a height or by an offset of their own: the roads painted on their cuttings' floors (`src/render/static/cuttings.ts`), the sill plates, and the rooms where two overlap in plan (`src/render/static/interiors.ts`). Each says why beside it.

## The check: how far the picture jumps

`tools/visual/jumps.mjs` holds the plan's "no z-fighting sheets" without an eye on every capture. After each capture the sweep draws the view again with the eye turned 0.005° about its own place, a turn put into the projection, so that the camera, the shadows and what stands in front of what stay as they were. Everything on the screen moves sideways by about a fifth of a pixel, but wherever two surfaces lie in one place and the rounding of depth decides which shows, the winner is drawn again at every pixel. A 32 × 32 block with more than 256 pixels that change by more than 48 of 255 is an error, and its picture is saved beside the capture with the jumping pixels in red. Pixels that change between two pictures drawn with nothing changed are left out, and counted in the manifest as `moved`. Clean views reach at most 175 in the sweep's 90 captures, and 124 in the 13 presets at dawn, noon, dusk and night; the sheet below gave at least 278 in every preset at those times, and over 600 in all but the Arrivals view.

Two other ways of moving the eye were tried and dropped. Turning the camera about the point it looks at moved what was near the camera by pixels and lit up every edge of a jet bridge's cab close in front. Narrowing the lens moved the middle of the picture too little to show a sheet that fights there. A smaller turn lowers the clean views' worst (40 at 0.002°), but leaves the sheet under the limit in some views (254 at 0.002°, 255 at 0.001°).

So that the check cannot go blind unnoticed, the sweep first shows it a sheet that fights: two level planes in one place, one grey and one magenta, cut into triangles two ways (`src/render/fighting-sheet.ts`, laid down through `window.__sfo.fightingSheet`). A run in which the check misses it, or reads a blank canvas, fails.

The method is the pop meter of mote.gs (github.com/3merillon/mote, MIT): one camera drawn twice and the jumps counted in patches. There the two pictures differ only in detail; here only in the projection.

## Considered and not taken

- **Reversed depth.** mote.gs keeps nearness (1 / depth) rather than depth, and three.js offers the same (`reversedDepthBuffer`, with the `EXT_clip_control` extension). With the canvas's fixed-point buffer it gains little: it takes away the rounding of the [-1, 1] mapping, not the step of the buffer. The real gain, a step that grows only as fast as the distance (z × 2⁻²⁴), needs a floating-point depth buffer, which a WebGL canvas does not have. The scene would have to be drawn off-screen into a multisampled target with 32-bit float depth and stencil (the cuttings use the stencil) and copied out through a pass that tone-maps: a full-screen pass every frame and a change to every capture. Not worth it while the jump check finds no sheet that fights. It is the fix if one appears far off, where offsets cannot hold it.
- **Logarithmic depth** (`logarithmicDepthBuffer`). It writes depth from the fragment shader, which turns off the early depth test and drops the polygon offset of every place above that relies on one.
- **Splats made from a density field**, as mote.gs draws its world. That needs WebGPU with 64-bit atomics (Chrome or Edge 157 and later on a strong desktop GPU, with no fallback), and the airport is mapped geometry and models, not a field.
