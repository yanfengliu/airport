// Draws everyone on foot. Near the camera each person is one of the library's characters, walking,
// standing or sitting as the simulation has them, dressed from its outfits, a travel party as its
// members side by side, one behind another in a line, or in the seats they took, with the
// suitcases they pull beside them. From further off people are small figures, a body and a head,
// so that a whole terminal's crowd stays cheap to draw.

import type { Stage } from '../stage.ts';
import { VisibleSpace } from '../visible-space.ts';
import { bridgeGain, bridgeLevels, lightTravellers } from '../bridge-light.ts';
import * as THREE from 'three';
import { carryOnKey } from '../../sim/terminal/inspect.ts';
import { foundryPassengers, foundryStaff } from '../models/foundry-wardrobe.ts';
import { claimRig, withClaimMotions } from '../models/claim-motion.ts';
import { travellerFace } from '../models/traveller-face.ts';
import { cabinSit } from '../models/cabin-pose.ts';
import { gatePassenger, parkRoller } from './gate-rest.ts';
import { blendBagMatrix, SeatTransitions, type SeatPose } from './seat-transition.ts';
import { passFrame, registerMotion } from '../models/register-motion.ts';
import { MobilePasses, presentPass } from './mobile-pass.ts';
import { Payments } from './payment.ts';
import { ClaimRows, placeInClaimRow } from './claim-row.ts';
import { carryingPlace, ClaimTravellers } from './claim-travellers.ts';
import type { ClaimProvider } from './claim-case.ts';
import { setDown } from './customs-case.ts';
import type { PassengerCase } from '../../sim/terminal/baggage-claim.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import type { CafeCups } from '../static/cafe-table.ts';
import { FLOOR } from '../../sim/terminal/plan.ts';
import { bridgeCab, memberOnTurn, turningParty } from './bridge-formation.ts';
import { MAX_PARTY_MEMBERS, memberTraits, PartyMemberStore, type MemberPose } from './party-members.ts';
import { QueueFormation } from './queue-formation.ts';
import { WalkingRoom } from './walking-room.ts';
import { CONFIG } from '../../sim/config.ts';
import type { Obstacles } from '../../sim/behaviour/walking/obstacles.ts';
import type { Fittings } from '../../sim/terminal/fittings.ts';
import { ACT, BRIDGE_FLOW, bridgeOffset, BRIDGE_ROW_DEPTH, DOING, POSE, ROLE, TRAILING_BAG, type People } from '../../sim/terminal/people.ts';
import { MeshBuilder, box, type RGB } from '../builder.ts';
import { uploadInstances, Crowd, OUTFITS, outfitTable, placement, type Model, type Models } from '../models/library.ts';

import { checkedStyle, personalStyle, LuggageBatches, travelModel } from '../models/luggage.ts';
import { approachScale, CaseLift, heldDuringLoad, loadingIndex } from './checkin-lift.ts';
import { placeTravelBag, travelClip } from './travel-bag.ts';
import { GroundTracks, WalkingCrowd } from './gait-crowd.ts';
import { ease } from '../models/cabin-rig.ts';
import { FootShadows, RollerShadows } from './foot-shadows.ts';
import { BridgePassengers, CabinPassengers, type SeatedFlight } from './cabin-passengers.ts';
import type { CabinLockers } from '../models/cabin-lockers.ts';
import type { OpenCabin } from '../../sim/terminal/cabin-walk.ts';

/** Clothing colours by palette index, for the far figures. The first entries are uniforms, by staff role. */
export const CLOTHING: number[] = [
  0x3b4a5e, 0x2b5fb3, 0x1f2f55, 0x7a1f2b, 0x3f7d4a, 0x8a8f96, 0xf2b01e, 0x20242b, 0x0f2f4f,
  0x4a5568, 0x6b7280, 0x374151, 0x7c2d12, 0x92400e, 0x166534, 0x1e3a8a, 0x5b21b6, 0x9d174d,
  0xb45309, 0x0f766e, 0xd1d5db, 0xe5e7eb, 0x111827, 0x57534e, 0xa8a29e, 0xbe123c, 0x0369a1,
];

const SKIN = [0xf1c9a5, 0xe0ac84, 0xc68658, 0x8d5a3b, 0x5c3a25, 0xf6d7bd];
const WHITE: RGB = [1, 1, 1];
/** Nearer than this, metres of camera distance, people round what the camera looks at are drawn as characters. */
const NEAR = 420;
/** How far from what the camera looks at people are drawn as characters, as a share of the camera's distance, and at most. */
const NEAR_REACH = 1.4;
/** A low close camera can see across the entire hall behind the person it follows. */
const NEAR_REACH_MIN = 65;
const NEAR_REACH_MOST = 260;
/** Characters drawn at most in all; beyond that, people are figures. */
const NEAR_MOST = 3000;
/** Characters drawn at most, of each model. */
const PER_MODEL = 2500;
/** Metres one cycle of the walk carries a character, where the model does not say. */
const STRIDE = 1.55;
/** Seconds of one cycle of Polyfork's built-in Idle clip, which every character has. */
const IDLE_SECONDS = 2.5;
// Crown heights of the fitted seated poses, including the height of the seat.
// The adult models vary with their headwear. Use a representative silhouette
// for distant figures and picking, including when passengers face each other.
const SEATED_ADULT = 1.42;
const SEATED_CHILD = 1.19;
/**
 * The clip someone is drawn in for what they are doing with their hands (the people's `DOING`),
 * standing; how many seconds it takes to play through once; and the one they walk in, where the
 * hands stay as they are on the move.
 */
export const ACT_CLIP: Record<number, readonly [string, number, string?]> = {
  [DOING.show]: ['actShow', 1],
  [DOING.check]: ['actCheck', 1],
  [DOING.load]: ['actLoad', 2.4],
  [DOING.scan]: ['actScan', 1],
  [DOING.wave]: ['actWave', 1.2],
  [DOING.arms]: ['actArms', 1],
  [DOING.wand]: ['actWand', 2.4],
  [DOING.collect]: ['actLoad', 2.4],
  [DOING.search]: ['actSearch', 2],
  [DOING.held]: ['actHeld', 1, 'actHeldWalk'],
  [DOING.escort]: ['actEscort', 1, 'actEscortWalk'],
  [DOING.ring]: ['actRing', 2.6],
  [DOING.pay]: ['actPay', CONFIG.concessions.checkout.reachSeconds],
};
/**
 * Seconds of the simulation's time a party takes to fall from one way of walking or standing
 * together into the next, and the most it turns a second, radians: people step into place and turn
 * as they go, where they had jumped from one to the next in a frame.
 */
const FORM_SECONDS = 1;
const TURN_RATE = Math.PI;
/** Ways a party goes together: side by side walking, one behind another in a line, a loose knot standing about. */
const ABREAST = 0;
const FILE = 1;
const KNOT = 2;
/** Where each member of a knot stands from the party's point, metres ahead and to the left. */
const KNOT_PLACES: readonly (readonly [number, number])[] = [[0, 0], [-0.15, 0.6], [-0.65, -0.3], [-0.7, 0.45]];
/** Faster than this, metres a second, a person runs. */
const RUNNING = 2.2;
/**
 * Metres that what stands on the floor (walls, ropes, furniture, seats) keeps from the middle of
 * each member of a party as drawn: half a body, or as near as the party's own point is to it where
 * that is nearer. The simulation walks a party as one point, a body's half width and more clear of
 * everything; drawn round it, its members stood 0.3 to 0.7 m to either side of that point, in the
 * seats and counters the point passed (owner report, 2026-12-08: "People are still walking through
 * chairs").
 */
const MEMBER_CLEAR = 0.2;
/** Metres clear all round a party's point that walking side by side takes: half the pair's width and half a body. With less, one behind another. */
const ABREAST_ROOM = 0.55;
// A tall adult's pull pose reaches 44 cm to the left and 58 cm to the right.
// Allow for the walkers' stagger and the case trailing outside the right hand.
const PAIR_ROOM = 0.75;
const PAIR_DEPTH = 0.96;

// Relative casting weights, not passenger statistics. A Foundry traveller
// always wears the same catalog coat. Keep striking costumes occasional
// and give more seats to the ordinary clothes with interchangeable colours.
const FOUNDRY_WEIGHTS: Record<typeof foundryPassengers[number], number> = {
  'business-flyer': 5, 'backpacker-traveller': 3, 'vacation-tourist': 1,
  'winter-ski-traveller': 1, 'commuter-student': 3, 'senior-traveller': 4,
  'family-parent-traveller': 4, 'luxury-first-class-guest': 2,
  'athlete-team-traveller': 1, 'photographer-traveller': 2,
};

export const TRAVELLERS: [string, number][] = [
  ...foundryPassengers.map((id): [string, number] => [id, FOUNDRY_WEIGHTS[id]]),
  ['traveller-92f20c', 9],
  ['family-traveller-9af47e', 8],
  ['passenger-ac425a', 4],
  ['backpacker-f56207', 5],
  ['cafe-customer-ca7e8e', 6],
  ['salaryman-commuter-4170c1', 8],
  ['city-commuter-52a53f', 6],
  ['commuter-381e7f', 8],
  ['student-with-backpack-65d2b4', 5],
  ['student-in-a-hoodie-7c8223', 7],
  ['visitor-with-badge-1005a3', 6],
  ['spectator-d086fe', 2],
];
/** The character a party's children are drawn as. */
export const CHILD = 'neighborhood-child-8cc5ac';
/** The crew's characters: cabin crew and pilots in turn. */
export const CREW = [foundryStaff.crew, 'airline-pilot-63226a', 'flight-attendant-befaf4'];
/** Staff by role; the crew are pilots and cabin crew in turn. */
const STAFF: Partial<Record<number, string[]>> = {
  [ROLE.security]: [foundryStaff.security, 'airport-security-officer-8fd38a'],
  [ROLE.agent]: [foundryStaff.agent, 'check-in-agent-229fce'],
  [ROLE.gate]: [foundryStaff.gate, 'check-in-agent-229fce'],
  [ROLE.shop]: [foundryStaff.shop, 'barista-505240', 'shopkeeper-be5547'],
  [ROLE.cleaner]: [foundryStaff.cleaner, 'baggage-handler-0823f5'],
  [ROLE.ramp]: [foundryStaff.ramp, 'baggage-handler-0823f5'],
  [ROLE.crew]: CREW,
  [ROLE.officer]: [foundryStaff.officer, 'police-officer-1cc379'],
};
/** Models that are a uniform: their people differ in skin and hair, not in clothes. */
const UNIFORMS = new Set([...Object.values(foundryStaff), 'airport-security-officer-8fd38a', 'check-in-agent-229fce', 'airline-pilot-63226a', 'flight-attendant-befaf4', 'baggage-handler-0823f5', 'police-officer-1cc379', 'barista-505240', 'shopkeeper-be5547']);


function bodyGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  // Legs and torso as two boxes; about 1.5 m to the shoulders.
  box(b, 0, 0, 0, 0.82, 0.13, 0.19, 0, WHITE, WHITE);
  box(b, 0, 0, 0.82, 1.48, 0.15, 0.24, 0, WHITE, WHITE);
  return b.build();
}

function headGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  box(b, 0, 0, 1.5, 1.74, 0.11, 0.1, 0, WHITE, WHITE);
  return b.build();
}

/** A well-mixed number from a person's serial and a salt, for choosing what they look like. */
function mix(serial: number, salt: number): number {
  let h = (Math.imul(serial >>> 0, 2654435761) ^ Math.imul(salt + 1, 40503)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

// The distant figure has just two tints. Sample the passenger's actual
// jacket and face from the very same outfit table as the near crowd.
function passengerColours(model: Model, outfits: Float32Array) {
  const parts = model.info.parts ?? [];
  const rows = (part: string) => {
    let slot = -1;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === part && (slot < 0 || model.slotCounts[i] > model.slotCounts[slot])) slot = i;
    }
    const slots = model.info.palette.length / 3;
    return Array.from({ length: OUTFITS }, (_, i) => new THREE.Color().fromArray(outfits, 4 * (slots * i + Math.max(0, slot))));
  };
  const garment = parts.includes('Catalog cloth') ? 'Catalog cloth' : parts.includes('coat') ? 'coat' : 'top';
  return { coat: rows(garment), head: rows('body'), outfits };
}

const INITIAL_STORE = 4096;
const INITIAL_FAR = 2048;

export class PeopleLayer {
  readonly group = new THREE.Group();
  private readonly bodyGeo: THREE.BufferGeometry;
  private readonly headGeo: THREE.BufferGeometry;
  private farLevels!: THREE.InstancedBufferAttribute;
  private readonly farMaterial: THREE.MeshLambertMaterial;
  private bodies: THREE.InstancedMesh;
  private heads: THREE.InstancedMesh;
  private farCap: number;
  private farPerson: Float64Array;
  private storeCap: number;
  private readonly capacity: number;
  private readonly colour = new THREE.Color();
  private readonly palette: THREE.Color[];
  private readonly skin: THREE.Color[];
  /** Beyond this camera distance nobody is drawn. */
  maxDistance = 3200;
  /** Which interior floors to draw. Bridge passengers follow the deck, even at a floor transition. */
  floors: boolean[] = [true, true, true];
  showBridges = true;
  /** Whether to draw outdoor curbside walkers (sidewalks, center islands, crosswalks) even with roofs on. */
  showCurb = true;
  /**
   * Where not to draw a curbside walker drawn for being one, not for the floor they are on: at
   * (x, y), `h` metres up, as on a walk the Arrivals view leaves out (static/cut-away.ts).
   */
  curbHidden: ((x: number, y: number, h: number) => boolean) | null = null;
  /** The seats the simulation sits people in, for drawing a party seated in a row. */
  fittings: Fittings | null = null;
  private gateRows?: { layout: Fittings; seats: Uint8Array };

  private atGate(seat: number): boolean {
    const f = this.fittings;
    if (!f?.groups) return false;
    if (this.gateRows?.layout !== f) {
      const seats = new Uint8Array(f.seats.length / 3);
      for (const g of f.groups) if (g.kind === 'gate') seats.fill(1, g.first, g.first + g.count);
      this.gateRows = { layout: f, seats };
    }
    return this.gateRows.seats[seat] === 1;
  }

  selectedCarryOn?: number;
  claims: ClaimProvider | null = null;
  counters: Pick<Terminals, 'counterParty'> & Partial<Pick<Terminals, 'activeCheckout' | 'checkinDesk' | 'checkinLoad'>> | null = null;
  private readonly payments: Payments;
  private readonly passes: MobilePasses;
  cafeCups?: CafeCups;
  private readonly checked: ClaimTravellers;
  private readonly footShadows: FootShadows;
  private readonly rollerShadows: RollerShadows;
  private readonly gaitTracks = new GroundTracks();
  private readonly cabin: CabinPassengers;
  private readonly bridgeWalkers: BridgePassengers;
  private readonly claimRows = new ClaimRows();
  /** Character blueprints keyed by id; each Crowd + claim-motion atlas is built lazily on first draw. */
  private readonly crowdDefs = new Map<string, { model: Model; uniform: boolean; seed: number }>();
  private readonly crowds = new Map<string, Crowd>();
  private readonly staff = new Map<number, string[]>();
  private readonly travellers: { id: string; weight: number }[] = [];
  private readonly distant = new Map<string, ReturnType<typeof passengerColours>>();
  private travellerWeight = 0;
  private readonly lift: CaseLift | null;
  private readonly bags: LuggageBatches;
  private readonly farBags: LuggageBatches;
  private readonly models: Models|null;

  /**
   * Per person, drawn: metres walked (which times the walk and run cycles to the ground covered),
   * where last drawn, and whose that was. Where last drawn is kept to the last bit, so that a frame
   * drawn again where nobody has moved, as while paused, finds them not to have moved at all: kept
   * to 32 bits, a place a thousand metres out came back from it up to 0.06 mm off, and a walk
   * stood still crept on by that much a frame.
   */
  private walked: Float32Array;
  /**
   * Per person, drawn: how far the party has fallen into going side by side and in file (a knot
   * the rest), which way it faces, and the simulation's time these were last moved on (`formOf`).
   */
  private abreast: Float32Array;
  private file: Float32Array;
  private turned: Float32Array;
  private formAt: Float64Array;
  private lastX: Float64Array;
  private lastY: Float64Array;
  private lastSerial: Float64Array;
  private readonly members: PartyMemberStore;
  private readonly queueFormation = new QueueFormation();
  private readonly walkingRoom = new WalkingRoom();
  private readonly memberPoses: MemberPose[];
  private readonly seatMoves: SeatTransitions;
  private readonly seatPoses: SeatPose[];
  private readonly farPoses: { x: number; y: number }[];
  private readonly matrix = new THREE.Matrix4();
  private readonly bagTargetMatrix = new THREE.Matrix4();
  private readonly bagWalkMatrix = new THREE.Matrix4();
  private readonly bagParkMatrix = new THREE.Matrix4();
  /** The simulation's time as drawn, in seconds: for the idle clip and the bags on the claim belts. */
  private time = 0;
  private readonly space = new VisibleSpace();
  /** What the camera looks at, and the square of how far round it people are characters (negative: nobody). */
  private nearX = 0;
  private nearY = 0;
  private reach2 = -1;
  /** Per person, this frame: drawn as characters already. */
  private drawnNear: Uint8Array;
  /** Read-only pick caches populated each frame with zero per-frame allocation. */
  private pickPersonCap = 4096;
  private pickPersonCount = 0;
  private pickPersonSerial = new Float64Array(4096);
  private pickMember = new Uint8Array(4096);
  private pickPersonPos = new Float32Array(4096 * 4);
  private pickBagCap = 4096;
  private pickBagCount = 0;
  private pickBagId = new Float64Array(4096);
  private pickBagPos = new Float32Array(4096 * 3);

  constructor(capacity: number, models: Models | null = null) {
    this.capacity = capacity;
    this.group.name = 'people';
    this.bodyGeo = bodyGeometry();
    this.headGeo = headGeometry();
    this.farMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
    lightTravellers(this.farMaterial);
    this.farCap = Math.max(1, Math.min(capacity, INITIAL_FAR));
    this.farPerson = new Float64Array(this.farCap);
    [this.bodies, this.heads] = this.makeFarMeshes(this.farCap);
    this.palette = CLOTHING.map((c) => new THREE.Color(c));
    this.skin = SKIN.map((c) => new THREE.Color(c));
    const store = Math.max(1, Math.min(capacity, INITIAL_STORE));
    this.storeCap = store;
    this.walked = new Float32Array(store);
    this.abreast = new Float32Array(store);
    this.file = new Float32Array(store);
    this.turned = new Float32Array(store);
    this.formAt = new Float64Array(store);
    this.lastX = new Float64Array(store);
    this.lastY = new Float64Array(store);
    this.lastSerial = new Float64Array(store).fill(-1);
    this.members = new PartyMemberStore(store);
    this.memberPoses = Array.from({ length: MAX_PARTY_MEMBERS }, () => ({
      x: 0,
      y: 0,
      face: 0,
      walked: 0,
      speed: 0,
      walking: false,
      traits: memberTraits(0, 0, 1),
    }));
    this.seatMoves = new SeatTransitions(store);
    this.seatPoses = Array.from({ length: MAX_PARTY_MEMBERS }, () => ({
      active: false,
      rejoining: false,
      canSeparate: false,
      blend: 0,
      x: 0,
      y: 0,
      face: 0,
      walking: false,
      speed: 0,
    }));
    this.farPoses = Array.from({ length: MAX_PARTY_MEMBERS }, () => ({ x: 0, y: 0 }));
    this.drawnNear = new Uint8Array(store);
    // Register every eligible character model with its exact outfit seed; each Crowd and its
    // claim-motion pose atlas are built only when that character is first drawn.
    let seed = 1;
    const wanted = [...TRAVELLERS.map(([t]) => t), CHILD, ...Object.values(STAFF).flatMap((list) => list ?? [])];
    for (const id of new Set(wanted)) {
      const model = models?.get(id);
      if (!model?.poses || (model.info.source==='form-foundry' && !model.info.humanBase)) continue;
      const uniform = UNIFORMS.has(id);
      this.crowdDefs.set(id, { model, uniform, seed: (seed += 1) });
      if (!uniform) this.distant.set(id, passengerColours(model, outfitTable(model, false, seed)));
    }
    for (const [role, ids] of Object.entries(STAFF)) {
      this.staff.set(Number(role), (ids ?? []).filter((id) => this.crowdDefs.has(id)));
    }
    for (const [id, weight] of TRAVELLERS) {
      if (!this.crowdDefs.has(id)) continue;
      this.travellers.push({ id, weight });
      this.travellerWeight += weight;
    }
    this.models=models;
    this.cabin = new CabinPassengers(models);
    this.bridgeWalkers = new BridgePassengers(models);
    this.group.add(this.cabin.group, this.bridgeWalkers.group);
    this.checked=new ClaimTravellers(models);
    this.checked.install(this.group);
    this.lift=models ? new CaseLift(models) : null;
    this.bags=new LuggageBatches(models,'luggage',PER_MODEL*2,'terminal',true);
    this.farBags=new LuggageBatches(models,'luggage-far',capacity,'distant',true);
    this.group.add(this.bags.group,this.farBags.group);
    this.rollerShadows = new RollerShadows(Math.min(capacity, NEAR_MOST));
    this.footShadows = new FootShadows(Math.min(capacity, NEAR_MOST + MAX_PARTY_MEMBERS));
    this.payments = new Payments(Math.min(capacity, NEAR_MOST));
    this.passes = new MobilePasses(Math.min(capacity, NEAR_MOST));
    this.group.add(this.footShadows.mesh, this.rollerShadows.mesh, this.payments.group, this.passes.mesh);
  }

