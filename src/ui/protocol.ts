import type { Grid } from "../core/fem";
import type { Step } from "../core/optimizer";
import type { PresetName } from "../core/problems";

export type Command =
  | { type: "start"; run: number; preset: PresetName; resolution: number; volume: number; steps: number }
  | { type: "pause" } | { type: "resume" };

export type Update =
  | { type: "step"; run: number; grid: Grid; step: Step; ms: number; rho: Float32Array; energy: Float32Array; done: boolean }
  | { type: "error"; run: number; message: string };
