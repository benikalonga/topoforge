import { describe, expect, it } from "vitest";
import { brickStiffness, Elasticity, elementCount, elementIndex, nodeCount, nodeIndex, type Grid } from "../src/core/fem";
import { Optimizer } from "../src/core/optimizer";
import { makeProblem, PRESETS, type PresetName } from "../src/core/problems";
import { surfaceNets, toStl, type Mesh } from "../src/core/surface";

const names = Object.keys(PRESETS) as PresetName[];

describe("finite elements", () => {
  it("has a symmetric stiffness with no energy in rigid motion", () => {
    const K = brickStiffness(0.3);
    const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
    const modes = [() => [1, 0, 0], () => [0, 1, 0], () => [0, 0, 1],
      (p: number[]) => [-p[1]!, p[0]!, 0], (p: number[]) => [0, -p[2]!, p[1]!], (p: number[]) => [p[2]!, 0, -p[0]!]];
    for (const mode of modes) {
      const u = corners.flatMap((p) => mode(p));
      for (let r = 0; r < 24; r++) expect(u.reduce((s, x, c) => s + K[r * 24 + c]! * x, 0)).toBeCloseTo(0, 12);
    }
    for (let r = 0; r < 24; r++) for (let c = 0; c < r; c++) expect(K[r * 24 + c]).toBeCloseTo(K[c * 24 + r]!, 14);
  });

  it("reproduces uniaxial tension exactly, including Poisson contraction", () => {
    const g: Grid = { nx: 6, ny: 3, nz: 2 }, fixed = new Uint8Array(3 * nodeCount(g)), f = new Float64Array(fixed.length);
    for (let i = 0; i <= g.nx; i++) for (let j = 0; j <= g.ny; j++) for (let k = 0; k <= g.nz; k++) {
      const n = 3 * nodeIndex(g, i, j, k);
      if (i === 0) fixed[n] = 1;
      if (j === 0) fixed[n + 1] = 1;
      if (k === 0) fixed[n + 2] = 1;
      if (i === g.nx) f[n] = (j % g.ny ? 1 : 0.5) * (k % g.nz ? 1 : 0.5);
    }
    const u = new Float64Array(f.length);
    new Elasticity(g, fixed).solve(new Float64Array(elementCount(g)).fill(1), f, u, 1e-12);
    const tip = 3 * nodeIndex(g, g.nx, g.ny, g.nz);
    expect(u[tip]).toBeCloseTo(6, 8);
    expect(u[tip + 1]).toBeCloseTo(-0.3 * 3, 8);
    expect(u[tip + 2]).toBeCloseTo(-0.3 * 2, 8);
  });

  it("matches Timoshenko beam theory for a slender cantilever", () => {
    const g: Grid = { nx: 48, ny: 6, nz: 6 }, fixed = new Uint8Array(3 * nodeCount(g)), f = new Float64Array(fixed.length);
    for (let j = 0; j <= 6; j++) for (let k = 0; k <= 6; k++) {
      const n = 3 * nodeIndex(g, 0, j, k);
      fixed.fill(1, n, n + 3);
      f[3 * nodeIndex(g, g.nx, j, k) + 1] = ((j % 6 ? 1 : 0.5) * (k % 6 ? 1 : 0.5)) / 36;
    }
    const u = new Float64Array(f.length);
    new Elasticity(g, fixed).solve(new Float64Array(elementCount(g)).fill(1), f, u, 1e-8);
    const theory = 48 ** 3 / (3 * (6 ** 4 / 12)) + 48 / ((5 / 6) * 36 * (1 / 2.6));
    expect(Math.abs(u[3 * nodeIndex(g, g.nx, 3, 3) + 1]! / theory - 1)).toBeLessThan(0.04);
  });
});

describe("optimisation", () => {
  it.each(names)("%s: gradients match finite differences", (name) => {
    const o = new Optimizer(makeProblem(name, 6), 0.4);
    o.beta = 4;
    o.x.forEach((_, e) => { o.x[e] = 0.35 + 0.3 * Math.abs(Math.sin(e * 1.7)); });
    const { dCompliance, dVolume } = o.evaluate(1e-11), h = 1e-5;
    for (const e of [0, 17, 40, o.x.length - 5]) {
      const x = o.x[e]!;
      o.x[e] = x + h; const up = o.evaluate(1e-11);
      o.x[e] = x - h; const down = o.evaluate(1e-11);
      o.x[e] = x;
      const slack = 1e-5 * Math.max(...dCompliance.map(Math.abs));
      expect(Math.abs((up.compliance - down.compliance) / (2 * h) - dCompliance[e]!)).toBeLessThan(slack);
      expect((up.volume - down.volume) / (2 * h)).toBeCloseTo(dVolume[e]!, 7);
    }
  });

  it.each(names)("%s: gets stiffer, meets the volume and stays symmetric", (name) => {
    const p = makeProblem(name, 8), o = new Optimizer(p, 0.35), first = o.step();
    let last = first;
    for (let i = 0; i < 29; i++) last = o.step();
    expect(last.compliance).toBeLessThan(0.6 * first.compliance);
    expect(o.physical(o.x, o.rho)).toBeCloseTo(0.35, 3);
    if (name === "Torsion") return;
    const { nx, ny, nz } = p.grid;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz / 2; k++)
      expect(Math.abs(o.rho[elementIndex(p.grid, i, j, k)]! - o.rho[elementIndex(p.grid, i, j, nz - 1 - k)]!)).toBeLessThan(0.02);
  }, 60_000);

  it("rejects impossible budgets", () => {
    expect(() => new Optimizer(makeProblem("Cantilever", 6), 1.2)).toThrow(RangeError);
    expect(() => new Optimizer(makeProblem("Bridge", 6), 0.05)).toThrow(RangeError);
  });
});

describe("surface", () => {
  const isClosed = (m: Mesh) => {
    const edges = new Map<string, number>();
    for (let t = 0; t < m.indices.length; t += 3) for (let c = 0; c < 3; c++) {
      const a = m.indices[t + c]!, b = m.indices[t + ((c + 1) % 3)]!;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1));
    }
    return [...edges.values()].every((n) => n === 0);
  };
  const volume = ({ positions: p, indices }: Mesh) => {
    let v = 0;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => [...p.subarray(indices[t + i]! * 3, indices[t + i]! * 3 + 3)]) as [number[], number[], number[]];
      v += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
    }
    return v;
  };
  it("wraps a sphere in a closed, outward-facing mesh of the right volume", () => {
    const g = { nx: 24, ny: 24, nz: 24 }, field = new Float64Array(elementCount(g));
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) for (let k = 0; k < 24; k++)
      field[elementIndex(g, i, j, k)] = Math.max(0, Math.min(1, 9 - Math.hypot(i - 11.5, j - 11.5, k - 11.5) + 0.5));
    const m = surfaceNets(g, field);
    expect(isClosed(m)).toBe(true);
    expect(volume(m) / ((4 / 3) * Math.PI * 9 ** 3)).toBeCloseTo(1, 1);
    const stl = toStl(m);
    expect(stl.byteLength).toBe(84 + 50 * new DataView(stl).getUint32(80, true));
  });
  it("stays closed for random voxels and at the domain boundary", () => {
    const g = { nx: 7, ny: 6, nz: 5 };
    for (let s = 1; s < 20; s++) expect(isClosed(surfaceNets(g, Array.from({ length: 210 }, (_, i) => Math.abs(Math.sin(i * 12.9 * s)))))).toBe(true);
  });
});