  private makeFarMeshes(cap: number): [THREE.InstancedMesh, THREE.InstancedMesh] {
    this.farLevels = bridgeLevels(cap, this.farLevels);
    this.bodyGeo.setAttribute('bridgeLevel', this.farLevels);
    this.headGeo.setAttribute('bridgeLevel', this.farLevels);
    const bodies = new THREE.InstancedMesh(this.bodyGeo, this.farMaterial, cap);
    const heads = new THREE.InstancedMesh(this.headGeo, this.farMaterial, cap);
    // One set of matrices for both meshes.
    heads.instanceMatrix = bodies.instanceMatrix;
    for (const mesh of [bodies, heads]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.setColorAt(0, this.colour.set(0xffffff));
      this.group.add(mesh);
    }
    bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return [bodies, heads];
  }

  private growFar(need: number): void {
    let next = this.farCap;
    while (next < need) next = Math.min(this.capacity, next * 2);
    this.farCap = next;
    this.farPerson = new Float64Array(next);
    const oldBodies = this.bodies;
    const oldHeads = this.heads;
    // Release the outgoing bridge buffer and vertex bindings before
    // replacing that shared attribute on these two private geometries.
    this.bodyGeo.dispose();
    this.headGeo.dispose();
    const [bodies, heads] = this.makeFarMeshes(next);
    bodies.instanceMatrix.array.set(oldBodies.instanceMatrix.array);
    if (oldBodies.instanceColor && bodies.instanceColor) bodies.instanceColor.array.set(oldBodies.instanceColor.array);
    if (oldHeads.instanceColor && heads.instanceColor) heads.instanceColor.array.set(oldHeads.instanceColor.array);
    this.group.remove(oldBodies, oldHeads);
    // Keep bodies and heads at children[0..1], ahead of crowds and luggage, matching initial layout.
    const kids = this.group.children;
    kids.splice(kids.indexOf(bodies), 1);
    kids.splice(kids.indexOf(heads), 1);
    kids.unshift(bodies, heads);
    oldBodies.dispose();
    oldHeads.dispose();
    this.bodies = bodies;
    this.heads = heads;
  }

  private growStore(need: number): void {
    let next = this.storeCap;
    while (next < need) next = Math.min(this.capacity, next * 2);
    const prev = this.storeCap;
    this.storeCap = next;
    const f32 = (a: Float32Array): Float32Array => { const b = new Float32Array(next); b.set(a); return b; };
    const f64 = (a: Float64Array, fill = 0): Float64Array => { const b = new Float64Array(next); if (fill !== 0) b.fill(fill, prev); b.set(a); return b; };
    const u8 = (a: Uint8Array): Uint8Array => { const b = new Uint8Array(next); b.set(a); return b; };
    this.walked = f32(this.walked);
    this.abreast = f32(this.abreast);
    this.file = f32(this.file);
    this.turned = f32(this.turned);
    this.formAt = f64(this.formAt);
    this.lastX = f64(this.lastX);
    this.lastY = f64(this.lastY);
    this.lastSerial = f64(this.lastSerial, -1);
    this.members.grow(next);
    this.seatMoves.grow(next);
    this.drawnNear = u8(this.drawnNear);
  }

  private getCrowd(id: string, seated = false, portrait = false): Crowd | null {
    const key = (portrait ? 'close-' : '') + (seated ? 'gate-' : '') + id;
    let crowd = this.crowds.get(key);
    if (crowd) return crowd;
    const def = this.crowdDefs.get(id);
    if (!def) return null;
    // Staff lift bags off the belts too: a baggage service office's runner.
    const fitted = withClaimMotions(def.model, def.uniform ? undefined : id === CHILD ? 'child' : 'adult');
    // Fit before bending the lap. Share the cabin's skin, the distant
    // walk cycles and the same foot contacts across both levels of detail.
    const walker = portrait ? travellerFace(fitted) : fitted;
    // At the gate, rest forearms on thighs and keep both legs clear of the trestle.
    // The lap has its own mesh, separate from standing and café cup motions.
    const outfits = this.distant.get(id)?.outfits ?? outfitTable(def.model, def.uniform, def.seed);
    crowd = !seated && claimRig(walker)
      ? new WalkingCrowd(walker, PER_MODEL, outfits, true, this.gaitTracks)
      : new Crowd(seated ? gatePassenger(walker, id === CHILD) : walker, PER_MODEL, outfits, true);
    crowd.mesh.userData.crowdOrder = def.seed;
    if (seated || portrait) crowd.mesh.name = 'crowd-' + key;
    this.crowds.set(key, crowd);
    this.group.add(crowd.mesh);
    // Insert right after bodies/heads in registration order so draw order stays identical to eager creation.
    const kids = this.group.children;
    kids.pop();
    let at = 2;
    while (at < kids.length && typeof kids[at].userData.crowdOrder === 'number' && kids[at].userData.crowdOrder < def.seed) at += 1;
    kids.splice(at, 0, crowd.mesh);
    return crowd;
  }

  /** The character a member of a party is drawn as. */
  private crowdOf(people: People, id: number, member: number, seated = false, portrait = false): Crowd | null {
    const serial = people.serial[id];
    const role = people.role[id];
    if (role !== ROLE.passenger) {
      const list = this.staff.get(role);
      return list?.length ? this.getCrowd(list[mix(serial, 3) % list.length], false, portrait) : null;
    }
    const character = this.travellerId(people.wardrobe(id), member);
    return character ? this.getCrowd(character, seated, portrait) : null;
  }

  private outfit(serial: number, member: number): number {
    let row = mix(serial, 23 + member) % OUTFITS;
    // Siblings have the same rig. Different rows can have the same
    // shirt, so avoid the first child's actual colour as well.
    if (member === 3) {
      const coat = this.distant.get(CHILD)?.coat;
      const sibling = mix(serial, 23 + 2) % OUTFITS;
      if (coat) {
        for (let i = 0; i < OUTFITS && coat[row].equals(coat[sibling]); i++) row = (row + 1) % OUTFITS;
      }
    }
    return row;
  }

  private travellerId(serial: number, member: number): string | undefined {
    // In a party of three or four, the third and fourth are children.
    if (member >= 2) return CHILD;
    // Space adjacent parties by an irrational fraction of the wardrobe
    // and place the second adult midway around the longer arc.
    // A little variation still leaves a gap larger
    // than the widest interval (9% in the full cast).
    const phase = serial * (Math.SQRT2 - 1) + member * Math.SQRT1_2;
    let pick = (phase + 0.18 * mix(serial, 11 + member) / 2 ** 32) % 1 * this.travellerWeight;
    for (const t of this.travellers) {
      if ((pick -= t.weight) < 0) return t.id;
    }
    return this.travellers[0]?.id;
  }

  private recordPerson(serial: number, member: number, x: number, y: number, h: number, height: number): void {
    const i = this.pickPersonCount;
    if (i >= this.pickPersonCap) {
      const next = this.pickPersonCap * 2;
      const ns = new Float64Array(next);
      ns.set(this.pickPersonSerial);
      const indices = new Uint8Array(next);
      indices.set(this.pickMember);
      this.pickMember = indices;
      const np = new Float32Array(next * 4);
      np.set(this.pickPersonPos);
      this.pickPersonSerial = ns;
      this.pickPersonPos = np;
      this.pickPersonCap = next;
    }
    this.pickPersonSerial[i] = serial;
    this.pickMember[i] = member;
    const o = i * 4;
    this.pickPersonPos[o] = x;
    this.pickPersonPos[o + 1] = y;
    this.pickPersonPos[o + 2] = h;
    this.pickPersonPos[o + 3] = height;
    this.pickPersonCount = i + 1;
  }

  private recordBag(id: number, x: number, y: number, h: number): void {
    const i = this.pickBagCount;
    if (i >= this.pickBagCap) {
      const next = this.pickBagCap * 2;
      const ni = new Float64Array(next);
      ni.set(this.pickBagId);
      const np = new Float32Array(next * 3);
      np.set(this.pickBagPos);
      this.pickBagId = ni;
      this.pickBagPos = np;
      this.pickBagCap = next;
    }
    this.pickBagId[i] = id;
    const o = i * 3;
    this.pickBagPos[o] = x;
    this.pickBagPos[o + 1] = y;
    this.pickBagPos[o + 2] = h;
    this.pickBagCount = i + 1;
  }

  /** Drawn person members on the last frame (for entity picking & camera following). */
  drawnPeople(): { count: number; serial: Float64Array; member: Uint8Array; pos: Float32Array } {
    return { count: this.pickPersonCount, serial: this.pickPersonSerial, member: this.pickMember, pos: this.pickPersonPos };
  }

  /** Drawn carried & customs bags on the last frame (for entity picking & camera following). */
  drawnBags(): { count: number; id: Float64Array; pos: Float32Array } {
    return { count: this.pickBagCount, id: this.pickBagId, pos: this.pickBagPos };
  }

  /** Last drawn world position of person `serial`, or null if not drawn on this frame. */
  positionOfPerson(serial: number, member?: number, heightFraction = 0): { x: number; y: number; h: number } | null {
    for (let i = 0; i < this.pickPersonCount; i += 1) {
      if (this.pickPersonSerial[i] === serial && (member === undefined || this.pickMember[i] === member)) {
        const o = i * 4;
        const h = this.pickPersonPos[o + 2] + heightFraction * this.pickPersonPos[o + 3];
        return { x: this.pickPersonPos[o], y: this.pickPersonPos[o + 1], h };
      }
    }
    return null;
  }

  /** Last drawn world position of bag `id`, or null if not drawn here on this frame. */
  positionOfBag(id: number): { x: number; y: number; h: number } | null {
    for (let i = 0; i < this.pickBagCount; i += 1) {
      if (this.pickBagId[i] === id) {
        const o = i * 3;
        return { x: this.pickBagPos[o], y: this.pickBagPos[o + 1], h: this.pickBagPos[o + 2] };
      }
    }
    return null;
  }

