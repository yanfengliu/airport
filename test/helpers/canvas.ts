// A stand-in for the page's canvases, so that what makes its textures on one can be built under
// Vitest: whatever is drawn on it is taken and forgotten. Undo it with `vi.unstubAllGlobals()`.

import { vi } from 'vitest';

export function standInCanvases(): void {
  // What a call on the context gives back, a gradient say: anything asked of it is a call that gives the same back.
  const given: unknown = new Proxy({}, { get: () => (): unknown => given });
  vi.stubGlobal('document', {
    createElement: (): unknown => {
      const drawn: Record<string | symbol, unknown> = {
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        measureText: () => ({ width: 10 }),
      };
      // What is set on it is kept; any other thing asked of it is a call that does nothing.
      const ctx = new Proxy(drawn, { get: (kept, name) => (name in kept ? kept[name] : (): unknown => given) });
      return { width: 0, height: 0, getContext: () => ctx };
    },
  });
}
