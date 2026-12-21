// Buildings around the airport: hangars, cargo sheds, garages, hotels, offices, commercial blocks,
// fuel tanks, and the residential houses of San Bruno, Millbrae, South San Francisco and Burlingame.

import * as THREE from 'three';
import type { Building, BuildingKind, Buildings } from '../../shared/layout.ts';
import { MeshBuilder, fillPolygon, mix, rgb, shade, wallPolygon, type RGB } from '../builder.ts';
import { houseGlowMaterial, type Models } from '../models/library.ts';
import type { FacadeTextures } from '../textures.ts';
import { addHangarDetails, addLoadingDocks, addRooftopEquipment, addTankDome, cargoAccentColor, fitOrientedBox } from './building-details.ts';
import { solidMesh } from './common.ts';
import type { CutAway } from './cut-away.ts';
import {
  HOUSE_FOUNDRY_IDS,
  buildFoundryBlocks,
  planBlocks,
  houseSlotsOf,
  type FoundryInstance,
} from './foundry-blocks.ts';
import { buildDetailedHouse, foundryHousePlacement, housePalette, type FoundryHouseId } from './house-geometry.ts';
import { isDetailedPolygonHouse, type YardPlan } from './yard-layout.ts';

/** A material whose emissive channel is switched on at night, and how bright it gets. */
export interface NightGlow {
  /** A material whose emissive glow is turned up at night. */
  material: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  strength: number;
}

const WALLS: Record<BuildingKind, RGB[]> = {
  house: [0xe2d6c3, 0xd2c3ab, 0xeae3d4, 0xc9b89e, 0xd5d8cf, 0xc8d2d9, 0xdfcbb3].map(rgb),
  generic: [0xd5cfc4, 0xc5c1b8, 0xded9ce, 0xc7ccd0, 0xd8cdb9].map(rgb),
  office: [0xd4d8dc, 0xc4cbd0, 0xded9ce, 0xbfc7cd].map(rgb),
  hotel: [0xded8ca, 0xd2d7db, 0xd0c6b4].map(rgb),
  industrial: [0xc6c9cc, 0xd0cdc4, 0xb8bfc4, 0xd9d6ce].map(rgb),
  cargo: [0xcad0d4, 0xd7d5cd, 0xbdc4c9].map(rgb),
  hangar: [0xc2c8d0, 0xced3d8].map(rgb),
  garage: [0xc2c0b8, 0xcbc8bf].map(rgb),
  roof: [0xd7d9db].map(rgb),
  tank: [0xe8e8e4, 0xdedfda].map(rgb),
  tower: [0xe2e2de].map(rgb),
};

const ROOFS: Record<BuildingKind, RGB[]> = {
  house: [0x6b5a4e, 0x5a5550, 0x7a6657, 0x4f4a48, 0x8a7460, 0x63666a].map(rgb),
  generic: [0xa09e98, 0x929597, 0xb0aca4].map(rgb),
  office: [0x95999d, 0xa2a39f, 0x8b9094].map(rgb),
  hotel: [0x96999d, 0xa19b92].map(rgb),
  industrial: [0xb0b3b5, 0xc0c0bb, 0xa7abae, 0xc9c9c3].map(rgb),
  cargo: [0xb8bbbd, 0xc7c7c1, 0xacb1b5].map(rgb),
  hangar: [0xcfd4d9, 0xc2c8ce].map(rgb),
  garage: [0x6c6e72, 0x74767a].map(rgb),
  roof: [0xe0e2e3].map(rgb),
  tank: [0xeeeeea].map(rgb),
  tower: [0xcfcfca].map(rgb),
};

const PLINTH = rgb(0x88857e);
const COPING = rgb(0x7c8085);