  /**
   * `alpha` is how far the frame is between the last two simulation steps; (`focusX`, `focusY`)
   * is the point on the map the camera looks at. People near it are drawn as characters, the rest
   * as figures. `time` is the simulation's time as drawn, so that people standing about stand
   * still while it is paused.
   */
  update(people: People, alpha: number, cameraDistance: number, focusX = 0, focusY = 0, time = 0, cabin?: OpenCabin,
    lockers?: CabinLockers, flight?: SeatedFlight, stage?:Pick<Stage,'camera'|'sun'>, tracked?:number): void {
    if (people.high > this.storeCap) this.growStore(people.high);
    this.pickPersonCount = 0;
    this.pickBagCount = 0;
    this.checked.begin();
    this.time = time;
    const visible = this.group.visible && cameraDistance <= this.maxDistance;
    const near = visible && this.crowdDefs.size > 0 && cameraDistance <= NEAR;
    const reach = near ? Math.min(NEAR_REACH_MOST, Math.max(NEAR_REACH_MIN, cameraDistance * NEAR_REACH)) : -1;
    this.nearX = focusX;
    this.nearY = focusY;
    this.reach2 = reach * Math.abs(reach);
    this.rollerShadows.begin();
    this.gaitTracks.begin();
    for (const crowd of this.crowds.values()) crowd.begin();
    this.bags.begin();
    this.cafeCups?.begin();
    this.payments.begin();
    this.passes.mesh.count = 0;
    const appearance = (serial: number, member: number) => {
      const id = this.travellerId(serial, member);
      const walker = id && this.getCrowd(id);
      if (!walker) return;
      const outfit = this.outfit(serial, member);
      const size = id === CHILD ? 1 : 0.94 + (mix(serial, 31 + member) % 120) / 1000;
      return { walker, seed: this.crowdDefs.get(id)!.seed, outfit, size, child: id === CHILD };
    };
    this.cabin.update(near ? cabin : undefined, people, time, alpha, ({ rider }) => appearance(rider.party.look ?? rider.party.serial, rider.member),
    (p, x, y, h, height) => this.recordPerson(p.rider.party.serial, p.rider.member, x, y, h, height),
    (id, x, y, h) => this.recordBag(id, x, y, h), lockers, this.selectedCarryOn);
    if (near && cabin && flight) this.cabin.seatedFlight(cabin, flight, appearance);
    this.bridgeWalkers.begin();
    this.queueFormation.begin();
    this.walkingRoom.begin(this.time);
    if (near) this.drawNear(people, alpha, cameraDistance, stage?.camera.position);
    else this.drawnNear.fill(0, 0, people.high);
    this.queueFormation.end();
    this.cabin.end();
    this.bridgeWalkers.end();
    for (const crowd of this.crowds.values()) if (crowd instanceof WalkingCrowd) crowd.prepare();
    this.gaitTracks.end();
    this.rollerShadows.end();
    this.footShadows.update(this.crowds.values(), this.bridgeWalkers.file.values());
    const clip = visible && stage && cameraDistance <= NEAR && alpha>=0 && alpha<=1;
    if (clip) this.space.begin(stage);
    this.drawFar(people, alpha, visible, !!clip, tracked);
    this.checked.end();
    for (const crowd of this.crowds.values()) {
      crowd.clock.value = time;
      crowd.end();
    }
    this.bags.end();
    this.payments.end();
    this.passes.end();
  }

  /** Moves on how far through the walk they are, by the distance walked since last drawn; true for someone new in the place. */
  private walkDistance(id: number, serial: number, x: number, y: number): boolean {
    const fresh = this.lastSerial[id] !== serial;
    if (fresh) {
      this.lastSerial[id] = serial;
      this.lastX[id] = x;
      this.lastY[id] = y;
      this.walked[id] = (mix(serial, 7) % 1000) / 100;
    }
    const moved = Math.hypot(x - this.lastX[id], y - this.lastY[id]);
    if (moved < 5) this.walked[id] = (this.walked[id] + moved) % 10000;
    this.lastX[id] = x;
    this.lastY[id] = y;
    return fresh;
  }

  /**
   * How a party goes together and which way it faces, as drawn, returning the way: `goes` is what
   * it is doing now (`ABREAST`, `FILE` or `KNOT`; -1 seated, drawn as it sits) and `facing` the way
   * it faces now. It falls into a new way over `FORM_SECONDS` of the simulation's time and turns at
   * no more than `TURN_RATE` (owner report, 2026-12-05: people jumped a little between moving and
   * waiting). Someone new, seated, or not drawn near for a while is drawn as they are now. Moved on
   * by the simulation's clock, it stands still while paused.
   */
  private formOf(id: number, fresh: boolean, goes: number, facing: number): number {
    const since = this.time - this.formAt[id];
    this.formAt[id] = this.time;
    if (fresh || goes < 0 || !(since >= 0 && since <= FORM_SECONDS)) {
      this.abreast[id] = goes === ABREAST ? 1 : 0;
      this.file[id] = goes === FILE ? 1 : 0;
      this.turned[id] = facing;
      return this.turned[id];
    }
    const r = since / FORM_SECONDS;
    const toward = (w: number, to: boolean): number => (to ? Math.min(1, w + r) : Math.max(0, w - r));
    const a = toward(this.abreast[id], goes === ABREAST);
    const f = toward(this.file[id], goes === FILE);
    const k = toward(Math.max(0, 1 - this.abreast[id] - this.file[id]), goes === KNOT);
    this.abreast[id] = a / (a + f + k);
    this.file[id] = f / (a + f + k);
    const turn = Math.atan2(Math.sin(facing - this.turned[id]), Math.cos(facing - this.turned[id]));
    this.turned[id] += Math.max(-TURN_RATE * since, Math.min(TURN_RATE * since, turn));
    return this.turned[id];
  }

  /** Where `clearPlace` last found a member's place to be. */
  private clearX = 0;
  private clearY = 0;

  /**
   * A member's place (gx, gy), kept out of what stands on the floor, into `clearX` and `clearY`:
   * the place itself, where the way to it from the party's point (x, y) crosses nothing and nothing
   * comes within `need` of it; else (bx, by), given as clear as that; else as far from the point
   * towards the place as is. True where the place itself would do.
   */
  private clearPlace(level: Obstacles, need: number, x: number, y: number, gx: number, gy: number, bx: number, by: number, slide = false): boolean {
    const ok = (px: number, py: number): boolean => !level.crosses(x, y, px, py) && (need <= 0 || level.clearance(px, py, need) >= need - 1e-6);
    this.clearX = gx;
    this.clearY = gy;
    if (ok(gx, gy)) return true;
    // Preserve the motion along a wall. Pulling the walker all the way back
    // toward the leader for a millimetre of clearance can cost half a stride.
    if (slide && need > 0) {
      let px = gx, py = gy;
      level.each(gx - need, gy - need, gx + need, gy + need, (ax, ay, ex, ey) => {
        const ux = ex - ax, uy = ey - ay;
        const t = Math.max(0, Math.min(1, ((px - ax) * ux + (py - ay) * uy) / (ux * ux + uy * uy || 1)));
        const dx = px - ax - t * ux, dy = py - ay - t * uy;
        const d = Math.hypot(dx, dy);
        if (d >= need || d < 1e-6) return;
        px += dx * (need / d - 1);
        py += dy * (need / d - 1);
      });
      if (ok(px, py)) {
        this.clearX = px;
        this.clearY = py;
        return false;
      }
    }
    if ((bx !== x || by !== y) && ok(bx, by)) {
      this.clearX = bx;
      this.clearY = by;
      return false;
    }
    let [near, far] = [0, 1];
    for (let k = 0; k < 5; k += 1) {
      const mid = (near + far) / 2;
      if (ok(x + (gx - x) * mid, y + (gy - y) * mid)) near = mid;
      else far = mid;
    }
    this.clearX = x + (gx - x) * near;
    this.clearY = y + (gy - y) * near;
    return false;
  }

  /** Whether person `id`, at (x, y) and drawn for walking a curb, not for their floor, stands where `curbHidden` says. */
  private leftOut(people: People, id: number, x: number, y: number, alpha: number): boolean {
    if (!this.curbHidden || people.curb[id] === 0 || this.floors[people.floor[id]]) return false;
    return this.curbHidden(x, y, people.ph[id] + (people.h[id] - people.ph[id]) * alpha);
  }

  private shown(people: People, id: number): boolean {
    if (people.bridge[id]) return this.cabin.bridge.has(id) || this.showBridges && (this.floors[0] || this.floors[1] || this.floors[2]);
    return this.floors[people.floor[id]] || (this.showCurb && people.curb[id] !== 0);
  }

