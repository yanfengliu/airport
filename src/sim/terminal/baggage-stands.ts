import { claimSeparation, type ClaimPosition } from './claim-clearance.ts';
import { claimBeltPoint, claimPickupSpot } from '../../shared/claim-belt.ts';
import { type Fittings, InnerWalls } from './fittings.ts';
import { People } from './people.ts';
import { FLOOR, type TerminalPlan } from './plan.ts';

export interface ClaimStance extends ClaimPosition { phase:number; waitCell:number; waitPoint:number; touchPoint:number }

/** Use the existing surveyed waiting strip and approach the near edge from outside.
 * Curved/end sections are omitted when a straight section is available. */
export function claimStances(fittings: Fittings, plan: TerminalPlan, people: People, walls: InnerWalls): ClaimStance[][] {
  return fittings.carousels.map((carousel, i) => {
    const spots = fittings.claimSpots[i] ?? [], grid = plan.grids[FLOOR.arrivals];
    const stances: ClaimStance[] = [];
    for (let k = 0; k < 100; k++) {
      const phase = (k + 0.5) / 100, [x,y,face] = claimPickupSpot(carousel, phase);
      const before = claimBeltPoint(carousel, phase - 0.018)[2], after = claimBeltPoint(carousel, phase + 0.018)[2];
      if (Math.cos(after - before) < 0.999 || grid.cellAt(x,y) < 0 || walls.across(FLOOR.arrivals,x,y,face,0.20,0.20)) continue;
      let best = -1, distance = Infinity;
      for (let j = 0; j < spots.length; j += 3) {
        const dx = spots[j] - x, dy = spots[j+1] - y, d = Math.hypot(dx,dy);
        if (grid.cellAt(spots[j],spots[j+1]) < 0 || d >= distance || d > 3 || dx*Math.cos(face) + dy*Math.sin(face) > -0.2) continue;
        if (walls.across(FLOOR.arrivals,x+dx/2,y+dy/2,Math.atan2(dy,dx),d/2,0.18)) continue;
        best = j; distance = d;
      }
      if (best < 0) continue;
      const waitCell=plan.claimAisles.approachCell(grid,spots[best],spots[best+1]);
      if (waitCell<0) continue;
      const waitPoint = people.addPoint(spots[best],spots[best+1],face);
      stances.push({x,y,phase,waitCell,waitPoint,touchPoint:people.addPoint(x,y,face),
        approach:{x:spots[best],y:spots[best+1]},entry:{x:grid.cx[waitCell],y:grid.cy[waitCell]}});
    }
    return stances;
  });
}

export interface WaitingSpot { x:number; y:number; point:number; cell:number }
const MAX_PARTY_RADIUS = 1.05;
/** Keep regular pickup aisles open around the moving belt even when every waiting position is occupied. */
export function waitingStrip(fronts: ClaimStance[], candidates: WaitingSpot[]): WaitingSpot[] {
  const bays: ClaimStance[] = [];
  for (const front of fronts) {
    if (bays.every(bay => Math.hypot(front.x-bay.x, front.y-bay.y) >= 6)) bays.push(front);
  }
  return candidates.filter(spot => bays.every(bay => claimSeparation(spot,bay) >= (2*MAX_PARTY_RADIUS)**2));
}

interface Reserved { spot:ClaimPosition; x:number; y:number; radius:number; person:number; party:number; leaving:boolean }

/** Front and waiting strips share one occupancy test. The previous position stays
 * reserved as its owner walks away, protecting both sides of a handover. */
export class ClaimLine {
  private readonly occupied: Reserved[] = [];
  private readonly nearby = new Map<ClaimPosition, {owner:Reserved; distance:number}[]>();
  private readonly neighbours = new Map<ClaimPosition, {spot:ClaimPosition; distance:number}[]>();
  readonly waits: WaitingSpot[];
  readonly fronts: ClaimStance[];

