// Three ships the WASM simplifier beside its decoder. This is the subset
// used for static, flat-coloured street furniture and planting.
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    supported: boolean;
    ready: Promise<void>;
    getScale(positions: Float32Array, stride: number): number;
    simplifyWithAttributes<T extends Uint16Array | Uint32Array>(index: T, positions: Float32Array, stride: number,
      attributes: Float32Array, attributeStride: number, weights: number[], locks: Uint8Array,
      target: number, error: number, flags: 'Permissive'[]): [T, number];
  };
}