  private drawNear(people: People, alpha: number, cameraDistance: number, eye?: THREE.Vector3): void {
    const seats = this.fittings?.seats;
    let drawn = 0;
    const plans = [];
    this.drawnNear.fill(0, 0, people.high);
    for (let id = 0; id < people.high && drawn < NEAR_MOST; id += 1) {
      if (!people.alive[id] || people.act[id] === ACT.away || !this.shown(people, id)) continue;
      const x = people.px[id] + (people.x[id] - people.px[id]) * alpha;
      const y = people.py[id] + (people.y[id] - people.py[id]) * alpha;
      if (this.leftOut(people, id, x, y, alpha)) continue;
      const fx = x - this.nearX;
      const fy = y - this.nearY;
      if (fx * fx + fy * fy > this.reach2) continue;
      this.drawnNear[id] = 1;
      drawn += Math.max(1, people.size[id]);
      const h = people.ph[id] + (people.h[id] - people.ph[id]) * alpha;
      const serial = people.serial[id];
      const fresh = this.walkDistance(id,serial,x,y);
      const dx = people.x[id] - people.px[id];
      const dy = people.y[id] - people.py[id];
      const walking = dx * dx + dy * dy > 0.0004;
      const facing = walking ? Math.atan2(dy, dx) : people.facing[id];
      const grade = (people.bridge[id] || people.curb[id]) && walking ? (people.h[id] - people.ph[id]) / Math.hypot(dx, dy) : 0;
      const size = Math.max(1, people.size[id]);
      const sitting = people.pose[id] === POSE.sitting && people.seat[id] >= 0 && seats;
      const queued = people.act[id] === ACT.queued || people.act[id] === ACT.served;
      const prevFormAt = this.formAt[id];
      const frameDt = fresh ? 0 : this.time - prevFormAt;
      // In a line one behind another, stepping up or standing; elsewhere side by side walking and a
      // knot standing about; the way drawn moved towards it, and the way faced.
      // What stands on their floor, for a party of two and more on it: not for one in its seats, on
      // a bridge or out of doors, whose places are laid out for them.
      let level = size >= 2 && !sitting && !people.bridge[id] && !people.curb[id] ? people.obstacles?.[people.floor[id]] : undefined;
      // Their bags are not with them while they ride a security lane's belt; and what they do with
      // their hands meanwhile, as long as the simulation says.
      const luggage = this.claims?.thingsOnBelt?.(id, this.time) ? 0 : Math.max(people.cabinLuggage[id], people.luggage[id]);
      const scan = people.boardingScan(id);
      const atTill = !walking && !sitting && people.role[id] === ROLE.passenger ? this.counters?.counterParty(id, serial) : undefined;
      // Give two adults room for their arm swing, including when children
      // follow them. Retain the closer spacing in fitted places and queues.
      const companions = size >= 2 && people.role[id] === ROLE.passenger && people.floor[id] !== FLOOR.arrivals
        && people.seat[id] < 0 && !people.curb[id] && !people.bridge[id] && !atTill && !scan && !people.readerWalk(id);
      const pair = companions && size === 2;
      const family = companions && size >= 3 && people.act[id] === ACT.walk;
      const side = pair ? (luggage > 1 ? 1.08 : 1) : family ? .84 : .62;
      const room = pair ? PAIR_ROOM : family ? .62 : ABREAST_ROOM;
      const narrow = level !== undefined && (level.clearance(x, y, room) < room ||
        (pair && luggage > 0 && level.clearance(x + Math.sin(facing) * side / 2, y - Math.cos(facing) * side / 2, room) < room));
      const turned = this.formOf(id, fresh, sitting ? -1 : (queued && !people.bridge[id]) || (walking && narrow) ? FILE : walking || people.bridge[id] ? ABREAST : KNOT, facing);
      const c = Math.cos(turned);
      const s = Math.sin(turned);
      // Metres a second over the last step: on the move faster than anyone walks, not stepping up
      // in a line, is a run (a jump of more than a few metres is a change of floor, not a pace).
      const pace = Math.sqrt(dx * dx + dy * dy) / CONFIG.dt;
      const partySpeed = walking && pace < 8 ? pace : 0;
      const running = walking && !queued && pace > RUNNING && pace < 8;
      const partyAct = !sitting && this.time < people.doingUntil[id] ? ACT_CLIP[people.doing[id]] : undefined;
      const entered = people.bridge[id] ? people.pastSill(id, x, y) : -Infinity;
      const door = people.bridge[id] ? people.boardingDoor(id) : undefined;
      const open = this.cabin.bridge.has(id);
      const cab = !open && people.bridge[id] && people.role[id] === ROLE.passenger ? bridgeCab(people, id) : 0;
      const previous = open ? entered : door ? people.pastSill(id, people.px[id], people.py[id]) : -Infinity;
      const turn = turningParty(people, id, x, y, alpha);
      const pass = scan && presentPass(scan, size, this.time, facing);
      const cases = this.claims?.passengerCases(id, this.time);
      const owned = this.inHand(id, cases, people.h[id]);
      const operator = people.role[id] === ROLE.agent && !walking ? this.counters?.checkinDesk?.(id, serial) : undefined;
      const ringing = partyAct && people.doing[id] === DOING.ring;
      const checkout = atTill || ringing ? this.counters?.activeCheckout?.(id, serial) : undefined;
      const reach = CONFIG.concessions.checkout.reachSeconds;
      // Insert a chip card, leave it in the reader while the payment clears,
      // and make a second reach to collect it. A tap needs just the first.
      const collect = checkout && atTill && checkout.method === 'chip' && this.time >= checkout.due - reach && this.time < checkout.due;
      const row = !sitting && !queued && !people.curb[id] && people.role[id]===ROLE.passenger && people.floor[id]===FLOOR.arrivals
        ? this.claimRows.at(this.fittings,people.claimAisles,id,serial,size,x,y,facing) : undefined;
      const abreast = this.abreast[id];
      const file = this.file[id];
      const knot = Math.max(0, 1 - abreast - file);
      const tracked = Math.min(size, MAX_PARTY_MEMBERS);
      // A family in file uses the same reservation as the simulation.
      // Keep fitted positions at desks, readers and on the bridge.
      const lane = queued && luggage && people.queue[id] >= 0 && people.role[id] === ROLE.passenger
        && !(atTill || scan || turn || sitting || people.bridge[id] || people.curb[id] || owned?.length || people.readerWalk(id))
        ? this.queueFormation.follow(people, id, alpha, this.time, fresh, facing) : undefined;
      if (level && lane?.direct) level = this.queueFormation.entering(level, lane.queue, x, y);
      // How near the party's own point is to any of it: its members keep as clear, up to half a body.
      const need = level ? Math.min(MEMBER_CLEAR, level.clearance(x, y, MEMBER_CLEAR)) : 0;
      const depth = lane || (pair && queued) ? Math.min(PAIR_DEPTH, people.room(id) / size) : pair ? PAIR_DEPTH : 0.62;
      let anySeatActive = false;
      // Pass 1: advance each member's independent world position, turning speed, turning radius,
      // and ground distance walked (then gently separate free-walking companions on tight turns).
      for (let member = 0; member < tracked; member += 1) {
        let goalX = x;
        let goalY = y;
        let targetFace = facing;
        let constrained = Boolean(sitting || people.bridge[id]);
        let lockFace = Boolean(sitting);
        if (sitting) {
          const seat = people.seat[id] + member;
          goalX = seats[seat * 3];
          goalY = seats[seat * 3 + 1];
          targetFace = seats[seat * 3 + 2];
        } else if (operator) {
          // This post is fixed relative to a physical keyboard.
          constrained = true;
        } else if (atTill?.[member]) {
          // Leave the lead traveller facing the register or the next
          // customer. Companions turn in towards them as they settle.
          [goalX, goalY] = atTill[member];
          if (member) targetFace = Math.atan2(y - goalY, x - goalX);
        } else {
          const [aheadKnot, leftKnot] = KNOT_PLACES[member] ?? [-member * 0.4, 0];
          const ahead = abreast * (member < 2 ? 0 : family ? -.93 : -BRIDGE_ROW_DEPTH) + file * -member * depth + knot * aheadKnot;
          const leftFile = pair ? (member - 0.5) * 0.08 : member % 2 ? 0.18 : -0.08;
          const left = abreast * (member < 2 ? (member - (Math.min(size, 2) - 1) / 2) * side : (member - 2.5) * (family ? .68 : .55))
            + file * leftFile + knot * (pair ? member - 0.5 : leftKnot);
          targetFace = facing + knot * ((((mix(serial, 41 + member) % 100) / 100) - 0.5) * 0.9);
          goalX = x + c * ahead - s * left;
          goalY = y + s * ahead + c * left;
          if (lane) {
            const slot = lane.place(member, depth, size);
            slot.weight *= file;
            goalX += file * (slot.x - goalX);
            goalY += file * (slot.y - goalY);
            targetFace = slot.face;
          }
        }
        const place = row ? placeInClaimRow(row, member, size, x, y) : undefined;
        if (place) {
          goalX = place[0];
          goalY = place[1];
          constrained = true;
        }
        const corner = turn ? memberOnTurn(turn, member, size) : null;
        if (corner) {
          goalX = corner.x;
          goalY = corner.y;
          targetFace = corner.face;
          constrained = true;
          lockFace = true;
        }
        // Their place, where something stands in it or between it and the party's point: behind
        // the point instead, as in file, or as far towards the place as is clear.
        if (level && !place && !corner) {
          this.clearPlace(level, need, x, y, goalX, goalY, x - c * depth * member, y - s * depth * member);
          goalX = this.clearX;
          goalY = this.clearY;
        }
        const sp = this.seatPoses[member];
        const prevM = this.members.current(id, member, serial);
        const rejoinClear = !(walking && partySpeed < 0.25)
          && (!level || Boolean(place) || Boolean(corner) || this.clearPlace(level, need, x, y, goalX, goalY, x, y, pair));
        this.seatMoves.step(
          id, member, serial, this.time, fresh, Boolean(sitting), people.seat[id], this.fittings,
          prevM?.x ?? x, prevM?.y ?? y, prevM?.face ?? facing, goalX, goalY, targetFace,
          Math.max(partySpeed, people.speed[id]), rejoinClear, this.memberPoses, sp,
        );
        if (sp.active) {
          this.members.sync(id, member, serial, size, this.time, sp.x, sp.y, sp.face, sp.speed, sp.walking, this.memberPoses[member]);
          anySeatActive = true;
          continue;
        }
        this.members.step(
          {
            id,
            member,
            serial,
            size,
            fresh,
            now: this.time,
            goalX,
            goalY,
            targetFace,
            partyHeading: lane ? targetFace : facing,
            partySpeed,
            partyWalking: walking,
            segmentAge: Math.max(0, alpha * CONFIG.dt),
            abreast,
            file,
            constrained,
            lockFace,
          },
          this.memberPoses[member],
        );
      }
      if (anySeatActive && tracked >= 2) {
        this.seatMoves.separate(id, tracked, frameDt, this.seatPoses, this.memberPoses);
        for (let member = 0; member < tracked; member += 1) {
          this.members.put(id, member, this.memberPoses[member].x, this.memberPoses[member].y);
        }
      }
      if (!sitting && !anySeatActive && !people.bridge[id] && !row && tracked >= 2) {
        // Let them close up as they enter a narrow way. Otherwise the wider
        // steering gap can pin the outside walker against a wall.
        // A gap measured along a bend is longer than its chord. Enforcing
        // the straight-line gap here would push a sleeve through a post.
        const minimum = lane ? (size === 4 ? .54 : .65)
          : pair && (!narrow || file > 0.99) ? PAIR_DEPTH + file * (depth - PAIR_DEPTH) : undefined;
        this.members.separate(id, tracked, frameDt, this.memberPoses, minimum);
      }
      // Where they have come to, on the way to their places and nudged apart: kept out of what
      // stands on the floor all the same, each as far from the party's point as is clear.
      if (level && !row && !turn) {
        for (let member = 0; member < tracked; member += 1) {
          if (this.seatPoses[member].active) continue;
          const pose = this.memberPoses[member];
          if (this.clearPlace(level, need, x, y, pose.x, pose.y, x, y, pair)) continue;
          pose.x = this.clearX;
          pose.y = this.clearY;
          this.members.put(id, member, pose.x, pose.y);
        }
      }
      const load = queued && people.departureCases.has(id) ? this.counters?.checkinLoad?.(id) : undefined;
      if (load) for (let member=0;member<tracked;member++) approachScale(load,member,this.time,this.memberPoses[member]);
      // Resolve crossings after fitting all the parties, before sampling the
      // feet, hands and bags. Keep each service pose exactly on its fixture.
      const formation = this.walkingRoom.hold(tracked, this.memberPoses, this.seatPoses);
      if ((sitting || !anySeatActive) && !people.bridge[id] && !people.curb[id] && !row && !turn && people.role[id] !== ROLE.ramp) {
        const range2 = eye ? (eye.x - x) ** 2 + (eye.z + y) ** 2 + (eye.y - h - .9) ** 2
          : cameraDistance ** 2 + fx ** 2 + fy ** 2;
        const free = !sitting && people.act[id] === ACT.walk && walking && partySpeed > .1 && people.seat[id] < 0
          && !operator && !atTill && !checkout && !scan && !partyAct && !cases?.length && !people.readerWalk(id);
        this.walkingRoom.add(formation, serial, people.floor[id], people.obstacles?.[people.floor[id]], range2,
          free, dx / CONFIG.dt, dy / CONFIG.dt, !cases?.length && this.bags.available ? luggage : 0, h);
      }
      plans.push({ id, serial, fresh, x, y, h, fx, fy, facing, grade, size, sitting, queued, luggage, atTill,
        c, s, partySpeed, walking, running, partyAct, entered, door, open, cab, previous, turn, pass, cases, owned,
        load, operator, ringing, checkout, reach, collect, row, lane, depth, poses: formation.poses });
    }
    this.walkingRoom.resolve();
    for (const { id, serial, fresh, x, y, h, fx, fy, facing, grade, size, sitting, queued, luggage, atTill,
      c, s, partySpeed, walking, running, partyAct, entered, door, open, cab, previous, turn, pass, cases, owned,
      load, operator, ringing, checkout, reach, collect, row, lane, depth, poses } of plans) {
      // Pass 2: draw each member with their own async walk/idle cycle, gait cadence, posture and luggage.
      for (let member = 0; member < size; member += 1) {
        const pose = poses[Math.min(member, MAX_PARTY_MEMBERS - 1)];
        const seatBlend = pose.active ? pose.blend : sitting ? 1 : 0;
        const memberSeated = seatBlend >= 0.5;
        const seatIndex = pose.active ? this.seatMoves.seatOf(id, member, serial) : sitting ? people.seat[id] + member : -1;
        const onGateSeat = Boolean(seatIndex >= 0 && !people.bridge[id] && !owned?.length && !pass &&
          people.role[id] === ROLE.passenger && this.atGate(seatIndex));
        const atGate = memberSeated && onGateSeat;
        // Use the eye position, including its height on the upper floor.
        // Spread the boundary by identity so a row doesn't all change at once.
        const radius = 19 + 6 * mix(serial, 47 + member) / 2 ** 32;
        // Keep a working group on the same articulated hands for the
        // entire exchange. The simplified forearm extends through the
        // pull bar and would change the grip during a camera orbit.
        const portrait = !!load || (eye && (eye.x - pose.x) ** 2 + (eye.z + pose.y) ** 2 +
          (eye.y - h - .9) ** 2 < radius * radius);
        const crowd = this.crowdOf(people, id, member, atGate, portrait);
        const acting = member > 0 && people.doing[id] === DOING.pay ? undefined
          : !member && collect ? ACT_CLIP[DOING.pay] : partyAct;
        if (!crowd) continue;
        const outfit = this.outfit(people.wardrobe(id), member);
        const tall = 0.94 + (mix(people.wardrobe(id), 31 + member) % 120) / 1000;
        const bodyScale = member >= 2 && size >= 3 ? 1 : tall;
        const place = row ? placeInClaimRow(row, member, size, x, y) : undefined;
        const corner = turn ? memberOnTurn(turn, member, size) : null;
        if (corner?.inside) continue;
        const reading = !member && pass && crowd.model.info.poses?.showPass ? pass : undefined;
        const mx = reading?.x ?? corner?.x ?? pose.x;
        const my = reading?.y ?? corner?.y ?? pose.y;
        let face = reading?.face ?? corner?.face ?? pose.face;
        const memberWalking = !memberSeated && !reading && (pose.walking || (pose.rejoining && walking));
        // A bag of their own, as many members as the party has bags: a checked case until bag drop,
        // then a cabin bag; none while the claim draws cases they have taken off a belt, in their
        // hands or set down for customs.
        const receipts=people.departureCases.get(id);
        const paired=receipts && receipts.length>size;
        const slot = load ? loadingIndex(load,member,this.time) : member+(member&&paired?1:0);
        const checked = receipts?.[slot];
        const carrying = !load || checked===undefined || heldDuringLoad(load,member,slot,this.time);
        const key = checked ?? carryOnKey(serial, member);
        const style = carrying && !cases?.length && this.bags.available && member < luggage
          ? checked !== undefined ? checkedStyle(key) : personalStyle(key, people.role[id] === ROLE.crew) : undefined;
        const tow = lane?.places[member];
        if (tow) tow.compact = key < 0;
        /** The clip they are drawn in with their bag in hand, where their model has it; else `bare`. */
        const held = (bare: string, walk: boolean, run: boolean) => {
          const clip = style === undefined ? undefined : travelClip(this.models, style, checked !== undefined, walk, run);
          return clip && crowd.model.info.poses?.[clip] ? clip : bare;
        };
        const gateBagModel = onGateSeat && style !== undefined && key < 0 ? travelModel(this.models, style, key) : undefined;
        const parked = atGate ? gateBagModel : undefined;
        let frame: number;
        let fitted = false;
        let cycle = 0;
        let gaitClip = '';
        let gaitPhase = 0;
        if (reading && reading.phase >= 0) {
          frame = passFrame(crowd.model, bodyScale, reading.phase);
          fitted = true;
        } else if (atGate) {
          frame = cabinSit(crowd.model, bodyScale) + (parked ? crowd.pose('sitRoller')[0] : 0);
        } else if (memberSeated) {
          frame = this.cafeCups?.pose(people, id, member, crowd.model, bodyScale, this.time) ?? crowd.pose('sit')[0];
        } else if (memberWalking) {
          // Each member's walk/run cycle is timed to THEIR OWN ground distance covered and personal
          // stride-length factor so companions walk asynchronously with slightly different gaits.
          const memberRunning = running && (size === 1 || pose.speed > RUNNING * 0.85) && crowd.pose('run')[1] > 1;
          const led = acting?.[2] !== undefined && crowd.model.info.poses?.[acting[2]] ? acting[2] : undefined;
          const clip = led ?? held(memberRunning ? 'run' : 'walk', true, memberRunning);
          const runs = clip === 'run' || clip === 'pullRightRun';
          const [first, count] = crowd.pose(clip);
          const stride = ((runs ? crowd.model.info.runStride : crowd.model.info.stride) ?? STRIDE) * bodyScale * pose.traits.gaitStride;
          const gait = people.bridge[id] ? people.strideFromDoor(id, member, alpha) : pose.walked;
          cycle = (((gait / stride + pose.traits.phaseOffset) % 1) + 1) % 1;
          frame = first + (Math.floor(cycle * count) % count);
          gaitClip = clip;
          gaitPhase = cycle;
        } else if (acting && crowd.model.info.poses?.[acting[0]]) {
          // At what they are doing with their hands, played through over its own time.
          const [first, count] = crowd.pose(acting[0]);
          // A single reach and withdrawal when the customer pays. Cashiers
          // work at different rhythms and are not synchronised to the clock.
          const period = acting[1];
          const phase = collect && checkout ? 1 - (checkout.due - this.time) / period
            : people.doing[id] === DOING.pay ? Math.max(0, 1 - (people.doingUntil[id] - this.time) / period)
            : this.time / period + (people.doing[id] === DOING.ring ? pose.traits.idleOffset : 0);
          frame = first + (Math.floor((((phase % 1) + 1) % 1) * count) % count);
          if (checkout && !member && (ringing || collect || people.doing[id] === DOING.pay)) {
            const next = registerMotion(crowd.model, checkout.site, ringing ? 'ring' : checkout.method, phase, bodyScale, frame);
            fitted = next !== frame;
            if (fitted) face = checkout.site.facing + (ringing ? 0 : Math.PI);
            frame = next;
          }
        } else {
          // Each standing person breathes and shifts weight at their own idle tempo and phase.
          gaitClip = held('idle', false, false);
          const [first, count] = crowd.pose(gaitClip);
          const idlePeriod = IDLE_SECONDS * pose.traits.idleRate;
          gaitPhase = this.time / idlePeriod + pose.traits.idleOffset;
          frame = first + (Math.floor((((gaitPhase % 1) + 1) % 1) * count) % count);
        }
        const feet = corner?.feet ?? h + grade * ((mx - x) * c + (my - y) * s);
        const standH = member >= 2 && size >= 3 ? 1.25 : 1.72 * tall;
        const seatH = member >= 2 && size >= 3 ? SEATED_CHILD : SEATED_ADULT * tall;
        const smoothBlend = seatBlend * seatBlend * (3 - 2 * seatBlend);
        const personH = standH + (seatH - standH) * smoothBlend;
        const backInFile = bridgeOffset(member, luggage);
        const gain = bridgeGain(people, id, alpha, backInFile);
        const hall = people.curb[id] || people.role[id] === ROLE.ramp ? 0 : 1 - gain;
        if (owned?.length && this.checked.draw(owned, member, crowd, this.fittings, this.time, x, y, feet, row ? facing : face, size, memberWalking,
          bodyScale, pose.walked / pose.traits.gaitStride + pose.traits.phaseOffset * STRIDE, outfit, place ?? (size >= 2 ? [mx, my] : undefined),
          (ax, ay, ah) => this.recordPerson(serial, member, ax, ay, ah, personH),
          (bid, bx, by, bh) => this.recordBag(bid, bx, by, bh), hall)) continue;
        // An open cabin takes over at the sill. At other gates, let
        // each owner and case finish their last interpolated step.
        // Pinning the first to the sill puts them in the next stride.
        const person = previous < backInFile - 0.0001;
        const roller = style !== undefined && previous < backInFile + (open ? 0 : TRAILING_BAG) - 0.0001;
        if ((open || cab) && (person || roller)) {
          const gait = people.strideFromDoor(id, member, alpha);
          const distance = people.bridge[id] === BRIDGE_FLOW.arriving ? -gait : gait;
          const look = { walker: crowd, seed: this.crowdDefs.get(crowd.model.info.id)!.seed,
            outfit, size: bodyScale, child: crowd.model.info.id === CHILD };
          const outside = cab ? { crowd: this.bridgeWalkers, length: cab, tail: !person } : undefined;
          // Without a receiving cabin the walk ends at the threshold.
          const stop = !door?.admitted && person && entered >= backInFile - 0.0001 ? door : undefined;
          const px = stop?.x ?? mx, py = stop?.y ?? my, ph = stop?.height ?? feet;
          if (this.cabin.crossing(look, frame, style, key, px, py, ph,
            face, distance, gait, pose.traits.phaseOffset, memberWalking, size > 1,
            (bid, bx, by, bh) => this.recordBag(bid, bx, by, bh), outside)) {
            if (person) this.recordPerson(serial, member, px, py, ph, personH);
            continue;
          }
        }
        let gaitModel: Model | undefined, gaitFrame = frame;
        if (person) {
          const at = entered >= backInFile - 0.0001 ? door : undefined;
          const px = at?.x ?? mx, py = at?.y ?? my, ph = at?.height ?? feet;
          // Subtle personal torso posture and stride rhythm for free-handed walkers (kept 0 with
          // bags or on jet bridges so every luggage handle grip and doorway ray stays exact).
          const freeHanded = !memberSeated && !load && !operator && !fitted && !people.bridge[id] && style === undefined && !owned?.length;
          const hipPitch = freeHanded
            ? (memberWalking ? pose.traits.gaitLean + pose.traits.gaitBob * Math.sin(cycle * Math.PI * 4) : pose.traits.gaitLean * 0.5)
            : 0;
          const hipHeight = freeHanded ? 0.92 * bodyScale : 0;
          if (gaitClip && !reading && !acting && !people.bridge[id] && !people.curb[id]
            && !owned?.length && (!pose.active || (pose.rejoining && !seatBlend)) && !at && crowd instanceof WalkingCrowd) {
            // Follow the real eye position on a low pass. Blend back to the
            // shared clip between 25 m and 38 m from the camera.
            const range2 = eye ? (eye.x - px) ** 2 + (eye.z + py) ** 2 + (eye.y - ph - .9) ** 2
              : cameraDistance ** 2 + fx ** 2 + fy ** 2;
            // A second case or a transfer needs a live hand at every
            // range in this pass. The shared clip cannot move the bag.
            const working=load || paired;
            if (working || range2 < 38 * 38) {
              const weight = working ? 1 : ease((38 - Math.sqrt(range2)) / 13);
              // Leave room for the feet when a short queue advances.
              // The outside walker also checks their pace on a bend.
              const stride = tow ? Math.max(.5, Math.min(.78, 1.5 * (depth - .32)) * (1 - .24 * tow.corner)) : .78;
              gaitModel = crowd.gait({
                key: carryOnKey(serial, member), time: this.time, x: px, y: py, face, size: bodyScale,
                clip: gaitClip, phase: gaitPhase, stride: pose.traits.gaitStride * (queued ? stride : 1),
                style, tow,
                speed: !load && size === 1 && !pose.adjusted ? partySpeed : pose.speed,
                walking: memberWalking, running: gaitClip === 'run' || gaitClip === 'pullRightRun',
              }, frame, weight, operator);
              if (gaitModel) gaitFrame = crowd.count;
            }
          }
          crowd.add(px, py, ph, face, frame, outfit, bodyScale, hipPitch, hipHeight, 0, gain, people.bridge[id] ? grade : 0, hall);
          if (reading && reading.phase >= 0) this.passes.present(crowd.model, frame, bodyScale, px, py, ph, face);
          if (checkout && atTill && !member && this.time >= checkout.tender) {
            const { method, site, tender, due } = checkout;
            const inserted = method === 'chip' && this.time >= tender + reach / 2 && this.time < due - reach / 2;
            const item = inserted ? registerMotion(crowd.model, site, method, 0.5, bodyScale, -1) : frame;
            if (inserted || (fitted && (method !== 'cash' || this.time <= tender + reach / 2))) {
              this.payments.present(crowd.model, item, bodyScale, method === 'cash', site.customer[0], site.customer[1],
                ph, site.facing + Math.PI);
            }
          }
          this.recordPerson(serial, member, px, py, ph, personH);
        }
        if(!member && paired && luggage && this.lift && gaitModel && !cases?.length &&
          this.lift.spare(receipts[1],load,this.time,feet,gaitModel,gaitFrame,mx,my,face,bodyScale,memberWalking)) {
          const {matrix,centre}=this.lift;
          this.bags.add(receipts[1],matrix,checkedStyle(receipts[1]),0,1,gain,1,hall);
          this.recordBag(receipts[1],centre.x,-centre.z,centre.y);
        }
        if (gaitModel && load && checked!==undefined) {
          this.lift?.gather(gaitModel,gaitFrame,load,slot,member,this.time);
        }
        if (!roller && gaitModel && load && checked!==undefined) {
          // The person releases the load before straightening. During
          // acceptance only the scale should submit this receipt.
          this.lift?.fit(load,slot,this.time,feet,this.bagTargetMatrix,gaitModel,gaitFrame,mx,my,face,bodyScale,member);
        }
        if (roller) {
          const fc = Math.cos(face);
          const fs = Math.sin(face);
          const back = memberWalking || people.bridge[id] ? TRAILING_BAG : -0.05;
          const right = turn ? 0 : memberWalking ? 0.3 : 0.42;
          const bx = mx - fc * back + fs * right;
          const by = my - fs * back - fc * right;
          const at = entered >= backInFile + TRAILING_BAG - 0.0001 ? door : undefined;
          let targetBag: THREE.Matrix4;
          if (gateBagModel && seatBlend >= 1) {
            targetBag = parkRoller(this.bagTargetMatrix, gateBagModel, mx, my, feet, face);
          } else if (gateBagModel && seatBlend > 0) {
            const standCrowd = this.crowdOf(people, id, member, false, portrait) ?? crowd;
            const standFrame = standCrowd.pose(held('idle', false, false))[0];
            placeTravelBag(this.bagWalkMatrix, this.models, style, standCrowd.model, standFrame, bodyScale,
              mx, my, feet, face, mx + fs * 0.42 + fc * 0.05, my - fc * 0.42 + fs * 0.05, feet, false, false, key);
            parkRoller(this.bagParkMatrix, gateBagModel, mx, my, feet, face);
            targetBag = blendBagMatrix(this.bagTargetMatrix, this.bagWalkMatrix, this.bagParkMatrix, seatBlend);
          } else {
            targetBag = placeTravelBag(this.bagTargetMatrix, this.models, style, gaitModel ?? crowd.model, gaitFrame, bodyScale,
              at?.x ?? mx, at?.y ?? my, feet, face, at?.x ?? bx, at?.y ?? by, at?.height ?? feet - grade * back, memberWalking, memberSeated || acting !== undefined, key, tow, pose.sidestep, true);
          }
          if (load && checked!==undefined && this.lift?.fit(load,slot,this.time,feet,targetBag,gaitModel,gaitFrame,mx,my,face,bodyScale,member)) {
            const {matrix,closed,centre}=this.lift;
            this.bags.add(key,matrix,style,closed,1,gain,1,hall);
            this.recordBag(key,centre.x,-centre.z,centre.y);
            continue;
          }
          const matrix = this.seatMoves.smoothBag(id, member, serial, this.time, fresh, pose.active && !at, targetBag, this.matrix);
          this.bags.add(key, matrix, style, 0, 1, gain, 1, hall);
          if (gaitModel && !pose.active) this.rollerShadows.add(travelModel(this.models, style, key,true), matrix, feet - grade * back);
          const e = matrix.elements;
          this.recordBag(key, e[12], -e[14], e[13] + 0.3);
        }
      }
    }
  }