/** A repeatable number in [0, 1) from a position, so a building keeps its colour between runs. */
function hash(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

const pick = <T,>(list: readonly T[], h: number): T => list[Math.min(list.length - 1, Math.floor(h * list.length))];

/**
 * The mapped buildings, but those `skip` says not to; and the surrounding houses, built with
 * varied Peninsula roofs, trim, doors and lit windows, unless `houses` is false, as when building
 * only the parts of a terminal's roof. `cut` gives each mesh with a building over an arrivals curb
 * in it a twin without it, which the Arrivals view draws instead (cut-away.ts).
 */
export function buildBuildings(
  data: Buildings,
  facades: FacadeTextures,
  skip: (b: Building) => boolean = () => false,
  houses = true,
  cut?: CutAway,
  yards?: YardPlan,
  models?: Models,
): { group: THREE.Group; glows: NightGlow[] } {
  return drawBuildings(buildingMeshes(data, skip, houses, cut, yards, models), facades, cut, models);
}

export function buildingMeshes(
  data: Buildings,
  skip: (b: Building) => boolean = () => false,
  houses = true,
  cut?: CutAway,
  yards?: YardPlan,
  models?: Models,
) {
  const plain = new MeshBuilder();
  const windowed = new MeshBuilder();
  const decks = new MeshBuilder();
  const roofs = new MeshBuilder();
  const shingled = new MeshBuilder();
  const houseWalls = new MeshBuilder();
  const houseTrim = new MeshBuilder();
  const commercial = new MeshBuilder();
  const industrial = new MeshBuilder();

  const useFoundryHouses = Boolean(houses && models && HOUSE_FOUNDRY_IDS.every((id) => models.has(id)));
  const foundryHouses = new Map<FoundryHouseId, FoundryInstance[]>();
  const addFoundryHouse = (
    x: number,
    y: number,
    hl: number,
    hw: number,
    rot: number,
    height: number,
    h: number,
    frontFace?: YardPlan['lots'][number]['frontFace'],
  ): boolean => {
    if (!useFoundryHouses) return false;
    const p = foundryHousePlacement(x, y, hl, hw, rot, height, h, frontFace);
    if (!p) return false;
    let list = foundryHouses.get(p.spec.id);
    if (!list) {
      list = [];
      foundryHouses.set(p.spec.id, list);
    }
    list.push({ x: p.x, y: p.y, h: 0, facing: p.facing, sx: p.sx, sy: p.sy, sz: p.sz, tint: p.tint });
    return true;
  };

  const builders = [plain, windowed, decks, roofs, shingled, houseWalls, houseTrim, commercial, industrial];
  const houseTargets = { houseWalls, trim: plain, detail: houseTrim, roofs: shingled };

  for (const b of data.buildings) {
    if (skip(b)) continue;
    const mark = cut?.over.buildings.has(b) ? 1 : 0;
    for (const builder of builders) builder.mark = mark;
    const h = hash(b.poly.outer[0], b.poly.outer[1]);
    const wall = pick(WALLS[b.kind], h);
    const roof = pick(ROOFS[b.kind], (h * 7.31) % 1);
    const base = b.minHeight ?? 0;

    if (b.kind === 'roof') {
      // A canopy: crisp fascia rim with textured top.
      const low = Math.max(base, b.height - 0.55);
      wallPolygon(plain, b.poly, low, b.height, wall);
      fillPolygon(roofs, b.poly, b.height, roof, 1);
      continue;
    }

    if (b.kind === 'tank') {
      // Aviation fuel tank: white painted steel shell, stiffening ring band, and conical dome roof.
      wallPolygon(plain, b.poly, base, b.height, wall);
      if (b.height > 4) {
        const ringH = base + (b.height - base) * 0.52;
        wallPolygon(plain, b.poly, ringH, ringH + 0.24, shade(wall, 0.88));
      }
      addTankDome(plain, roofs, b.poly, b.height, roof);
      continue;
    }

    if (b.kind === 'garage') {
      wallPolygon(decks, b.poly, base, b.height, wall, 1);
      fillPolygon(roofs, b.poly, b.height, roof, 1);
      wallPolygon(plain, b.poly, b.height, b.height + 0.75, shade(wall, 0.92));
      continue;
    }

    const ob = fitOrientedBox(b.poly.outer);

    if (b.kind === 'house') {
      // Rectangular residential footprints get 3D Form Foundry Peninsula homes (or procedural pitched fallback for sheds/tight shapes);
      // larger L/U apartment blocks get residential facades + rooftop penthouses.
      if (isDetailedPolygonHouse(b, ob)) {
        const fill = Math.sqrt(ob.rectangularity);
        const frontFace = yards?.byBuilding.get(b)?.frontFace;
        if (!cut?.over.buildings.has(b) && addFoundryHouse(ob.cx, ob.cy, ob.hl * fill, ob.hw * fill, ob.rot, b.height, h, frontFace)) {
          continue;
        }
        buildDetailedHouse(houseTargets, ob.cx, ob.cy, ob.hl * fill, ob.hw * fill, ob.rot, b.height, h, frontFace);
        continue;
      }
      const pal = housePalette(h);
      const plinthTop = Math.min(b.height, base + (b.minHeight ? 0 : 0.42));
      if (plinthTop > base) wallPolygon(plain, b.poly, base, plinthTop, PLINTH);
      wallPolygon(houseWalls, b.poly, plinthTop, b.height, pal.wall, 1);
      fillPolygon(roofs, b.poly, b.height, roof, 1);
      wallPolygon(plain, b.poly, b.height, b.height + 0.55, pal.trim);
      addRooftopEquipment(plain, b, ob, h, pal.wall);
      continue;
    }

    if (b.kind === 'hangar') {
      const fasciaLow = Math.max(base + 1, b.height - 1.1);
      const accent = cargoAccentColor(h);
      wallPolygon(industrial, b.poly, base, fasciaLow, wall, 1);
      wallPolygon(plain, b.poly, fasciaLow, b.height + 0.5, accent);
      fillPolygon(roofs, b.poly, b.height, roof, 1);
      addHangarDetails(plain, roofs, b, ob, roof);
      continue;
    }

    if (b.kind === 'cargo' || b.kind === 'industrial') {
      const kickTop = Math.min(b.height, base + (b.minHeight ? 0 : 0.45));
      const fasciaLow = Math.max(kickTop, b.height - 0.85);
      const accent = cargoAccentColor(h);
      if (kickTop > base) wallPolygon(plain, b.poly, base, kickTop, PLINTH);
      if (fasciaLow > kickTop) wallPolygon(industrial, b.poly, kickTop, fasciaLow, wall, 1);
      wallPolygon(plain, b.poly, fasciaLow, b.height + 0.6, mix(accent, shade(wall, 0.82), b.kind === 'cargo' ? 0.15 : 0.45));
      fillPolygon(roofs, b.poly, b.height, roof, 1);
      addLoadingDocks(plain, b, h);
      addRooftopEquipment(plain, b, ob, h, wall);
      continue;
    }

    if (b.kind === 'hotel' || b.kind === 'office' || b.kind === 'generic') {
      const tall = b.kind === 'hotel' || b.kind === 'office' || b.height > 9;
      if (tall) {
        // Distinct glazed ground-floor lobby/storefront band beneath upper architectural window storeys.
        const lobbyTop = !b.minHeight && b.height >= 7.5 ? Math.min(b.height - 2.5, base + 3.6) : base;
        if (lobbyTop > base) {
          wallPolygon(commercial, b.poly, base, lobbyTop, shade(wall, 0.94), 1);
          wallPolygon(plain, b.poly, lobbyTop - 0.18, lobbyTop + 0.12, shade(wall, 0.84));
        }
        wallPolygon(windowed, b.poly, lobbyTop, b.height, wall, 1);
      } else {
        const plinthTop = Math.min(b.height, base + (b.minHeight ? 0 : 0.36));
        if (plinthTop > base) wallPolygon(plain, b.poly, base, plinthTop, PLINTH);
        wallPolygon(commercial, b.poly, plinthTop, b.height, wall, 1);
      }
      fillPolygon(roofs, b.poly, b.height, roof, 1);
      // Two-step architectural parapet + dark metal coping cap.
      wallPolygon(plain, b.poly, b.height, b.height + 0.6, shade(wall, 0.91));
      wallPolygon(plain, b.poly, b.height + 0.6, b.height + 0.76, COPING);
      addRooftopEquipment(plain, b, ob, h, wall);
      continue;
    }

    // Remaining kinds (e.g. control tower fallback).
    wallPolygon(plain, b.poly, base, b.height, wall, 1);
    fillPolygon(roofs, b.poly, b.height, roof, 1);
    wallPolygon(plain, b.poly, b.height, b.height + 0.6, shade(wall, 0.92));
  }

  for (const builder of builders) builder.mark = 0;

  for (let i = 0; houses && i < data.boxes.length; i += 6) {
    const x = data.boxes[i];
    const y = data.boxes[i + 1];
    const hl = data.boxes[i + 2];
    const hw = data.boxes[i + 3];
    const rot = data.boxes[i + 4];
    const height = data.boxes[i + 5];
    const h = hash(x, y);
    const frontFace = yards?.byBoxIndex.get(i / 6)?.frontFace;
    // The ridge runs along the longer side.
    const rHl = hl >= hw ? hl : hw;
    const rHw = hl >= hw ? hw : hl;
    const rRot = hl >= hw ? rot : rot + Math.PI / 2;
    if (!addFoundryHouse(x, y, rHl, rHw, rRot, height, h, frontFace)) {
      buildDetailedHouse(houseTargets, x, y, rHl, rHw, rRot, height, h, frontFace);
    }
  }

  const houseBlocks = new Map(Array.from(foundryHouses, ([id, list]) => [id, planBlocks(list, 640)] as const));
  return { plain, windowed, decks, roofs, shingled, houseWalls, houseTrim, commercial, industrial, useFoundryHouses, foundryHouses: houseBlocks };
}

export function drawBuildings(data: ReturnType<typeof buildingMeshes>, facades: FacadeTextures, cut?: CutAway, models?: Models) {
  const { plain, windowed, decks, roofs, shingled, houseWalls, houseTrim, commercial, industrial, useFoundryHouses, foundryHouses } = data;
  const group = new THREE.Group();
  group.name = 'buildings';
  const plainMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  const roofMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.flatRoof ?? null,
    roughness: 0.92,
    metalness: 0,
  });
  const shingleMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.shingles ?? null,
    roughness: 0.9,
    metalness: 0.02,
  });
  const windowMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.windows,
    emissiveMap: facades.windowsLit,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.56,
    metalness: 0.08,
  });
  const houseWallMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.houseWalls ?? facades.windows,
    emissiveMap: facades.houseWallsLit ?? facades.windowsLit,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.84,
    metalness: 0.02,
  });
  const commercialMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.commercial ?? facades.windows,
    emissiveMap: facades.commercialLit ?? facades.windowsLit,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.72,
    metalness: 0.04,
  });
  const industrialMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.industrial ?? null,
    emissiveMap: facades.industrialLit ?? null,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.78,
    metalness: 0.14,
  });
  const deckMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.decks,
    emissiveMap: facades.decksLit,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.9,
    metalness: 0,
  });

  const requiredMeshes = [
    [plain, plainMaterial, 'building-walls'],
    [windowed, windowMaterial, 'building-windows'],
    [decks, deckMaterial, 'building-decks'],
    [roofs, roofMaterial, 'building-roofs'],
  ] as const;
  const extraMeshes = [
    [shingled, shingleMaterial, 'building-shingles', true],
    [houseWalls, houseWallMaterial, 'building-house-walls', true],
    [houseTrim, plainMaterial, 'building-house-trim', false],
    [commercial, commercialMaterial, 'building-commercial', true],
    [industrial, industrialMaterial, 'building-industrial', true],
  ] as const;

  for (const [builder, material, name] of requiredMeshes) {
    const mesh = solidMesh(builder, material, name);
    group.add(mesh);
    cut?.twin(mesh, builder);
  }
  for (const [builder, material, name, castShadow] of extraMeshes) {
    if (builder.vertexCount === 0) continue;
    const mesh = solidMesh(builder, material, name, castShadow);
    group.add(mesh);
    cut?.twin(mesh, builder);
  }

  const glows: NightGlow[] = [
    { material: windowMaterial, strength: 1.15 },
    { material: deckMaterial, strength: 0.7 },
    { material: houseWallMaterial, strength: 0.95 },
    { material: commercialMaterial, strength: 1.05 },
    { material: industrialMaterial, strength: 0.8 },
  ];

  if (useFoundryHouses && models && foundryHouses.size) {
    const housesGroup = new THREE.Group();
    housesGroup.name = 'building-foundry-houses';
    for (const id of HOUSE_FOUNDRY_IDS) {
      const list = foundryHouses.get(id);
      const model = models.get(id);
      if (!list?.length || !model) continue;
      const { wallSlots, glassSlots } = houseSlotsOf(model);
      const mat = houseGlowMaterial(wallSlots, glassSlots, 0xffd28a);
      housesGroup.add(buildFoundryBlocks(`building-foundry-${id}`, model, mat, list));
      glows.push({ material: mat, strength: 0.95 });
    }
    if (housesGroup.children.length) group.add(housesGroup);
  }

  return { group, glows };
}
