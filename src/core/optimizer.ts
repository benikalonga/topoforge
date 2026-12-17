/**
 * Minimum-compliance topology optimisation.
 *
 * design x -> cone filter -> smoothed step (beta) -> physical density rho
 * E(rho) = Emin + rho^3 (1 - Emin)
 *
 * The filter sets a minimum feature size. Raising beta in stages removes grey
 * material while keeping early iterations smooth enough to find a good layout.
 */
import { Elasticity, elementCount, elementIndex } from "./fem";
import type { Problem } from "./problems";

const EMIN = 1e-6, PENALTY = 3, ETA = 0.5;

export interface Step {
  iteration: number; compliance: number; volume: number; change: number;
  beta: number; solverIterations: number; residual: number;
}

export class Optimizer {
  readonly x: Float64Array;
  readonly rho: Float64Array;
  readonly energy: Float64Array;
  private fem: Elasticity;
  private u: Float64Array;
  private neighbours: Int32Array;
  private weights: Float64Array;
  private starts: Int32Array;
  private iteration = 0;
  beta = 1;

  constructor(readonly problem: Problem, readonly volume: number, radius = 1.5, private tol = 1e-5) {
    if (!(volume > 0 && volume < 1)) throw new RangeError("Volume fraction must be between 0 and 1");
    const { grid: g, solid } = problem, n = elementCount(g);
    if (solid.reduce((a, b) => a + b, 0) >= volume * n) throw new RangeError("The solid region already uses the whole volume budget");
    this.fem = new Elasticity(g, problem.fixed);
    this.u = new Float64Array(problem.load.length);
    this.x = new Float64Array(n).fill(volume);
    this.rho = new Float64Array(n);
    this.energy = new Float64Array(n);

    const list: number[] = [], weight: number[] = [], reach = Math.ceil(radius) - 1;
    this.starts = new Int32Array(n + 1);
    for (let i = 0; i < g.nx; i++) for (let j = 0; j < g.ny; j++) for (let k = 0; k < g.nz; k++) {
      const from = list.length;
      let sum = 0;
      for (let a = Math.max(0, i - reach); a <= Math.min(g.nx - 1, i + reach); a++)
        for (let b = Math.max(0, j - reach); b <= Math.min(g.ny - 1, j + reach); b++)
          for (let c = Math.max(0, k - reach); c <= Math.min(g.nz - 1, k + reach); c++) {
            const w = radius - Math.hypot(a - i, b - j, c - k);
            if (w > 0) { list.push(elementIndex(g, a, b, c)); weight.push(w); sum += w; }
          }
      for (let m = from; m < weight.length; m++) weight[m]! /= sum;
      this.starts[elementIndex(g, i, j, k) + 1] = list.length;
    }
    this.neighbours = Int32Array.from(list);
    this.weights = Float64Array.from(weight);
    this.physical(this.x, this.rho);
  }

  /** Maps the design to physical density. Returns the average density. */
  physical(x: Float64Array, rho: Float64Array, slope?: Float64Array) {
    const { starts, neighbours, weights, beta } = this, { solid } = this.problem;
    const low = Math.tanh(beta * ETA), span = low + Math.tanh(beta * (1 - ETA));
    let total = 0;
    for (let e = 0; e < x.length; e++) {
      let s = 0;
      for (let m = starts[e]!; m < starts[e + 1]!; m++) s += weights[m]! * x[neighbours[m]!]!;
      const t = Math.tanh(beta * (s - ETA));
      rho[e] = solid[e] ? 1 : (low + t) / span;
      if (slope) slope[e] = solid[e] ? 0 : (beta * (1 - t * t)) / span;
      total += rho[e]!;
    }
    return total / x.length;
  }

  /** Transposed filter: turns d/drho into d/dx. */
  private pullBack(g: Float64Array, slope: Float64Array) {
    const out = new Float64Array(g.length), { starts, neighbours, weights } = this;
    for (let e = 0; e < g.length; e++) {
      const v = g[e]! * slope[e]!;
      for (let m = starts[e]!; m < starts[e + 1]!; m++) out[neighbours[m]!]! += weights[m]! * v;
    }
    return out;
  }

  /** Compliance f'u with its exact gradient (the problem is self-adjoint). */
  evaluate(tol = this.tol) {
    const slope = new Float64Array(this.x.length);
    const volume = this.physical(this.x, this.rho, slope);
    const E = this.rho.map((r) => EMIN + r ** PENALTY * (1 - EMIN));
    const solver = this.fem.solve(E, this.problem.load, this.u, tol);
    let compliance = 0;
    for (let d = 0; d < this.u.length; d++) compliance += this.u[d]! * this.problem.load[d]!;
    this.fem.energies(this.u, this.energy);
    const dC = this.energy.map((w, e) => -PENALTY * this.rho[e]! ** (PENALTY - 1) * (1 - EMIN) * w);
    for (let e = 0; e < E.length; e++) this.energy[e]! *= E[e]!;
    return {
      compliance, volume, solver,
      dCompliance: this.pullBack(dC, slope),
      dVolume: this.pullBack(new Float64Array(E.length).fill(1 / E.length), slope),
    };
  }

  step(): Step {
    this.iteration++;
    if (this.iteration > 20 && this.iteration % 12 === 0 && this.beta < 16) this.beta *= 2;
    const { compliance, volume, solver, dCompliance, dVolume } = this.evaluate();

    // Optimality criteria: bisect the multiplier until the volume is met.
    const next = new Float64Array(this.x.length), trial = new Float64Array(this.x.length);
    const move = this.beta > 4 ? 0.1 : 0.2;
    let lo = 1e-12, hi = 1e12;
    while (hi / lo > 1 + 1e-8) {
      const lambda = Math.sqrt(lo * hi);
      for (let e = 0; e < next.length; e++) {
        const x = this.x[e]!, ratio = dVolume[e]! > 0 ? Math.max(0, -dCompliance[e]!) / (lambda * dVolume[e]!) : 1;
        next[e] = Math.max(0, x - move, Math.min(1, x + move, x * Math.sqrt(ratio)));
      }
      if (this.physical(next, trial) > this.volume) lo = lambda; else hi = lambda;
    }
    let change = 0;
    for (let e = 0; e < next.length; e++) change = Math.max(change, Math.abs(next[e]! - this.x[e]!));
    this.x.set(next);
    this.physical(this.x, this.rho);
    return { iteration: this.iteration, compliance, volume, change, beta: this.beta, solverIterations: solver.iterations, residual: solver.residual };
  }
}