  /**
   * Of a party's cases taken off the belts, those still in its hands: any customs has it set down,
   * on the X-ray's belt or a bench in the secondary room, are laid there instead, on the floor the
   * party stands on, `ground` metres up.
   */
  private inHand(id: number, owned: readonly PassengerCase[] | undefined, ground: number): readonly PassengerCase[] | undefined {
    const inspection = owned?.length ? this.claims?.inspectionOf?.(id) ?? null : null;
    if (!owned || !inspection || inspection.station < 0) return owned;
    const order = [...owned].sort((a, b) => a.reachAt - b.reachAt || a.id - b.id);
    const down = setDown(order.length, inspection, this.fittings?.customsExits.find((e) => e.room === inspection.room), ground, this.time);
    if (!down.some(Boolean)) return owned;
    const kept: PassengerCase[] = [];
    order.forEach((c, b) => {
      const at = down[b];
      if (at) this.checked.lay(c.id, at, (bid, bx, by, bh) => this.recordBag(bid, bx, by, bh));
      else kept.push(c);
    });
    return kept;
  }

  // Far figures, unlike close characters, cast no shadows. Keep the
  // full bridge turn, the followed party and both ends of a bench move.
  // Leave a buffer for a family spreading out, turning or towing luggage,
  // including an approach to a bench from up to 4.2 metres away.
  private outOfView(people:People,id:number,x:number,y:number,h:number,tracked?:number):boolean {
    if (people.serial[id]===tracked || people.bridge[id] || this.cabin.bridge.has(id)) return false;
    const size=Math.max(1,people.size[id]);
    if (this.space.containsCamera(x,y,h+1,10+1.5*size)) return false;
    const seat=people.seat[id], positions=this.fittings?.seats;
    if (seat>=0 && positions) for (let k=0; k<size; k++) {
      const i=3*(seat+k);
      if (i+2>=positions.length || this.space.containsCamera(positions[i],positions[i+1],h+1,7)) return false;
    }
    return true;
  }

