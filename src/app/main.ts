// Entry point: load the layout, build the world, run the frame loop, wire the controls.

import * as THREE from 'three';
import { bridgeCutaway } from '../render/bridge-cutaway.ts';
import { MapCamera } from '../render/camera.ts';
import { apronCamera, cabinCamera, cabinMarker, cabinOffers, cabinPreset, cabinUnderCamera, followedCabin, followLens, nextCabin, type CabinAction, type CabinAngle, type CabinView } from './cabins.ts';
import { cabinBar, cabinPointer } from '../ui/cabin-bar.ts';
import { finishBuild } from '../shared/build-steps.ts';
import { cabinOf } from '../shared/cabin.ts';
import { decodeCarryOnKey } from '../sim/terminal/inspect.ts';
import { AircraftLayer } from '../render/dynamic/aircraft-layer.ts';
import { BaggageLogisticsLayer } from '../render/dynamic/baggage-logistics-layer.ts';
import { BridgeLayer } from '../render/dynamic/bridge-layer.ts';
import { CityLifeLayer } from '../render/dynamic/city-life-layer.ts';
import { GseLayer } from '../render/dynamic/gse-layer.ts';
import { PeopleLayer } from '../render/dynamic/people-layer.ts';
import { SelectionPathLayer } from '../render/dynamic/selection-path-layer.ts';
import { RailPassengers } from '../render/dynamic/rail-passengers.ts';
import { StreetPedestrianLayer } from '../render/dynamic/street-pedestrians-layer.ts';
import { TrainLayer } from '../render/dynamic/train-layer.ts';
import { buildInteriors } from '../render/static/interiors.ts';
import { VehicleLayer } from '../render/dynamic/vehicle-layer.ts';
import { HeadlightBeams } from '../render/dynamic/headlight-beams.ts';
import { RoadSignals } from '../render/dynamic/road-signals.ts';
import { viaductColumns } from '../shared/piers.ts';
import { GarageCarLayer } from '../render/dynamic/garage-car-layer.ts';
import { garageRoofs } from '../render/static/garage-decks.ts';
import { ParkedCars } from '../render/static/parked-cars.ts';
import { parkedCars, prepareLots } from '../shared/parking.ts';
import { planCityLife } from '../shared/city-life.ts';
import { planStreetPedestrians } from '../shared/street-pedestrians.ts';
import { wingOver } from '../render/models/aircraft.ts';
import { CEILING } from '../render/models/cabin-bin.ts';
import { decode, type Models } from '../render/models/library.ts';
import { Stage, approachHaze, hazeFor } from '../render/stage.ts';
import { useTiles, type PaintedTile } from '../render/textures.ts';
import { prepareShadows } from '../render/warm-shadows.ts';
import { readLibrary, readScenery, readTiles, type Library, type Scenery } from '../render/scenery.ts';
import { buildOverview } from '../render/static/overview.ts';
import { buildBase, lampLevel, prepareStaticWorld, type StaticWorld } from '../render/world.ts';
import { preparePropDetail } from '../render/static/prop-detail.ts';
import { darkRunways } from '../render/runway-status.ts';
import { disposeSheet, fightingSheet } from '../render/fighting-sheet.ts';
import { prepareSignals } from '../render/road-signal-sites.ts';
import { formatClock } from '../shared/sun.ts';
import { CONFIG, OPENING } from '../sim/config.ts';
import { AIRLINE_BY_CODE } from '../sim/fleet.ts';
import { VehiclePoser, type Pose } from '../sim/roads/pose.ts';
import type { Vehicle } from '../sim/roads/traffic.ts';
import { DAY } from '../sim/schedule.ts';
import { Sim } from '../sim/sim.ts';
import { readOpening } from '../sim/opening.ts';
import { WEATHER_PRESETS, type Weather } from '../sim/weather.ts';
import { createBoard } from '../ui/board.ts';
import { INSIDE, SPEEDS, createHud, type Inside, type PanelId } from '../ui/hud.ts';
import { createInspector } from '../ui/inspector.ts';
import { createMinimap } from '../ui/minimap.ts';
import { passengerMaps } from '../ui/terminal-map-data.ts';
import { createTerminalMap } from '../ui/terminal-map.ts';
import { createBaggageRoom } from '../render/baggage-room.ts';
import { createOpsPanel } from '../ui/ops.ts';
import { el, setText } from '../ui/dom.ts';
import type { EntityPlannedPath } from '../sim/planned-path.ts';
import {
  describeEntity,
  entityFloorHint,
  entityLevel,
  entityPlannedPath,
  entityWorldPosition,
  pickAircraft,
  pickEntity,
  sameEntity,
  screenOfWorld,
  shortEntityLabel,
  type PickSources,
  type SelectedEntity,
} from './inspect.ts';
import { LevelFollower } from './follow-level.ts';
import { fetchModels, type Assets } from './preload.ts';
import { loadLayout, loadProvenance } from './layout-loader.ts';
import { opsSnapshot } from './ops-source.ts';
import { airTrainView, overviewView, PRESETS, presetById } from './presets.ts';

declare global {
  interface Window {
    /** Handles for automated checks; not an API for the page itself. */
    __sfo?: Record<string, unknown>;
    render_game_to_text?: () => string;
    advanceTime?: (ms: number) => void;
  }
}

const params = new URLSearchParams(window.location.search);

const loading = document.querySelector<HTMLElement>('#loading')!;
const loadingFill = document.querySelector<HTMLElement>('#loading-fill')!;
const loadingText = document.querySelector<HTMLElement>('#loading-text')!;

