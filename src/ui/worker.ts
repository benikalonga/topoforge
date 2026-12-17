import { Optimizer } from "../core/optimizer";
import { makeProblem } from "../core/problems";
import type { Command, Update } from "./protocol";

let current: { optimizer: Optimizer; run: number; left: number } | null = null;
let paused = false, scheduled = false;
const send = (u: Update, transfer: Transferable[] = []) => self.postMessage(u, { transfer });

/** One step per task, so pause and restart commands are handled in between. */
function schedule() {
  if (scheduled || paused || !current) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    if (paused || !current) return;
    const { optimizer, run } = current;
    try {
      const began = performance.now(), step = optimizer.step();
      const done = --current.left <= 0 || (optimizer.beta >= 16 && step.change < 0.01);
      const rho = Float32Array.from(optimizer.rho), energy = Float32Array.from(optimizer.energy);
      send({ type: "step", run, grid: optimizer.problem.grid, step, ms: performance.now() - began, rho, energy, done }, [rho.buffer, energy.buffer]);
      if (done) current = null;
    } catch (e) {
      current = null;
      send({ type: "error", run, message: (e as Error).message });
    }
    schedule();
  }, 0);
}

self.onmessage = ({ data }: MessageEvent<Command>) => {
  if (data.type === "pause") { paused = true; return; }
  paused = false;
  if (data.type === "start") {
    try {
      current = { optimizer: new Optimizer(makeProblem(data.preset, data.resolution), data.volume), run: data.run, left: data.steps };
    } catch (e) {
      current = null;
      send({ type: "error", run: data.run, message: (e as Error).message });
    }
  }
  schedule();
};
