/** Closed surface extraction (naive surface nets) and binary STL export. */
import { elementIndex, type Grid } from "./fem";

export interface Mesh { positions: Float32Array; indices: Uint32Array; cells: Uint32Array }

/**
 * Element values sit at cell centres. Padding with zeros closes the surface at
 * the domain boundary. `cells` maps each vertex to its densest nearby element.
 */
export function surfaceNets(g: Grid, value: ArrayLike<number>, iso = 0.5): Mesh {
  const at = (i: number, j: number, k: number) =>
    i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? 0 : value[elementIndex(g, i, j, k)]!;
  const positions: number[] = [], cells: number[] = [], indices: number[] = [];
  const dy = g.ny + 1, dz = g.nz + 1;
  const vertex = new Int32Array((g.nx + 1) * dy * dz).fill(-1);
  const slot = (i: number, j: number, k: number) => ((i + 1) * dy + j + 1) * dz + k + 1;

  // One vertex per dual cell that the surface crosses, at the mean crossing.
  for (let i = -1; i < g.nx; i++) for (let j = -1; j < g.ny; j++) for (let k = -1; k < g.nz; k++) {
    const sum = [0, 0, 0];
    let count = 0, best = -1, owner = 0;
    for (let c = 0; c < 8; c++) {
      const p = [c & 1, (c >> 1) & 1, (c >> 2) & 1], v = at(i + p[0]!, j + p[1]!, k + p[2]!);
      if (v > best && i + p[0]! >= 0 && j + p[1]! >= 0 && k + p[2]! >= 0 && i + p[0]! < g.nx && j + p[1]! < g.ny && k + p[2]! < g.nz) {
        best = v; owner = elementIndex(g, i + p[0]!, j + p[1]!, k + p[2]!);
      }
      for (let axis = 0; axis < 3; axis++) {
        if (p[axis]) continue;
        const q = [...p]; q[axis] = 1;
        const w = at(i + q[0]!, j + q[1]!, k + q[2]!);
        if (v >= iso === w >= iso) continue;
        const t = (iso - v) / (w - v);
        for (let a = 0; a < 3; a++) sum[a]! += p[a]! + (a === axis ? t : 0);
        count++;
      }
    }
    if (!count) continue;
    vertex[slot(i, j, k)] = cells.length;
    positions.push(i + 0.5 + sum[0]! / count, j + 0.5 + sum[1]! / count, k + 0.5 + sum[2]! / count);
    cells.push(owner);
  }

  // One quad per grid edge with a sign change, facing away from the material.
  const unit = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const;
  for (let i = -1; i < g.nx; i++) for (let j = -1; j < g.ny; j++) for (let k = -1; k < g.nz; k++) {
    for (let axis = 0; axis < 3; axis++) {
      const d = unit[axis]!, u = unit[(axis + 1) % 3]!, v = unit[(axis + 2) % 3]!;
      const inside = at(i, j, k) >= iso;
      if (inside === at(i + d[0], j + d[1], k + d[2]) >= iso) continue;
      const corner = (a: number, b: number) =>
        vertex[slot(i - a * u[0] - b * v[0], j - a * u[1] - b * v[1], k - a * u[2] - b * v[2])]!;
      const quad = [corner(1, 1), corner(0, 1), corner(0, 0), corner(1, 0)];
      if (!inside) quad.reverse();
      indices.push(quad[0]!, quad[1]!, quad[2]!, quad[0]!, quad[2]!, quad[3]!);
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), cells: Uint32Array.from(cells) };
}

/** Binary STL with the mesh scaled to `scale` millimetres per element. */
export function toStl({ positions, indices }: Mesh, scale = 1): ArrayBuffer {
  const triangles = indices.length / 3, buffer = new ArrayBuffer(84 + 50 * triangles), view = new DataView(buffer);
  view.setUint32(80, triangles, true);
  for (let t = 0, at = 84; t < triangles; t++, at += 50) {
    const p = [0, 1, 2].map((c) => [0, 1, 2].map((a) => positions[indices[3 * t + c]! * 3 + a]! * scale));
    const e = p[1]!.map((x, a) => x - p[0]![a]!), f = p[2]!.map((x, a) => x - p[0]![a]!);
    const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
    const length = Math.hypot(...n) || 1;
    [...n.map((x) => x / length), ...p.flat()].forEach((x, i) => view.setFloat32(at + 4 * i, x, true));
  }
  return buffer;
}