  private drawFar(people: People, alpha: number, show: boolean, clip:boolean,tracked?:number): void {
    const seats = this.fittings?.seats;
    this.farBags.begin();
    let count = 0;
    if (show) {
      let matrices = this.bodies.instanceMatrix.array as Float32Array;
      for (let id = 0; id < people.high && count < this.capacity; id += 1) {
        if (!people.alive[id] || people.act[id] === ACT.away || this.drawnNear[id] || !this.shown(people, id)) continue;
        const x = people.px[id] + (people.x[id] - people.px[id]) * alpha;
        const y = people.py[id] + (people.y[id] - people.py[id]) * alpha;
        if (this.leftOut(people, id, x, y, alpha)) continue;
        const h = people.ph[id] + (people.h[id] - people.ph[id]) * alpha;
        if (clip && this.outOfView(people,id,x,y,h,tracked)) continue;
        // Face the way they are moving; standing people face the way the simulation turns them.
        const dx = people.x[id] - people.px[id];
        const dy = people.y[id] - people.py[id];
        const walking = dx * dx + dy * dy > 0.0004;
        const heading = walking ? Math.atan2(dy, dx) : people.facing[id];
        const c = Math.cos(heading);
        const s = Math.sin(heading);
        const size = Math.max(1, people.size[id]);
        const luggage = this.claims?.thingsOnBelt?.(id, this.time) ? 0 : Math.max(people.cabinLuggage[id],people.luggage[id]);
        const receipts = people.departureCases.get(id);
        const load = receipts ? this.counters?.checkinLoad?.(id) : undefined;
        const sitting = people.pose[id] === POSE.sitting && people.seat[id] >= 0 && seats;
        const bridge = people.bridge[id];
        const entered = bridge ? people.pastSill(id, x, y) : -Infinity;
        const door = bridge ? people.boardingDoor(id) : undefined;
        const previous = this.cabin.bridge.has(id) ? entered : door ? people.pastSill(id, people.px[id], people.py[id]) : -Infinity;
        const turn = turningParty(people, id, x, y, alpha);
        const scan = people.boardingScan(id);
        const pass = scan && presentPass(scan, size, this.time, heading);
        const grade = (bridge || people.curb[id]) && walking ? (people.h[id] - people.ph[id]) / Math.hypot(dx, dy) : 0;
        const cases = this.claims?.passengerCases(id, this.time);
        const owned = this.inHand(id, cases, people.h[id]);
        const atTill = !walking && !sitting && people.role[id] === ROLE.passenger ? this.counters?.counterParty(id, people.serial[id]) : undefined;
        if (owned?.length) this.walkDistance(id, people.serial[id], x, y);
        const row = people.pose[id]!==POSE.sitting && people.act[id]!==ACT.queued && people.act[id]!==ACT.served && !people.curb[id] &&
          people.role[id]===ROLE.passenger && people.floor[id]===FLOOR.arrivals
          ? this.claimRows.at(this.fittings,people.claimAisles,id,people.serial[id],size,x,y,heading) : undefined;
        const serialFar = people.serial[id];
        const speedFar = Math.max(people.speed[id], walking ? Math.hypot(dx, dy) / CONFIG.dt : 0);
        for (let member = 0; member < size && count < this.capacity; member += 1) {
          // On a bridge even a large party stays within the tunnel, at most two abreast.
          const across = bridge ? (member % 2 - (Math.min(size, 2) - 1) / 2) * 0.62 : (member - (size - 1) / 2) * 0.55;
          const back = bridge ? Math.floor(member / 2) * BRIDGE_ROW_DEPTH : (member % 2) * 0.35;
          const backInFile = bridgeOffset(member, luggage);
          const gain = bridgeGain(people, id, alpha, backInFile);
          const hall = people.curb[id] || people.role[id] === ROLE.ramp ? 0 : 1 - gain;
          const trailing = this.cabin.bridge.has(id) ? 0 : TRAILING_BAG;
          const paired=receipts && receipts.length>size;
          const slot = load ? loadingIndex(load,member,this.time) : member+(member&&paired?1:0);
          const carrying = !load || receipts?.[slot]===undefined || heldDuringLoad(load,member,slot,this.time);
          const hasBag = carrying && !cases?.length && member < luggage && this.farBags.available && previous < backInFile+trailing-.0001;
          if (previous >= backInFile - 0.0001 && !hasBag) continue;
          const at = entered >= backInFile - 0.0001 ? door : undefined;
          const corner = turn ? memberOnTurn(turn, member, size) : null;
          if (corner?.inside) continue;
          const place = row ? placeInClaimRow(row,member,size,x,y,!owned?.length)
            : owned?.length ? carryingPlace(member,size,x,y,heading,dx*dx+dy*dy>0.0004) : undefined;
          const spot = atTill?.[member];
          const reading = member ? undefined : pass;
          const baseX = reading?.x ?? corner?.x ?? place?.[0] ?? spot?.[0] ?? x - s * across - c * back;
          const baseY = reading?.y ?? corner?.y ?? place?.[1] ?? spot?.[1] ?? y + c * across - s * back;
          const baseFace = member && spot ? Math.atan2(y - baseY, x - baseX) : reading?.face ?? corner?.face ?? heading;
          const sp = this.seatPoses[Math.min(member, MAX_PARTY_MEMBERS - 1)];
          this.seatMoves.step(id, member, serialFar, this.time, false, Boolean(sitting), people.seat[id], this.fittings, baseX, baseY, baseFace, baseX, baseY, baseFace, speedFar, true, this.farPoses, sp);
          const farBlend = sp.active ? sp.blend : sitting ? 1 : 0;
          const seatIdx = sp.active ? this.seatMoves.seatOf(id, member, serialFar) : sitting ? people.seat[id] + member : -1;
          const footX = sp.active ? sp.x : sitting ? seats[seatIdx * 3] : baseX;
          const footY = sp.active ? sp.y : sitting ? seats[seatIdx * 3 + 1] : baseY;
          if (member < MAX_PARTY_MEMBERS) {
            this.farPoses[member].x = footX;
            this.farPoses[member].y = footY;
          }
          const feet = corner?.feet ?? h - grade * back;
          const face = sp.active ? sp.face : sitting ? seats[seatIdx * 3 + 2] : baseFace;
          const faceCos = sp.active || reading || corner || sitting || spot ? Math.cos(face) : c, faceSin = sp.active || reading || corner || sitting || spot ? Math.sin(face) : s;
          if (!member && paired && luggage && !cases?.length && this.farBags.available &&
              (!load || this.lift?.waiting(load,this.time))) {
            const key=receipts[1];
            const spare=placement(this.bagTargetMatrix,footX-faceCos*.25-faceSin*.42,footY-faceSin*.25+faceCos*.42,feet,face);
            this.farBags.add(key,spare,checkedStyle(key),0,1,gain,1,hall);
            this.recordBag(key,spare.elements[12],-spare.elements[14],feet+.3);
          }
          if (hasBag) {
            const farWalking = (walking && (!sp.active || sp.rejoining)) || Boolean(bridge);
            const trail = farWalking ? TRAILING_BAG : -.05;
            const right = turn ? 0 : farWalking ? 0.30 : 0.42;
            const sill = entered >= backInFile + TRAILING_BAG - .0001 ? door : undefined;
            const bx = sill?.x ?? footX-faceCos*trail+faceSin*right;
            const by = sill?.y ?? footY-faceSin*trail-faceCos*right;
            const bh = sill?.height ?? feet-grade*trail;
            const key = receipts?.[slot] ?? carryOnKey(serialFar, member);
            const style = receipts?.[slot]!==undefined ? checkedStyle(key) : personalStyle(key,people.role[id]===ROLE.crew);
            const gateBag = seatIdx >= 0 && !bridge && !owned?.length && !pass && people.role[id] === ROLE.passenger &&
              key < 0 && this.atGate(seatIdx) ? travelModel(this.models, style, key) : undefined;
            let targetBag: THREE.Matrix4;
            if (gateBag && farBlend >= 1) {
              targetBag = parkRoller(this.bagTargetMatrix, gateBag, footX, footY, feet, face);
            } else if (gateBag && farBlend > 0) {
              placement(this.bagWalkMatrix, bx, by, bh, face);
              parkRoller(this.bagParkMatrix, gateBag, footX, footY, feet, face);
              targetBag = blendBagMatrix(this.bagTargetMatrix, this.bagWalkMatrix, this.bagParkMatrix, farBlend);
            } else {
              targetBag = placement(this.bagTargetMatrix, bx, by, bh, face);
            }
            const matrix = this.seatMoves.smoothBag(id, member, serialFar, this.time, false, sp.active && !sill, targetBag, this.matrix);
            this.farBags.add(key, matrix, style, 0, 1, gain, 1, hall);
            this.recordBag(key, matrix.elements[12], -matrix.elements[14], matrix.elements[13] + 0.3);
          }
          if (previous >= backInFile - .0001) continue;
          const mx=at?.x ?? footX, my=at?.y ?? footY;
          const mh = at?.height ?? feet;
          const child = member > 1 && size > 2;
          const standFar = child ? 1.25 : 1.72;
          const seatFar = child ? SEATED_CHILD : SEATED_ADULT;
          const smoothFar = farBlend * farBlend * (3 - 2 * farBlend);
          const farHeight = standFar + (seatFar - standFar) * smoothFar;
          if (owned?.length) {
            const tall=member>=2 && size>=3 ? 1 : 0.94+(mix(people.wardrobe(id),31+member)%120)/1000;
            const walked=this.walked[id];
            if (this.checked.draw(owned,member,this.crowdOf(people,id,member),this.fittings,this.time,x,y,h,heading,size,dx*dx+dy*dy>0.0004,tall,walked,
              this.outfit(people.wardrobe(id), member),place,
              (ax, ay, ah) => this.recordPerson(people.serial[id], member, ax, ay, ah, farHeight),
              (bid, bx, by, bh) => this.recordBag(bid, bx, by, bh), hall)) continue;
          }
          this.recordPerson(people.serial[id], member, mx, my, mh, farHeight);
          if (count >= this.farCap) {
            this.growFar(count + 1);
            matrices = this.bodies.instanceMatrix.array as Float32Array;
          }
          this.farLevels.setXY(count, gain, hall);
          const o = count * 16;
          matrices[o] = faceCos;
          matrices[o + 1] = 0;
          matrices[o + 2] = -faceSin;
          matrices[o + 3] = 0;
          matrices[o + 4] = 0;
          matrices[o + 5] = farBlend > 0 ? farHeight / 1.74 : child ? 0.72 : 1;
          matrices[o + 6] = 0;
          matrices[o + 7] = 0;
          matrices[o + 8] = faceSin;
          matrices[o + 9] = 0;
          matrices[o + 10] = faceCos;
          matrices[o + 11] = 0;
          matrices[o + 12] = mx;
          matrices[o + 13] = at?.height ?? feet;
          matrices[o + 14] = -my;
          matrices[o + 15] = 1;
          // Keep the two tints while an individual stays in the same draw slot.
          // When the packed list shifts, check the full party and member key.
          const serial = people.serial[id];
          const key = serial * MAX_PARTY_MEMBERS + member + 1;
          const passenger = people.role[id] === ROLE.passenger;
          if (!passenger || this.farPerson[count] !== key) {
            const cast = passenger ? this.travellerId(people.wardrobe(id), member) : undefined;
            const colours = cast && this.distant.get(cast);
            if (colours) {
              const row = this.outfit(people.wardrobe(id), member);
              this.bodies.setColorAt(count, colours.coat[row]);
              this.heads.setColorAt(count, colours.head[row]);
              this.farPerson[count] = key;
            } else {
              const tint = passenger ? (people.colour[id] + member * 3) % this.palette.length : people.colour[id];
              this.bodies.setColorAt(count, this.palette[tint]);
              this.heads.setColorAt(count, this.skin[(serial * 7 + member) % this.skin.length]);
              this.farPerson[count] = 0;
            }
          }
          count += 1;
        }
      }
    }
    this.farBags.end();
    this.bodies.count = count;
    this.heads.count = count;
    uploadInstances(this.bodies.instanceMatrix, count);
    uploadInstances(this.farLevels, count);
    uploadInstances(this.bodies.instanceColor, count);
    uploadInstances(this.heads.instanceColor, count);
  }
}