function progress(fraction: number, text: string): void {
  loadingFill.style.width = `${Math.round(fraction * 100)}%`;
  loadingText.textContent = text;
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function decodeModels(assets: Assets): Promise<{ models: Models; base?: Library['base']; fleet?: Library['fleet'] }> {
  const library = await assets.library;
  if (library) {
    try {
      return readLibrary(library);
    } catch (error) {
      console.warn('Loading individual models', error);
    }
  }
  try {
    const files = await fetchModels(assets.base + 'models/');
    return { models: new Map(files.map(({ info, data }) => [info.id, decode(info, data)])) };
  } catch (error) {
    console.warn('Could not decode models', error);
    return { models: new Map() };
  }
}

export async function start(assets: Assets, requestedTime: number, seed: number, opening: boolean, tiles: Promise<ArrayBuffer | Record<string, PaintedTile> | null>): Promise<void> {
  const tStart = performance.now();
  const loadTimings: Record<string, number> = {};
  const mark = (name: string, since: number): number => {
    const now = performance.now();
    loadTimings[name] = Math.round((now - since) * 10) / 10;
    return now;
  };
  let secondsOfDay = requestedTime;
  const dark = new Set<string>();
  /** What the viewer has set the airport up for: kept when the day is started again at another time. */
  const operator = {
    weather: WEATHER_PRESETS.some((p) => p.id === params.get('weather')) ? params.get('weather')! : OPENING.weather,
    runways: new Set<string>(),
    checkpoints: new Set<number>(),
  };
  const weatherOf = (id: string): Weather => (WEATHER_PRESETS.find((p) => p.id === id) ?? WEATHER_PRESETS[0]).weather;
  const provenanceLoading = opening ? loadProvenance().catch(() => null) : null;
  const detailReady = preparePropDetail();
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
  const stage = new Stage({ canvas, preserveDrawingBuffer: params.has('capture') });
  const gl = stage.renderer.getContext();
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  const panoramic = opening && (params.get('view') ?? 'overview') === 'overview' && !params.has('gate') && !params.has('inside');
  if (opening) {
    // Filter the sky for reflections while the worker fetches the airport.
    stage.update(secondsOfDay, new THREE.Vector3(), 2600, true, await assets.sky);
    stage.renderer.compile(stage.scene, stage.camera);
  }
  const camera = new MapCamera(stage.camera, canvas);
  const releaseShadows = opening ? prepareShadows(stage.renderer, stage.camera, stage.scene) : null;
  let t = mark('stage', tStart);

  const load = () => loadLayout((done, total) => progress((done / total) * 0.6, 'Loading the airport…'));
  if (opening) progress(0.4, 'Loading the airport…');
  const bank = decodeModels(assets);
  // Queue texture uploads while the CPU restores the morning and builds the
  // traffic layers. The live painters remain available if the file was lost.
  const paint = await tiles;
  let painted: Record<string, PaintedTile> | null = null;
  try {
    painted = paint instanceof ArrayBuffer ? readTiles(paint) : paint;
  } catch (error) {
    console.warn('Painting the airport surfaces locally', error);
  }
  if (painted) {
    useTiles(painted, stage.renderer);
    gl.flush();
  }
  t = mark('textures', t);
  const bytes = await assets.opening;
  let initial: Sim | undefined;
  if (bytes) {
    try {
      initial = readOpening(bytes);
    } catch (error) {
      console.warn('Rebuilding airport after a failed warm start', error);
    }
  }
  t = mark('opening', t);
  const { layout, provenance } = initial
    ? { layout: initial.layout, provenance: await provenanceLoading ?? await loadProvenance() }
    : await load();
  t = mark('layout', t);
  const { models, base: airport, fleet } = await bank;
  t = mark('decodeModels', t);
  const [west, south, east, north] = layout.land.bounds;
  // The camera looks at mapped ground, short of its edges, never past them at nothing.
  const EDGE = 500;
  camera.area = { west: west + EDGE, south: south + EDGE, east: east - EDGE, north: north - EDGE };

  // The simulation is started some minutes early and run up to the clock time, so the first
  // frame already has aircraft on approach, taxiing and at the gates.
  const { seconds: WARM_UP, roads: ROAD_WARM_UP } = CONFIG.warmUp;
  const startSim = (at: number): Sim => {
    // Half an hour before a time just after midnight is the evening before: run it on the next day
    // rather than at a negative time, which the roads and the trains cannot take.
    const from = at - WARM_UP < 0 ? at - WARM_UP + DAY : at - WARM_UP;
    const fresh = new Sim(layout, { seed, startTime: from, roads: true, people: true, weather: weatherOf(operator.weather) });
    for (const id of operator.runways) fresh.setRunwayClosed(id, true);
    for (const id of operator.checkpoints) fresh.setCheckpointClosed(id, true);
    fresh.warmUp(WARM_UP, ROAD_WARM_UP);
    return fresh;
  };
  progress(0.7, 'Starting the day…');
  if (!initial) await nextFrame();
  t = performance.now();
  let sim = initial ?? startSim(secondsOfDay);
  initial = undefined;
  t = mark('simAndWarmUp', t);
  progress(0.85, 'Building the scene…');
  const base = buildBase(layout, models, airport);
  if (opening) stage.renderer.compile(base.group, stage.camera, stage.scene);
  t = mark('staticWorld', t);
  const minimap = createMinimap(layout, camera.area, (x, y) => {
    select(null);
    presetId = null;
    // Bring a whole-airport view in, and rise clear of the roofs when jumping from close up.
    camera.setView({ x, y, h: 0, distance: Math.max(300, Math.min(1400, camera.distance)), tilt: Math.min(60, camera.view().tilt) });
  });
  if (panoramic && params.get('hud') !== '0') {
    // Rasterise the actual runway map while the city is being assembled.
    // It only becomes interactive when the camera and panels are ready.
    const [source, href] = provenance.attribution.split(', ');
    minimap.root.inert = true;
    loading.append(minimap.root, el('a', { class: 'loading-credit', text: source, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } }));
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  /** Simulated seconds owed to the simulation, less than one step. */
  let owed = 0;
  const aircraftLayer = new AircraftLayer(models, base.bridges.ends, fleet);
  const gseLayer = new GseLayer(new Set(layout.airfield.stands.filter((s) => !s.contact).map((s) => s.id)), models);
  const baggageLogisticsLayer = new BaggageLogisticsLayer(models);
  const rampJob = (visitId: number, now: number) => sim.terminals?.currentRampJob(visitId, now);
  const bridgeLayer = new BridgeLayer(base.bridges.ends, models);
  const showBridgeInterior = bridgeCutaway(base.bridges.group, bridgeLayer.group);
  const apron = [aircraftLayer.group, gseLayer.group, baggageLogisticsLayer.group, bridgeLayer.group];
  if (opening) for (const group of apron) stage.renderer.compile(group, stage.camera, stage.scene);
  t = mark('traffic', t);
  const streets = await assets.scenery;
  let scenery: Scenery | undefined;
  if (streets && models.size) {
    try {
      scenery = readScenery(streets);
    } catch (error) {
      console.warn('Rebuilding streets from the map', error);
    }
  }
  t = mark('scenery', t);
  const vehicleLayer = new VehicleLayer(models, scenery?.contact ?? layout.roads);
  const garageCarLayer = new GarageCarLayer(models);
  // The traffic keeps how far along its road each vehicle is; where that is on the ground is
  // worked out for the instant drawn. One poser for each run of the day, since each has its roads.
  let poser: { of: Sim; poser: VehiclePoser } | null = null;
  const poseOf = (vehicle: Vehicle, share: number, out: Pose): void => {
    if (poser?.of !== sim) poser = { of: sim, poser: new VehiclePoser(sim.roads!.net) };
    poser.poser.pose(vehicle, share, out);
  };
  const trainLayer = new TrainLayer(models);
  const railPassengers = new RailPassengers(models);
  const selectionPathLayer = new SelectionPathLayer();
  // Walkers draw outdoor curbside travellers even with roofs on (crowds are allocated lazily on
  // first near draw). Each level inside the terminals is built the first time it is shown
  // (`Interiors.show`), so the outside loads light and the first look inside waits for that level alone.
  const peopleLayer = new PeopleLayer(60_000, models);
  const traffic = [vehicleLayer.group, garageCarLayer.group, trainLayer.group, railPassengers.group, peopleLayer.group, selectionPathLayer.group];
  if (opening) for (const group of traffic) stage.renderer.compile(group, stage.camera, stage.scene);
  let overview = panoramic && !scenery ? buildOverview(layout) : null;
  if (overview) stage.scene.add(base.group, overview.group);
  await detailReady;
  let world: StaticWorld | undefined;
  let roadSignals: RoadSignals | undefined;
  let parked: ParkedCars | undefined;
  let beams: HeadlightBeams | undefined;
  let streetPedestrians: StreetPedestrianLayer | undefined;
  let cityLife: CityLifeLayer | undefined;
  function* prepareDetails() {
    const net = sim.roads!.net;
    const signals = scenery
      ? scenery.signals.map(site => ({ ...site, link: net.links[site.link] }))
      : yield* prepareSignals(layout.roads, net, viaductColumns(layout));
    yield;
    const pedestrians = new StreetPedestrianLayer(scenery?.pedestrians ?? planStreetPedestrians(layout), models);
    yield;
    // Finishing the world moves the ground out of the preview. Do all
    // yielding work first so that the handoff happens in a single frame.
    const lots = scenery ? [] : yield* prepareLots(layout);
    const full = yield* prepareStaticWorld(layout, models, signals, base, scenery?.streets, sim.terminals?.plan.curbDecks);
    if (opening && !overview) stage.renderer.compile(full.group, stage.camera, stage.scene);
    if (scenery) {
      parked = new ParkedCars(scenery.parking, scenery.cars, models);
    } else {
      const kit = full.kit;
      const spaces = [...lots, ...garageRoofs(layout, kit?.placements ?? [], kit?.replaced ?? new Set())];
      parked = new ParkedCars(spaces, [...parkedCars(spaces), ...full.drivewayCars], models);
    }
    roadSignals = new RoadSignals(signals, full.cutAway, scenery?.hardware);
    streetPedestrians = pedestrians;
    cityLife = new CityLifeLayer(scenery?.city ?? planCityLife(full.yardActivitySpots, full.cityVenues), models);
    scenery = undefined;
    const streetLayers = [roadSignals.group, parked.group, pedestrians.group, cityLife.group];
    if (opening && !overview) for (const group of streetLayers) stage.renderer.compile(group, stage.camera, stage.scene);
    stage.scene.add(full.group, ...streetLayers);
    overview?.dispose();
    overview = null;
    world = full;
  }
  const details = prepareDetails();
  function finishDetails(): void {
    if (!world) finishBuild(details);
  }
  if (!overview) finishDetails();
  let interiors: ReturnType<typeof buildInteriors> | null = null;
  const ensureInteriors = (): void => {
    if (interiors) return;
    interiors = buildInteriors(layout, sim.terminals!, models, []);
    stage.scene.add(interiors.departures, interiors.arrivals, interiors.baggage);
  };
  stage.scene.add(...apron, ...traffic);
  if (overview) stage.renderer.compile(stage.scene, stage.camera);
  t = mark('dynamicLayers', t);
  let inside: Inside = 'off';
  let cabin: CabinView | undefined;
  let cabinAngle: CabinAngle | undefined;
  let bridgeOpen = false;
  // Base the section on the eye, so the first manual orbit in the aisle
  // doesn't cut away the bridge or snap the lens back to the map view.
  const eyeHeight = (room: CabinView) => stage.camera.position.y - room.plane.alt - cabinOf(room.plane.type).decks[room.level].floor;
  const cutBridges = () => cabin ? eyeHeight(cabin) >= CEILING : inside !== 'off';
  const updateBridges = () => {
    bridgeOpen = cutBridges();
    showBridgeInterior(bridgeOpen, inside !== 'arrivals');
  };
  /** Lift the terminal roofs and show one level inside, or put them back. */
  const setInside = (next: Inside): void => {
    inside = next;
    if (next !== 'off') finishDetails();
    if (world) world.terminalShell.visible = next === 'off';
    // Even at the same height, the arrivals galleries are separate from the gate floor.
    const cutAway = next === 'arrivals';
    updateBridges();
    peopleLayer.showBridges = !cutAway;
    if (next !== 'off') ensureInteriors();
    if (interiors) {
      interiors.show(next);
      peopleLayer.cafeCups = interiors.cafeCups;
      if (next === 'off' || next === 'baggage') interiors.clearDrawnBags();
    }
    baggageLogisticsLayer.setInside(next, interiors?.arrivalsFloorAt);
    peopleLayer.group.visible = true;
    peopleLayer.showCurb = true;
    peopleLayer.floors = [cutAway, next === 'departures', next === 'departures'];
    // The Arrivals view leaves out what lies over the arrivals curbs and what stands on it, so that
    // those at the curbs are seen from above (static/cut-away.ts).
    world?.cutAway.show(cutAway);
    vehicleLayer.hidden = cutAway && world ? world.cutAway.over.standsOn : null;
    peopleLayer.curbHidden = cutAway && world ? world.cutAway.over.standsOn : null;
  };
  const asked = params.get('inside');
  setInside(asked === 'departures' || asked === 'arrivals' || asked === 'baggage' ? asked : 'off');
  let speed = Number(params.get('speed') ?? 1);
  if (!Number.isFinite(speed) || speed < 0) speed = 1;
  let resumeSpeed = speed || 1;
  let presetId: string | null = presetById(params.get('view') ?? '')?.id ?? 'overview';
  let fps = 60;

  const setSpeed = (next: number): void => {
    if (next > 0) resumeSpeed = next;
    speed = next;
  };
  const requestedCabin = () => cabinPreset(sim, sim.time - CONFIG.dt + owed, selected, cabin);
  const goToPreset = (id: string, immediate = false): void => {
    const preset = presetById(id);
    if (!preset) return;
    if (id === 'cabin') {
      // A selected flight leaving the simulation must never open another aircraft.
      const picked = selected?.kind === 'aircraft';
      if (openCabin(requestedCabin(), picked ? 'aisle' : 'cutaway') || picked) return;
      return goToPreset('gates', immediate);
    }
    presetId = id;
    camera.setFollow(null);
    cabinAngle = undefined;
    const view = id === 'overview' ? overviewView(preset.view, stage.camera.aspect)
      : id === 'airtrain' && sim.transit ? airTrainView(sim.transit, sim.time, preset.view) : preset.view;
    camera.setView({ h: 0, ...view }, immediate || !!cabin);
  };
  // A manual orbit still rides the selected flight. On leaving the hull
  // return to the exterior follow view, just as when pressing Escape.
  camera.onUserMove = () => {
    if (!cabin?.attached) presetId = null;
    cabinAngle = undefined;
  };
  camera.onUserPan = () => {
    followed = null;
    refreshInspector();
  };

  // ---- panels: operations, flight boards, the entity inspector -------------------------------
  const hudRoot = document.querySelector<HTMLElement>('#hud')!;
  const panels: Record<PanelId, boolean> = { map: false, flights: params.get('board') === '1', ops: params.get('ops') === '1' };
  const baggageRoom = createBaggageRoom(models, stage.renderer, () => sim);
  const viewBaggageHandling = (): void => {
    const t = sim.terminals;
    if (!t) {
      baggageRoom.open();
      return;
    }
    const halls = t.baggageLogistics.network.halls;
    // Focus on whichever real SFO BHS hall currently has the most active bags.
    const counts = new Map<string, number>();
    for (const b of t.baggageLogistics.bags()) {
      if (b.zone === 'baggage') counts.set(b.hallId, (counts.get(b.hallId) ?? 0) + 1);
    }
    let best = halls[0];
    let bestCount = -1;
    for (const h of halls) {
      const n = counts.get(h.id) ?? 0;
      if (n > bestCount) { best = h; bestCount = n; }
    }
    if (!best) return;
    presetId = null;
    camera.setFollow(null);
    followed = null;
    showLevel('baggage');
    camera.setView({ x: best.x, y: best.y, h: best.h + 1, distance: 55, bearing: 25, tilt: 48 });
  };
  const ops = createOpsPanel(WEATHER_PRESETS, {
    openBaggageRoom: viewBaggageHandling,
    openRecheck: area => {
      const t = sim.terminals, desk = t?.plan.recheck.find(p => p.area === area);
      if (!t || !desk) return;
      select(null);
      presetId = null;
      if (panels.map) togglePanel('map');
      showLevel('arrivals');
      const { x, y, heading } = desk;
      camera.setView({ x, y, h: t.plan.heightAt(desk.floor, x, y) + 1,
        distance: 11, bearing: 90 - heading * 180 / Math.PI + 21, tilt: 66 });
    },
    setWeather: (id) => {
      operator.weather = id;
      sim.setWeather(weatherOf(id));
      refreshPanels();
    },
    setRunwayClosed: (id, closed) => {
      if (closed) operator.runways.add(id);
      else operator.runways.delete(id);
      sim.setRunwayClosed(id, closed);
      refreshPanels();
    },
    setCheckpointClosed: (id, closed) => {
      const refused = sim.setCheckpointClosed(id, closed);
      if (refused) ops.notice(refused);
      else if (closed) operator.checkpoints.add(id);
      else operator.checkpoints.delete(id);
      refreshPanels();
    },
  });
  const pickSources = (): PickSources => ({
    aircraft: aircraftLayer,
    trains: trainLayer,
    people: peopleLayer,
    gse: gseLayer,
    baggageLogistics: baggageLogisticsLayer,
    cityLife,
    interiors,
    poseOf,
    share: owed / CONFIG.dt,
    vehicleHidden: vehicleLayer.hidden,
  });
  /** The entity shown in the inspector, the one the camera follows, and navigation back-history stack. */
  let selected: SelectedEntity | null = null;
  let followed: SelectedEntity | null = null;
  /** The view onto each level what it follows goes onto (`LevelFollower`), looked at every frame. */
  const levelFollower = new LevelFollower();
  let activePath: EntityPlannedPath | null = null;
  const history: { entity: SelectedEntity; label: string; inside: Inside }[] = [];
  const destPinDot = el('span', { class: 'dest-pin-dot' });
  const destPinText = el('span', { class: 'dest-pin-text' });
  const destPin = el('div', { class: 'dest-pin-label', attrs: { 'data-role': 'destination-pin' } }, [destPinDot, destPinText]);
  destPin.hidden = true;

  const goBack = (): void => {
    const prev = history.pop();
    if (!prev) return;
    select(prev.entity, { follow: prev.entity.kind !== 'destination', isBack: true, restoreInside: prev.inside });
  };

  const inspector = createInspector({
    toggleFollow: () => follow(!(camera.isFollowing && sameEntity(followed, selected))),
    viewCabin: () => goToPreset('cabin'),
    close: () => select(null),
    goBack,
  });
  const refreshInspector = (): void => {
    if (!selected) {
      inspector.show(null);
      return;
    }
    const backLabel = history.length ? history[history.length - 1].label : undefined;
    const info = describeEntity(
      sim,
      selected,
      camera.isFollowing && sameEntity(followed, selected),
      pickSources(),
      (next) => select(next, { follow: next.kind !== 'destination', fromLink: true }),
      backLabel,
    );
    if (!info) {
      selected = null;
      history.length = 0;
      if (followed) {
        camera.setFollow(null);
        followed = null;
      }
      inspector.show(null);
      return;
    }
    inspector.show(info);
  };
  const follow = (on: boolean): void => {
    levelFollower.reset();
    if (on && selected !== null && selected.kind !== 'destination') {
      const target = selected;
      followed = target;
      presetId = null;
      const room = followedCabin(sim, target, cabin);
      if (room) {
        camera.setView(followLens(sim, room, cabin, camera.view()), true);
        cabin = room;
        cabinAngle = undefined;
      }
      camera.setFollow(() => {
        const p = entityWorldPosition(sim, target, pickSources());
        if (cabin && cabinOf(cabin.plane.type).decks.length > 1) {
          const deck = followedCabin(sim, target, cabin);
          if (deck?.plane === cabin.plane) cabin = deck;
        }
        // Person positions are on the floor. Keep the same centre through
        // a bridge, a change of storey and a seat transition. Tracking the
        // moving head instead would pass every footfall to the camera.
        if (p && target.kind === 'person') return { ...p, h: p.h + .85 };
        if (p && target.kind === 'cityPerson') return { ...p, h: p.h + .90 };
        return p;
      }, target.kind === 'aircraft' || target.kind === 'train');
    } else {
      camera.setFollow(null);
      followed = null;
    }
    refreshInspector();
  };
  const select = (
    next: SelectedEntity | null,
    opts: { follow?: boolean; fromLink?: boolean; isBack?: boolean; restoreInside?: Inside } = {},
  ): void => {
    if (opts.fromLink && selected !== null && next !== null && !sameEntity(selected, next)) {
      const top = history[history.length - 1];
      if (!top || !sameEntity(top.entity, selected)) {
        history.push({ entity: selected, label: shortEntityLabel(sim, selected), inside });
        if (history.length > 30) history.shift();
      }
    } else if (!opts.fromLink && !opts.isBack) {
      history.length = 0;
    }

    selected = next;

    // When jumping to an associated entity / destination or stepping Back, switch rendering to the exact floor level!
    if (next !== null && (opts.fromLink || opts.isBack)) {
      const desired = entityFloorHint(sim, next);
      showLevel(desired);
      if (next.kind === 'destination') {
        camera.setFollow(null);
        followed = null;
        presetId = null;
        const viewTilt = camera.view().tilt;
        camera.setView({ x: next.x, y: next.y, h: next.h, distance: Math.min(Math.max(camera.distance, 34), 95), tilt: Math.max(32, Math.min(58, viewTilt)) });
      } else {
        const vehicle = next.kind === 'vehicle' || next.kind === 'garageCar' || next.kind === 'train';
        const minDist = next.kind === 'aircraft' ? 75 : vehicle ? 28 : 20;
        const maxDist = next.kind === 'aircraft' ? 220 : vehicle ? 110 : 62;
        if (camera.distance < minDist || camera.distance > maxDist) {
          camera.setView({ distance: Math.max(minDist, Math.min(maxDist, camera.distance)) });
        }
      }
    }

    if (opts.follow && next !== null && next.kind !== 'destination') follow(true);
    else if (followed !== null && !sameEntity(followed, next)) follow(false);
    refreshInspector();
  };
  const board = createBoard(
    {
      departures: (limit) => sim.airside.book.departuresBoard(sim.time, limit),
      arrivals: (limit) => sim.airside.book.arrivalsBoard(sim.time, limit),
      airlineName: (code) => AIRLINE_BY_CODE[code]?.name ?? code,
    },
    (visit) => {
      const a = sim.airside.aircraft.find((x) => x.visit.id === visit && x.phase !== 'gone');
      if (a) select({ kind: 'aircraft', id: a.id }, { follow: true, fromLink: true });
      else ops.notice('That flight has no aircraft here yet');
    },
  );
  const map = createTerminalMap(() => passengerMaps(layout, sim.terminals!.plan), (p) => {
    select(null);
    presetId = null;
    setInside(p.floor);
    const h = sim.terminals!.plan.levelHeightAt(p.floor, p.x, p.y);
    camera.setView({ x: p.x, y: p.y, h, distance: p.distance, bearing: 0, tilt: 12 });
  }, () => togglePanel('map'));
  const refreshPanels = (): void => {
    map.root.hidden = !panels.map;
    ops.root.hidden = !panels.ops;
    board.root.hidden = !panels.flights;
    if (panels.ops) ops.update(opsSnapshot(sim), operator.weather);
    if (panels.flights) board.refresh();
    refreshInspector();
  };
  const togglePanel = (id: PanelId): void => {
    panels[id] = !panels[id];
    if (id === 'map') {
      if (panels.map) {
        panels.flights = false;
        map.open(inside === 'arrivals' ? 'arrivals' : 'departures');
      } else hudRoot.querySelector<HTMLButtonElement>('[data-panel="map"]')?.focus();
    } else if (id === 'flights' && panels.flights) panels.map = false;
    refreshPanels();
  };
  const showLevel = (next: Inside): void => {
    setInside(next);
    if (!panels.map) return;
    if (next === 'off' || next === 'baggage') togglePanel('map');
    else map.open(next);
  };
  camera.onClick = (x, y) => {
    select(pickEntity(sim, stage.camera, canvas, x, y, pickSources()));
  };

  const openCabin = (next: CabinView | undefined, angle: CabinAngle): boolean => {
    if (!next) return false;
    const view = cabinCamera(sim, next, angle, selected);
    select(null);
    follow(false);
    if (panels.map) togglePanel('map');
    if (panels.flights) togglePanel('flights');
    if (inside === 'arrivals' || inside === 'baggage') setInside('departures');
    cabin = { ...next, attached: true };
    cabinAngle = angle;
    presetId = 'cabin';
    camera.setCabinView(view);
    return true;
  };
  const leaveCabin = (current: CabinView) => {
    select(null);
    follow(false);
    presetId = null;
    cabinAngle = undefined;
    cabin = undefined;
    const plane = current.plane;
    if (sim.airside.byIdMap.get(plane.id) !== plane || plane.phase === 'gone') {
      goToPreset('overview', true);
      return;
    }
    camera.setView(apronCamera(current), true);
    if (plane.phase !== 'parked') select({ kind: 'aircraft', id: plane.id }, { follow: true });
  };
  const chooseCabin = (action: CabinAction) => {
    if (!cabin) return;
    if (action === 'leave') return leaveCabin(cabin);
    if (action === 'arriving' || action === 'boarding') {
      openCabin(nextCabin(sim, sim.time - CONFIG.dt + owed, cabin.plane, action), 'cutaway');
    } else if (action === 'deck') {
      openCabin({ ...cabin, level: 1 - cabin.level }, 'cutaway');
    } else {
      openCabin(action === 'door' ? { ...cabin, level: 0 } : cabin, action);
    }
  };
  const showCabin = cabinBar(hudRoot, chooseCabin, (serial, member) =>
    select({ kind: 'person', serial, member }, { follow: true }));
  const pointToSeat = cabinPointer(hudRoot);
  const hud = createHud(hudRoot, PRESETS, provenance.attribution, models.size > 0, {
    setSpeed,
    jumpTo: (seconds) => {
      // Another time of day is another run of the same day, set up as the viewer left it.
      secondsOfDay = seconds;
      select(null);
      follow(false);
      baggageRoom.close();
      sim = startSim(seconds);
      owed = 0;
      if (cabin) {
        const prior = cabin;
        cabin = undefined;
        if (!openCabin(nextCabin(sim, sim.time - CONFIG.dt), cabinAngle ?? 'cutaway')) leaveCabin(prior);
      }
      refreshPanels();
    },
    goToPreset: (id) => goToPreset(id),
    setInside: showLevel,
    togglePanel,
  });
  minimap.root.inert = false;
  hudRoot.append(board.root, ops.root, inspector.root, map.root, destPin, minimap.root);
  loading.querySelector('.loading-credit')?.remove();
  refreshPanels();
  if (params.get('hud') === '0') hud.setVisible(false);

  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Each of these keys does its thing once a press: a key held down must not toggle on and off.
    if (event.repeat) return;
    if (event.code.startsWith('Digit')) {
      const preset = PRESETS[Number(event.code.slice(5)) - 1];
      if (preset) goToPreset(preset.id);
    } else if (event.code === 'Space') {
      event.preventDefault();
      setSpeed(speed === 0 ? resumeSpeed : 0);
    } else if (event.code === 'BracketRight' || event.code === 'BracketLeft') {
      // Faster and slower through the running speeds, 1× to 60×; Space is for pausing. From a
      // pause, from the speed it would resume at.
      const running = SPEEDS.filter((s) => s > 0);
      const index = Math.max(0, running.indexOf((speed > 0 ? speed : resumeSpeed) as (typeof running)[number]));
      const step = event.code === 'BracketRight' ? 1 : -1;
      setSpeed(running[Math.max(0, Math.min(running.length - 1, index + step))]);
    } else if (event.code === 'KeyC') {
      goToPreset('cabin');
    } else if (event.code === 'KeyI') {
      const order = INSIDE.map((o) => o.id);
      showLevel(order[(order.indexOf(inside) + 1) % order.length]);
    } else if (event.code === 'KeyH') {
      hud.setVisible(!hud.visible);
    } else if (event.code === 'KeyM') {
      togglePanel('map');
    } else if (event.code === 'KeyB') {
      togglePanel('flights');
    } else if (event.code === 'KeyO') {
      togglePanel('ops');
    } else if (event.code === 'KeyF') {
      if (selected !== null) follow(!(camera.isFollowing && sameEntity(followed, selected)));
    } else if (event.code === 'Escape') {
      if (panels.map) togglePanel('map');
      else if (!selected && cabin) return leaveCabin(cabin);
      select(null);
    }
  });

  // Open a little above the first view and settle into it.
  const gateId = params.get('gate')?.toUpperCase();
  const gate = gateId ? layout.airfield.stands.find((stand) => stand.id === gateId && stand.contact) : undefined;
  // A cabin link selects the parked aircraft even on a remote stand or
  // after the doors have closed. Only the bridge view needs a terminal door.
  const plane = gateId ? sim.airside.aircraft.find(a => a.phase === 'parked' && a.visit.stand === gateId) : undefined;
  const direct = presetId === 'cabin' && plane && cabinPreset(sim, sim.time - CONFIG.dt, { kind: 'aircraft', id: plane.id });
  if (direct) {
    openCabin(direct, 'cutaway');
  } else if (gate?.door) {
    const [x, y] = gate.door;
    const dx = (plane?.x ?? gate.x) - x, dy = (plane?.y ?? gate.y) - y;
    camera.setView({ x: x + 0.45 * dx, y: y + 0.45 * dy, h: 5, bearing: Math.atan2(dx, dy) * 180 / Math.PI - 75, distance: Math.max(52, Math.hypot(dx, dy) * 1.15), tilt: 47 }, true);
    if (!asked) setInside('departures');
    presetId = null;
  } else goToPreset(gateId && presetId === 'cabin' ? 'gates' : presetId ?? 'overview', true);
  if (presetId && presetId !== 'cabin' && !params.has('capture')) {
    const view = camera.view();
    camera.setView({ distance: view.distance * 1.5, tilt: Math.max(8, view.tilt - 14) }, true);
    goToPreset(presetId ?? 'overview');
  }

  const focus = new THREE.Vector3();
  const cabinPose = new THREE.Matrix4();
  const normalFov = stage.camera.fov;
  const updateSceneForFrame = (elapsed: number): void => {
    const poseTime = sim.time - CONFIG.dt + owed;
    const prior = cabin;
    cabin = inside === 'off' || inside === 'departures'
      ? cabinUnderCamera(sim, poseTime, camera.view(), cabin) : undefined;
    if (prior && !cabin && (presetId === 'cabin' ||
        !prior.attached && prior.plane.visit.doorsClosed && eyeHeight(prior) < CEILING)) leaveCabin(prior);
    if (bridgeOpen !== cutBridges()) updateBridges();
    const offers = cabin && cabinOffers(sim, poseTime);
    showCabin(cabin, cabinAngle, !!offers?.arriving, !!offers?.boarding, poseTime);
    const fov = cabin ? THREE.MathUtils.lerp(64, normalFov, THREE.MathUtils.smoothstep(camera.distance, 7.2, 9.3)) : normalFov;
    if (stage.camera.fov !== fov) {
      stage.camera.fov = fov;
      stage.camera.updateProjectionMatrix();
    }
    focus.set(camera.x, camera.h, -camera.y);
    if (cabin?.seated) {
      aircraftLayer.pose(cabin.plane, owed / CONFIG.dt, cabinPose);
      camera.ride(cabin.plane, cabinPose, focus);
    }
    // The weather in the picture follows the weather the tower works to, over a second or so.
    const haze = hazeFor(sim.airside.weather);
    stage.haze = approachHaze(stage.haze, haze, elapsed);
    // Aircraft and bridges are already live. Entering a cabin needn't wait for the street scene.
    stage.update(secondsOfDay, focus, Math.max(160, camera.distance * 0.9), !!world);
    const showYardDetails = camera.distance < 950;
    for (const g of world?.yardDetailGroups ?? []) g.visible = showYardDetails;
    // Brake lights are visible even with the running lights switched off.
    world?.lights.begin(lampLevel(stage.day) * stage.lampGain, darkRunways(sim.airside,dark));
    // The pavement index is only used when dipped beams are lit.
    if (world?.lights.running && !beams) {
      beams = new HeadlightBeams(world.streets, world.cutAway);
      vehicleLayer.attachBeams(beams);
    }
    const lamps = stage.day < 0.85 && world ? world.lights : null;
    const cut = cabin && { plane: cabin.plane, level: cabin.level, eye: stage.camera.position, focus };
    // A door is less than a pixel wide at the opening distance. Use the fleet
    // meshes until the view can resolve individual openings and ramp crews.
    const apronDetail = !!world || camera.distance < 3000;
    aircraftLayer.update(sim.airside.aircraft, owed / CONFIG.dt, lamps, poseTime, rampJob, cut, apronDetail, stage);
    gseLayer.group.visible = apronDetail;
    if (apronDetail) gseLayer.update(sim.airside.aircraft, poseTime, owed / CONFIG.dt, camera.distance, rampJob);
    bridgeLayer.update(sim.airside.aircraft, sim.time + owed);
    if (sim.roads) {
      vehicleLayer.update(sim.roads.traffic.vehicles, poseOf, owed / CONFIG.dt, camera.distance, world?.lights, camera.x, camera.y, stage.camera.position, stage, sim.roads.net);
      roadSignals?.update(sim.roads.traffic.signals, camera.distance);
    }
    parked?.update(stage.camera);
    if (sim.transit) {
      trainLayer.update(sim.transit, owed / CONFIG.dt, sim.time + owed);
      railPassengers.update(sim.transit, sim.terminals?.airTrain ?? null, owed / CONFIG.dt, sim.time + owed, stage.camera);
    }
    if (sim.terminals) {
      garageCarLayer.update(sim.terminals.garageWalks.cars, owed / CONFIG.dt, camera.distance, lamps);
      baggageLogisticsLayer.update(sim.terminals.baggageLogistics, owed / CONFIG.dt, camera.distance, poseTime);
      peopleLayer.fittings = sim.terminals.fittings;
      peopleLayer.claims = sim.terminals;
      peopleLayer.counters = sim.terminals;
      peopleLayer.selectedCarryOn = hud.visible && selected?.kind === 'bag' && selected.id < 0 ? selected.id : undefined;
      peopleLayer.update(sim.terminals.people, owed / CONFIG.dt, camera.distance, camera.x, camera.y, poseTime, cabin,
        aircraftLayer.cabinLockers, cabin?.seated ? { seats: cabin.seated, pose: cabinPose } : undefined,
        stage, selected?.kind === 'person' ? selected.serial :
          selected?.kind === 'bag' ? decodeCarryOnKey(selected.id)?.serial : undefined);
      if (inside !== 'off' && interiors) interiors.update(sim.terminals, poseTime, camera.distance, stage.camera.position, focus);
    }
    // Update city street pedestrians and building/yard life strictly from simulated time (0 pause drift).
    streetPedestrians?.update(poseTime, secondsOfDay, camera.distance, camera.x, camera.y, inside === 'off' && !cabin);
    cityLife?.update(poseTime, secondsOfDay, camera.distance, camera.x, camera.y, inside === 'off' && !cabin);
    // Update 3D planned-path ribbon, marching directional chevrons (driven by poseTime -> 0 pause drift), and destination beacon.
    activePath = selected ? entityPlannedPath(sim, selected, pickSources()) : null;
    selectionPathLayer.update(hud.visible ? activePath : null, camera.distance, poseTime);
    // Whatever moves on its own, the water and the lights that flash, keeps the simulation's time
    // as drawn, as people standing about do, so that nothing moves while it is paused.
    if (!world) base.ground.animate(poseTime, sim.airside.wind.at(poseTime), lampLevel(stage.day) * stage.lampGain);
    world?.update(poseTime, stage.day, { eye: stage.camera.position, wind: sim.airside.wind.at(poseTime), height: canvas.height, fov: stage.camera.fov, fog: stage.fogDensity, lamp: stage.lampGain });
  };
  const finishDrawFrame = (realSeconds: number): void => {
    const close = inside !== 'off' ? 1 - THREE.MathUtils.smoothstep(camera.distance, 23, 36) : 0;
    stage.render(cabin ? 1 : close);
    if (baggageRoom.isOpen) baggageRoom.draw(realSeconds);
    hud.update({ secondsOfDay, speed, presetId, inside, panels });
    if (hud.visible) minimap.update(camera.view(), stage.camera, sim.airside.tower.closed);
    const item = hud.visible && cabin && selected ? cabinMarker(sim, cabin, selected, peopleLayer) : undefined;
    pointToSeat(item, item && screenOfWorld(stage.camera, canvas, item.x, item.y, item.h));
    // Position the floating destination pill cleanly over the 3D destination beacon (respecting H hide).
    const dest = activePath?.destination;
    if (hud.visible && dest) {
      const pt = screenOfWorld(stage.camera, canvas, dest.x, dest.y, dest.h + 2.4);
      if (pt.onScreen) {
        destPin.hidden = false;
        destPin.style.left = `${Math.round(pt.x)}px`;
        destPin.style.top = `${Math.round(pt.y)}px`;
        destPinDot.style.background = `#${activePath!.color.toString(16).padStart(6, '0')}`;
        setText(destPinText, dest.label);
      } else {
        destPin.hidden = true;
      }
    } else {
      destPin.hidden = true;
    }
    // The panels are text: once a second of real time is often enough.
    if (realSeconds >= nextPanels || realSeconds < nextPanels - 2) {
      nextPanels = realSeconds + 1;
      refreshPanels();
    }
  };
  const drawFrame = (realSeconds: number, elapsed: number): void => {
    updateSceneForFrame(elapsed);
    finishDrawFrame(realSeconds);
  };
  let nextPanels = 0;

  /** Run the simulation on by a span of simulated time, in whole steps, keeping the remainder. */
  const advance = (seconds: number): void => {
    owed += seconds;
    // A slow frame is not made up for with a burst of steps that would make the next one slow too.
    let steps = Math.min(240, Math.floor(owed / CONFIG.dt));
    owed -= steps * CONFIG.dt;
    if (owed > CONFIG.dt) owed = CONFIG.dt;
    const plane = steps && cabin?.attached && !camera.isFollowing ? cabin.plane : undefined;
    const before = plane && { x: plane.x, y: plane.y, alt: plane.alt, heading: plane.heading };
    for (; steps > 0; steps -= 1) sim.step();
    if (before && plane) camera.carry(before, plane);
    secondsOfDay = (sim.secondsOfDay + owed) % DAY;
  };

  let last: number;
  const frame = (now: number): void => {
    const elapsed = Math.max(0, now - last) / 1000;
    const dt = Math.min(0.1, elapsed);
    last = now;
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
    advance(dt * speed);
    camera.update(dt);
    // Following someone or something onto another level, the view goes there with them; once they
    // are gone, it stays where they were last seen.
    const show = levelFollower.next(camera.isFollowing && followed !== null ? entityLevel(sim, followed) : null, inside);
    if (show !== null) showLevel(show);
    drawFrame(now / 1000, elapsed);
    requestAnimationFrame(frame);
  };

  /**
   * Screen position of a point on an aircraft, for driving clicks at it: its middle, or `forward`
   * metres towards the nose and `right` metres towards the right wingtip from there, `up` metres
   * above the ground under it.
   */
  const screenOf = (id: number, forward = 0, right = 0, up = 2): { x: number; y: number; onScreen: boolean } | null => {
    const a = sim.airside.byIdMap.get(id);
    if (!a) return null;
    const p = aircraftLayer.projectPoint(a, new THREE.Vector3(forward, up, right), stage.camera);
    if (!p) return null;
    const box = canvas.getBoundingClientRect();
    return { x: box.left + ((p.x + 1) / 2) * box.width, y: box.top + ((1 - p.y) / 2) * box.height, onScreen: p.z > -1 && p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1 };
  };
  // For the visual sweep's jump check, which must see it fail once (src/render/fighting-sheet.ts).
  let sheet: THREE.Group | null = null;
  const sfoHandle: Record<string, unknown> = {
    ready: false,
    loadTimings,
    gpu,
    layout,
    stage,
    camera,
    get world() { return world; },
    view: () => camera.view(),
    settled: () => !!world && camera.isSettled(),
    time: () => secondsOfDay,
    sim: () => sim,
    fps: () => fps,
    renderInfo: () => ({ calls: stage.renderer.info.render.calls, triangles: stage.renderer.info.render.triangles }),
    /**
     * Lay down (true) or take away (false) a sheet that fights, a third of the way from the point
     * looked at to the camera, where nothing stands between them and it, a quarter of the camera's
     * distance across. Only for the jump check to prove it can fail; nothing in the app calls it.
     */
    fightingSheet: (on: boolean) => {
      if (sheet) disposeSheet(sheet);
      sheet = null;
      if (!on) return;
      const v = camera.view();
      const at = new THREE.Vector3(v.x, v.h ?? 0, -v.y).lerp(stage.camera.position, 1 / 3);
      sheet = fightingSheet(at, v.distance / 4);
      stage.scene.add(sheet);
    },
    ops: () => opsSnapshot(sim),
    /** What is drawn: the terminal roofs, each cut-away level, the walkers; and the weather's haze. */
    layers: () => ({
      roofs: world?.terminalShell.visible ?? true,
      departures: interiors?.departures.visible ?? false,
      arrivals: interiors?.arrivals.visible ?? false,
      baggage: interiors?.baggage.visible ?? false,
      people: peopleLayer.group.visible,
      haze: stage.haze,
      fog: stage.fogDensity,
    }),
    selected: () => (selected?.kind === 'aircraft' ? selected.id : null),
    selectedEntity: () => selected,
    plannedPath: () => activePath,
    inspectorHistory: () => history.map((h) => ({ entity: h.entity, label: h.label, inside: h.inside })),
    insideLevel: () => inside,
    following: () => (camera.isFollowing && followed?.kind === 'aircraft' ? followed.id : null),
    followingEntity: () => (camera.isFollowing ? followed : null),
    /** The level an entity is on, as the view that follows it takes it; null once it is gone (`entityLevel`). */
    levelOf: (entity: SelectedEntity) => entityLevel(sim, entity),
    operator: () => ({ weather: operator.weather, runways: [...operator.runways], checkpoints: [...operator.checkpoints] }),
    /** The aircraft a click at a screen position would pick, by id; null for none. */
    pickAt: (x: number, y: number) => pickAircraft(sim, stage.camera, canvas, x, y, aircraftLayer)?.id ?? null,
    pickEntityAt: (x: number, y: number) => pickEntity(sim, stage.camera, canvas, x, y, pickSources()),
    screenOfTrain: (id: number, car: number) => {
      const pos = entityWorldPosition(sim, { kind: 'train', id, car }, pickSources());
      return pos ? screenOfWorld(stage.camera, canvas, pos.x, pos.y, pos.h) : null;
    },
    screenOfPerson: (serial: number, member?: number, heightFraction = .5) => {
      const pos = peopleLayer.positionOfPerson(serial, member, heightFraction);
      return pos ? screenOfWorld(stage.camera, canvas, pos.x, pos.y, pos.h) : null;
    },
    screenOfCityPerson: (id: number) => {
      const pos = cityLife?.positionOfPerson(id);
      return pos ? screenOfWorld(stage.camera, canvas, pos.x, pos.y, pos.h + 0.9) : null;
    },
    cityLife: () => {
      if (!cityLife || !world) return null;
      const d = cityLife.drawnPeople();
      const visibleIds: number[] = [];
      for (let i = 0; i < d.count; i += 1) visibleIds.push(d.id[i]);
      return {
        stats: cityLife.plan.stats,
        venues: world.cityVenues.length,
        yards: world.yardActivitySpots.length,
        drawn: d.count,
        visibleIds,
        inspect: (id: number) => cityLife?.inspectPerson(id),
      };
    },
    screenOfBag: (id: number) => {
      const pos = interiors?.positionOfBag(id) ?? baggageLogisticsLayer.positionOfBag(id) ?? gseLayer.positionOfBag(id) ?? peopleLayer.positionOfBag(id);
      return pos ? screenOfWorld(stage.camera, canvas, pos.x, pos.y, pos.h) : null;
    },
    screenOfBaggageWorker: (id: string) => {
      const pos = baggageLogisticsLayer.positionOfWorker(id);
      return pos ? screenOfWorld(stage.camera, canvas, pos.x, pos.y, pos.h + 0.9) : null;
    },
    screenOfVehicle: (id: number) => {
      const v = sim.roads?.traffic.vehicles.find((x) => x.id === id && !x.gone);
      if (!v) return null;
      const at: Pose = { x: 0, y: 0, z: 0, heading: 0 };
      poseOf(v, owed / CONFIG.dt, at);
      return screenOfWorld(stage.camera, canvas, at.x, at.y, at.z + 1.0);
    },
    screenOfGarageCar: (id: number) => {
      const car = sim.terminals?.garageWalks.cars.find((c) => c.id === id);
      if (!car) return null;
      const a = owed / CONFIG.dt;
      return screenOfWorld(stage.camera, canvas, car.px + (car.x - car.px) * a, car.py + (car.y - car.py) * a, car.ph + (car.h - car.ph) * a + 0.9);
    },
    bagPosition: (id: number) => interiors?.positionOfBag(id) ?? baggageLogisticsLayer.positionOfBag(id) ?? gseLayer.positionOfBag(id) ?? peopleLayer.positionOfBag(id) ?? null,
    baggageStats: () => sim.terminals?.baggageLogistics.stats() ?? null,
    visibleEntities: () => {
      const dp = peopleLayer.drawnPeople();
      const people: number[] = [];
      const seen = new Set<number>();
      for (let i = 0; i < dp.count; i += 1) {
        const s = dp.serial[i];
        if (!seen.has(s)) { seen.add(s); people.push(s); }
      }
      const bags: number[] = [];
      for (const batch of [interiors?.drawnBags(), baggageLogisticsLayer.drawnBags(), gseLayer.drawnBags(), peopleLayer.drawnBags()]) {
        if (!batch) continue;
        for (let i = 0; i < batch.count; i += 1) bags.push(batch.id[i]);
      }
      const baggageWorkers = baggageLogisticsLayer.drawnWorkers().map((w) => w.id);
      return { people, bags, baggageWorkers };
    },
    /** Screen position of the middle of an aircraft's right wing, `share` of the way out to the tip, as drawn. */
    wingPoint: (id: number, share = 0.6) => {
      const a = sim.airside.byIdMap.get(id);
      const side = a ? (a.type.span / 2) * share : 0;
      const wing = a ? wingOver(a.type, side) : null;
      return wing ? screenOf(id, (wing.lead + wing.trail) / 2, side, wing.under + 0.25) : null;
    },
    screenOf,
    /** Where each road vehicle is drawn at this instant: its middle and the way it points. */
    vehicles: () => {
      const at: Pose = { x: 0, y: 0, z: 0, heading: 0 };
      return (sim.roads?.traffic.vehicles ?? []).map((v) => {
        poseOf(v, owed / CONFIG.dt, at);
        return { id: v.id, x: at.x, y: at.y, z: at.z, heading: at.heading };
      });
    },
    /** Dynamic cars driving on or parked on SFO's terminal parking garage roof decks. */
    garageCars: () => (sim.terminals?.garageWalks.cars ?? []).map((c) => ({
      id: c.id,
      garage: c.garageName,
      state: c.state,
      x: c.x,
      y: c.y,
      h: c.h,
      heading: c.heading,
      person: c.person,
    })),
  };
  window.__sfo = sfoHandle;
  window.render_game_to_text = () =>
    JSON.stringify({
      clock: formatClock(secondsOfDay, true),
      speed,
      view: camera.view(),
      preset: presetId,
      inside,
      cabin: cabin && { aircraft: cabin.plane.id, gate: cabin.plane.visit.stand, phase: cabin.plane.phase,
        level: cabin.level, angle: cabinAngle, seated: cabin.seated?.length },
      aircraft: sim.airside.aircraft.reduce<Record<string, number>>((count, a) => {
        count[a.phase] = (count[a.phase] ?? 0) + 1;
        return count;
      }, {}),
      movements: sim.airside.tower.stats,
      vehicles: sim.roads ? sim.roads.traffic.vehicles.length : 0,
      world: world?.stats ?? overview?.stats,
      layout: {
        runways: layout.airfield.runways.map((r) => r.id),
        stands: layout.airfield.stands.length,
        roadEdges: layout.roads.edges.length,
        buildings: layout.buildings.buildings.length + layout.buildings.boxes.length / 6,
      },
    });
  window.advanceTime = (ms: number) => {
    const seconds = ms / 1000;
    advance(seconds * speed);
    camera.update(seconds);
    drawFrame(performance.now() / 1000, seconds);
  };

  progress(0.96, 'Drawing the airport…');
  const tFirstDraw = performance.now();
  updateSceneForFrame(0);
  const tCompile = mark('firstUpdate', tFirstDraw);
  // Resolve shader bindings together. A first use between geometry uploads would
  // otherwise force a round trip to the GPU for each new material.
  if (world) {
    // The ordinary opening already scheduled the exterior materials as
    // each group became available, overlapping compilation with setup.
    if (!opening || interiors || cabin) stage.renderer.compile(stage.scene, stage.camera);
    for (const program of stage.renderer.info.programs ?? []) {
      program.getUniforms();
      program.getAttributes();
    }
  }
  const tRender = mark('programs', tCompile);
  finishDrawFrame(0);
  releaseShadows?.();
  mark('firstRender', tRender);
  mark('firstDraw', tFirstDraw);
  mark('totalStart', tStart);
  if (world) mark('detailReady', tStart);
  progress(1, 'Ready');
  sfoHandle.ready = true;
  loading.classList.add('done');
  canvas.focus();
  // Initial GPU setup is not elapsed time on the simulation clock.
  last = performance.now();
  requestAnimationFrame(frame);

  // Give each slice its own frame. A direct request for an interior can
  // finish the same iterator immediately, without starting a second build.
  const refine = () => {
    if (world) return;
    const deadline = performance.now() + 8;
    do {
      if (details.next().done) {
        requestAnimationFrame(() => mark('detailReady', tStart));
        return;
      }
    } while (performance.now() < deadline);
    requestAnimationFrame(() => setTimeout(refine, 0));
  };
  if (!world) requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(refine, 0)));
}
