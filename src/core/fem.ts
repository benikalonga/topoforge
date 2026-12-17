/** Linear elasticity on a regular grid of unit 8-node brick elements. */

export interface Grid { nx: number; ny: number; nz: number }

export const elementCount = (g: Grid) => g.nx * g.ny * g.nz;
export const nodeCount = (g: Grid) => (g.nx + 1) * (g.ny + 1) * (g.nz + 1);
export const elementIndex = (g: Grid, i: number, j: number, k: number) => (i * g.ny + j) * g.nz + k;
export const nodeIndex = (g: Grid, i: number, j: number, k: number) => (i * (g.ny + 1) + j) * (g.nz + 1) + k;

/** Corner offsets in local node order. */
const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] as const;

/** 24x24 stiffness for Young's modulus 1, integrated with 2x2x2 Gauss points. */
export function brickStiffness(nu: number): Float64Array {
  const K = new Float64Array(576);
  const c = 1 / ((1 + nu) * (1 - 2 * nu));
  const D = [0, 1, 2, 3, 4, 5].map((i) => [0, 1, 2, 3, 4, 5].map((j) =>
    i < 3 && j < 3 ? c * (i === j ? 1 - nu : nu) : i === j ? (c * (1 - 2 * nu)) / 2 : 0));
  const gauss = [0.5 - 0.5 / Math.sqrt(3), 0.5 + 0.5 / Math.sqrt(3)];
  for (const x of gauss) for (const y of gauss) for (const z of gauss) {
    const B = Array.from({ length: 6 }, () => new Float64Array(24));
    CORNERS.forEach(([a, b, d], n) => {
      const fx = a ? x : 1 - x, fy = b ? y : 1 - y, fz = d ? z : 1 - z;
      const gx = (a ? 1 : -1) * fy * fz, gy = (b ? 1 : -1) * fx * fz, gz = (d ? 1 : -1) * fx * fy;
      const at = 3 * n;
      B[0]![at] = gx; B[1]![at + 1] = gy; B[2]![at + 2] = gz;
      B[3]![at] = gy; B[3]![at + 1] = gx;
      B[4]![at + 1] = gz; B[4]![at + 2] = gy;
      B[5]![at] = gz; B[5]![at + 2] = gx;
    });
    for (let p = 0; p < 24; p++) for (let q = 0; q < 24; q++) {
      let s = 0;
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) s += B[i]![p]! * D[i]![j]! * B[j]![q]!;
      K[p * 24 + q]! += s / 8;
    }
  }
  return K;
}

export class Elasticity {
  readonly dofs: Int32Array;
  private ue = new Float64Array(24);

  /** `fixed[d]` is 1 where displacement component d is held at zero. */
  constructor(readonly grid: Grid, readonly fixed: Uint8Array, readonly K = brickStiffness(0.3)) {
    this.dofs = new Int32Array(elementCount(grid) * 24);
    let at = 0;
    for (let i = 0; i < grid.nx; i++) for (let j = 0; j < grid.ny; j++) for (let k = 0; k < grid.nz; k++) {
      for (const [a, b, c] of CORNERS) {
        const n = 3 * nodeIndex(grid, i + a, j + b, k + c);
        this.dofs[at++] = n; this.dofs[at++] = n + 1; this.dofs[at++] = n + 2;
      }
    }
  }

  /** y = K(E) x without assembling a matrix. Fixed rows act as identity. */
  apply(E: Float64Array, x: Float64Array, y: Float64Array) {
    const { dofs, K, ue, fixed } = this;
    y.fill(0);
    for (let e = 0; e < E.length; e++) {
      const base = e * 24, stiffness = E[e]!;
      for (let q = 0; q < 24; q++) { const d = dofs[base + q]!; ue[q] = fixed[d] ? 0 : x[d]!; }
      for (let p = 0; p < 24; p++) {
        let s = 0;
        for (let q = 0, r = p * 24; q < 24; q++) s += K[r + q]! * ue[q]!;
        y[dofs[base + p]!]! += stiffness * s;
      }
    }
    for (let d = 0; d < y.length; d++) if (fixed[d]) y[d] = x[d]!;
  }

  /** Jacobi-preconditioned conjugate gradients, starting from the given `u`. */
  solve(E: Float64Array, f: Float64Array, u: Float64Array, tol = 1e-6, maxIter = 5000) {
    const n = f.length, { fixed, dofs, K } = this;
    const diag = new Float64Array(n);
    for (let e = 0; e < E.length; e++) for (let p = 0; p < 24; p++) diag[dofs[e * 24 + p]!]! += E[e]! * K[p * 25]!;
    const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
    for (let d = 0; d < n; d++) if (fixed[d]) { u[d] = 0; diag[d] = 1; }
    this.apply(E, u, q);
    let norm = 0, rz = 0, rr = 0;
    for (let d = 0; d < n; d++) {
      const load = fixed[d] ? 0 : f[d]!;
      norm += load * load;
      r[d] = load - q[d]!; rr += r[d]! ** 2;
      p[d] = z[d] = r[d]! / diag[d]!;
      rz += r[d]! * z[d]!;
    }
    norm = Math.sqrt(norm) || 1;
    let iterations = 0;
    while (Math.sqrt(rr) > tol * norm && iterations < maxIter) {
      this.apply(E, p, q);
      let pq = 0;
      for (let d = 0; d < n; d++) pq += p[d]! * q[d]!;
      const alpha = rz / pq;
      let next = 0;
      rr = 0;
      for (let d = 0; d < n; d++) {
        u[d]! += alpha * p[d]!;
        r[d]! -= alpha * q[d]!;
        z[d] = r[d]! / diag[d]!;
        next += r[d]! * z[d]!; rr += r[d]! ** 2;
      }
      const beta = next / rz;
      rz = next;
      for (let d = 0; d < n; d++) p[d] = z[d]! + beta * p[d]!;
      iterations++;
    }
    return { iterations, residual: Math.sqrt(rr) / norm };
  }

  /** u_e^T K0 u_e for each element, i.e. twice its strain energy at unit modulus. */
  energies(u: Float64Array, out: Float64Array) {
    const { dofs, K, ue } = this;
    for (let e = 0; e < out.length; e++) {
      for (let q = 0; q < 24; q++) ue[q] = u[dofs[e * 24 + q]!]!;
      let s = 0;
      for (let p = 0; p < 24; p++) for (let q = 0; q < 24; q++) s += ue[p]! * K[p * 24 + q]! * ue[q]!;
      out[e] = s;
    }
  }
}
