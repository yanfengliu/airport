import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { readTiles } from '../src/render/scenery.ts';
import { laneTexture, laneTileKey, slabTexture, useTiles, type LaneSpec, type PaintedTile } from '../src/render/textures.ts';
import { prepareShadows } from '../src/render/warm-shadows.ts';
import { writeArchive } from '../tools/startup/encode.ts';
import { standInCanvases } from './helpers/canvas.ts';

const road: LaneSpec = { forward: 2, back: 1, shoulder: 0.25, laneWidth: 3.25, left: 'lane', right: 'dotted' };
const pixels = new Uint8Array([99, 99, 99, 99, 48, 50, 52, 255, 70, 90, 100, 255, 99]);
const tile: PaintedTile = {
  image: { width: 1, height: 2, data: pixels.subarray(4, 12) },
  u: 0.1, v: 1 / 12, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.RepeatWrapping,
};

it('keeps every lane marking, shoulder and width distinct when sharing surface paint', () => {
  const variations: Partial<LaneSpec>[] = [
    {}, { forward: 3 }, { back: 0 }, { laneWidth: 3 }, { shoulder: 0 }, { left: 'none' }, { right: 'none' },
    { left: 'dotted' }, { left: undefined }, { right: undefined },
  ];
  expect(new Set(variations.map(changes => laneTileKey({ ...road, ...changes }))).size).toBe(variations.length);
});

it('uploads just the requested pixel ranges with the same orientation and filtering as the live canvases', () => {
  const name = laneTileKey(road);
  const buffer = Uint8Array.from(writeArchive({ [name]: tile, slabs: tile }, [Object], 2)).buffer;
  const batch = readTiles(buffer);
  const uploads: THREE.Texture[] = [];
  useTiles(batch, { initTexture: texture => { uploads.push(texture); } });
  expect(uploads.length).toBe(2);
  expect(laneTexture({ ...road })).toBe(uploads[0]);
  expect(slabTexture()).toBe(uploads[1]);
  standInCanvases();
  try {
    const junction = laneTexture(road, true);
    expect(junction.wrapS).toBe(THREE.RepeatWrapping);
    expect(laneTexture(road).wrapS).toBe(THREE.ClampToEdgeWrapping);
    junction.dispose();
  } finally {
    vi.unstubAllGlobals();
  }
  for (const texture of uploads) {
    expect(texture).toBeInstanceOf(THREE.DataTexture);
    const { data, width, height } = (texture as THREE.DataTexture).image;
    expect([width, height]).toEqual([1, 2]);
    expect(data?.buffer).toBe(buffer);
    expect(data).toEqual(pixels.subarray(4, 12));
    expect(texture.repeat.toArray()).toEqual([tile.u, tile.v]);
    expect([texture.wrapS, texture.wrapT]).toEqual([tile.wrapS, tile.wrapT]);
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(texture.flipY && texture.generateMipmaps).toBe(true);
    expect(texture.anisotropy).toBe(8);
    expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(texture.magFilter).toBe(THREE.LinearFilter);
  }
});

it('rejects incomplete and invalid archives before changing a live surface', () => {
  const read = (entry: PaintedTile, count = 1) => readTiles(Uint8Array.from(writeArchive({ slabs: entry }, [Object], count)).buffer);
  expect(() => read(tile, 2)).toThrow('Incomplete');
  expect(() => read({ ...tile, image: { ...tile.image, height: 3 } })).toThrow('Invalid');
  expect(() => read({ ...tile, v: Infinity })).toThrow('Invalid');
  expect(() => read({ ...tile, wrapT: THREE.MirroredRepeatWrapping })).toThrow('Invalid');
});

it.each([false, true])('restores the render target and fog and releases shadow samples after compilation (error = %s)', fail => {
  const scene = new THREE.Scene();
  const fog = scene.fog = new THREE.FogExp2(0xffffff);
  const previous = new THREE.WebGLRenderTarget(2, 2);
  let target = previous;
  const camera = new THREE.PerspectiveCamera();
  const releases = new Map<object, ReturnType<typeof vi.fn>>();
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget(next: THREE.WebGLRenderTarget) { target = next; },
    compile(group: THREE.Group, lens: THREE.Camera, origin: THREE.Scene) {
      expect(target).not.toBe(previous);
      expect(origin).toBe(scene);
      expect(origin.fog).toBeNull();
      expect(lens).toBe(camera);
      expect(group.children).toHaveLength(6);
      for (const mesh of group.children as THREE.Mesh[]) {
        for (const resource of [mesh.geometry, mesh.material as THREE.Material, ...(mesh instanceof THREE.InstancedMesh ? [mesh] : [])]) {
          if (!releases.has(resource)) releases.set(resource, vi.spyOn(resource, 'dispose'));
        }
      }
      if (fail) throw new Error('Shader error');
    },
  };
  const compile = () => prepareShadows(renderer as unknown as THREE.WebGLRenderer, camera, scene);
  if (fail) expect(compile).toThrow('Shader error');
  else {
    const dispose = compile();
    for (const release of releases.values()) expect(release).not.toHaveBeenCalled();
    dispose();
  }
  expect(releases.size).toBeGreaterThan(0);
  for (const release of releases.values()) expect(release).toHaveBeenCalledOnce();
  expect(target).toBe(previous);
  expect(scene.fog).toBe(fog);
  expect(scene.children).toHaveLength(0);
  previous.dispose();
});