  /** A small hall may only have room for its existing waiting strip. Keep several
   * of those positions available for owners whose bags are already circulating. */
  static inHall(fronts:ClaimStance[], waits:WaitingSpot[], receiving:WaitingSpot[]):ClaimLine {
    if (receiving.length) return new ClaimLine(fronts,waits,receiving);
    const readyOnly:WaitingSpot[]=[];
    for (const spot of waits) {
      if (readyOnly.every(other=>Math.hypot(spot.x-other.x,spot.y-other.y)>=6)) readyOnly.push(spot);
      if (readyOnly.length===4) break;
    }
    const ordinary=waits.filter(spot=>readyOnly.every(other=>claimSeparation(spot,other)>=(2*MAX_PARTY_RADIUS)**2));
    return new ClaimLine(fronts,ordinary,readyOnly);
  }
  /** Owners with a circulating case may approach through the public hall even if the near strip is full. */
  readonly readyWaits: WaitingSpot[];

  constructor(fronts: ClaimStance[], waits: WaitingSpot[], receiving: WaitingSpot[] = []) {
    this.fronts = fronts;
    this.waits = waits;
    this.readyWaits = [...waits, ...receiving];
    for (const spot of [...fronts, ...this.readyWaits]) this.nearby.set(spot, []);
  }

  private occupy(reservation: Reserved): void {
    this.occupied.push(reservation);
    const reach = (reservation.radius + MAX_PARTY_RADIUS) ** 2;
    let list=this.neighbours.get(reservation.spot);
    if (!list) {
      list=[];
      for (const spot of this.nearby.keys()) {
        const distance=claimSeparation(spot,reservation.spot);
        if (distance<(2*MAX_PARTY_RADIUS)**2) list.push({spot,distance});
      }
      if (this.nearby.has(reservation.spot)) this.neighbours.set(reservation.spot,list);
    }
    for (const entry of list) {
      if (entry.distance<reach) this.nearby.get(entry.spot)!.push({owner:reservation,distance:entry.distance});
    }
  }

  private vacate(index: number): void {
    const [released] = this.occupied.splice(index, 1);
    for (const neighbours of this.nearby.values()) {
      const position = neighbours.findIndex(entry=>entry.owner===released);
      if (position !== -1) neighbours.splice(position, 1);
    }
  }

  reserve<T extends {x:number; y:number}>(options: T[], party:number, person:number, size:number, x:number, y:number, maxDistance = Infinity): T | undefined {
    const radius = size === 1 ? 0.39 : size === 2 ? 0.87 : MAX_PARTY_RADIUS;
    let chosen: T | undefined, distance = maxDistance * maxDistance;
    for (const p of options) {
      const d = (p.x-x)**2 + (p.y-y)**2;
      if (d >= distance) continue;
      const neighbours=this.nearby.get(p);
      const blocked=neighbours
        ? neighbours.some(n=>n.owner.party!==party && n.distance<(n.owner.radius+radius)**2)
        : this.occupied.some(other=>other.party!==party && claimSeparation(p,other.spot)<(other.radius+radius)**2);
      if (blocked) continue;
      chosen = p; distance = d;
    }
    if (chosen) {
      const existing = this.occupied.find(p => p.party === party && !p.leaving);
      if (existing && existing.x === chosen.x && existing.y === chosen.y) return chosen;
      if (existing) existing.leaving = true;
      this.occupy({party,person,spot:chosen,x:chosen.x,y:chosen.y,radius,leaving:false});
    }
    return chosen;
  }

  owns(party:number, x:number, y:number): boolean {
    return this.occupied.some(p=>p.party===party && !p.leaving && p.x===x && p.y===y);
  }

  leave(party:number): void {
    for (const p of this.occupied) if (p.party===party) p.leaving=true;
  }

  clearVacated(people: Pick<People,'alive'|'serial'|'x'|'y'>): void {
    for (let i=this.occupied.length-1;i>=0;i--) {
      const p=this.occupied[i], id=p.person;
      if (!people.alive[id] || people.serial[id] !== p.party) {
        this.vacate(i);
        continue;
      }
      if (!p.leaving) continue;
      const x = people.x[id], y = people.y[id];
      // When a claimant reaches their next reserved spot, that reservation covers
      // their whole body there. While walking between the spots, protect both.
      const next = this.occupied.find(other => !other.leaving && other.party === p.party);
      const vacated = next
        ? Math.fround(next.x) === x && Math.fround(next.y) === y
        : Math.hypot(x-p.x,y-p.y) > p.radius+1.1;
      if (vacated) this.vacate(i);
    }
  }
}
