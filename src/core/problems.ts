import { elementCount, elementIndex, nodeCount, nodeIndex, type Grid } from "./fem";

export interface Problem {
  grid: Grid;
  fixed: Uint8Array;
  load: Float64Array;
  /** 1 marks elements that must stay solid. */
  solid: Uint8Array;
}

/** Axes: x is length, y is height, z is width. Total load is 1 in every preset. */
export const PRESETS = {
  Cantilever: { size: [3, 1.2, 0.8], build: cantilever },
  Bridge: { size: [3.6, 1.2, 0.8], build: bridge },
  Torsion: { size: [2.6, 1.2, 1.2], build: torsion },
} as const;
export type PresetName = keyof typeof PRESETS;

export function makeProblem(name: PresetName, resolution: number): Problem {
  const { size, build } = PRESETS[name];
  // Even counts keep the supports and loads symmetric about the mid-planes.
  const even = (s: number) => Math.max(2, 2 * Math.round((s * resolution) / 2));
  const grid = { nx: even(size[0]), ny: even(size[1]), nz: even(size[2]) };
  const p: Problem = {
    grid, fixed: new Uint8Array(3 * nodeCount(grid)),
    load: new Float64Array(3 * nodeCount(grid)), solid: new Uint8Array(elementCount(grid)),
  };
  build(p);
  return p;
}

function clampEnd({ grid: g, fixed }: Problem) {
  for (let j = 0; j <= g.ny; j++) for (let k = 0; k <= g.nz; k++) {
    const n = 3 * nodeIndex(g, 0, j, k);
    fixed.fill(1, n, n + 3);
  }
}

function cantilever(p: Problem) {
  clampEnd(p);
  const g = p.grid;
  for (let k = 0; k <= g.nz; k++) {
    const share = (k === 0 || k === g.nz ? 0.5 : 1) / g.nz;
    p.load[3 * nodeIndex(g, g.nx, g.ny / 2, k) + 1]! -= share;
  }
}

function bridge(p: Problem) {
  const g = p.grid, pad = Math.max(1, Math.round(g.nx / 18));
  for (let k = 0; k <= g.nz; k++) for (let i = 0; i <= pad; i++) {
    const left = 3 * nodeIndex(g, i, 0, k), right = 3 * nodeIndex(g, g.nx - i, 0, k);
    p.fixed.fill(1, left, left + 3);
    p.fixed.fill(1, right, right + 3);
  }
  for (let i = 0; i <= g.nx; i++) for (let k = 0; k <= g.nz; k++) {
    const wx = i === 0 || i === g.nx ? 0.5 : 1, wz = k === 0 || k === g.nz ? 0.5 : 1;
    p.load[3 * nodeIndex(g, i, g.ny, k) + 1]! -= (wx * wz) / (g.nx * g.nz);
  }
  for (let i = 0; i < g.nx; i++) for (let k = 0; k < g.nz; k++) p.solid[elementIndex(g, i, g.ny - 1, k)] = 1;
}

/** Four tangential corner loads forming a pure couple about the x axis. */
function torsion(p: Problem) {
  clampEnd(p);
  const g = p.grid;
  p.load[3 * nodeIndex(g, g.nx, g.ny, g.nz / 2) + 2]! += 0.25;
  p.load[3 * nodeIndex(g, g.nx, 0, g.nz / 2) + 2]! -= 0.25;
  p.load[3 * nodeIndex(g, g.nx, g.ny / 2, g.nz) + 1]! -= 0.25;
  p.load[3 * nodeIndex(g, g.nx, g.ny / 2, 0) + 1]! += 0.25;
}
