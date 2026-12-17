import "./style.css";
import { PRESETS, type PresetName } from "../core/problems";
import { surfaceNets, toStl, type Mesh } from "../core/surface";
import type { Command, Update } from "./protocol";
import { Viewer } from "./viewer";

/** Placeholder job sheet, shown in the header. */
const JOB = {
  client: "CLIENT_NAME", //demo value
  engineer: "ENGINEER_NAME", //demo value
  contact: "xxx@fakeemail.com", //demo value
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const preset = $<HTMLSelectElement>("preset"), resolution = $<HTMLSelectElement>("resolution");
const volume = $<HTMLInputElement>("volume"), threshold = $<HTMLInputElement>("threshold");
const pause = $<HTMLButtonElement>("pause"), save = $<HTMLButtonElement>("save"), chart = $<HTMLCanvasElement>("chart");

$("job").textContent = `${JOB.client}, ${JOB.engineer}, ${JOB.contact}`;
for (const name of Object.keys(PRESETS)) preset.add(new Option(name));

const viewer = new Viewer($("view"));
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const post = (c: Command) => worker.postMessage(c);
let run = 0, paused = false, surface: Mesh | null = null;
let latest: Extract<Update, { type: "step" }> | null = null, history: number[] = [];

function start() {
  history = []; latest = null; surface = null; paused = false;
  pause.textContent = "Pause"; pause.disabled = false; save.disabled = true;
  $("status").textContent = "Solving the first iteration…";
  post({ type: "start", run: ++run, preset: preset.value as PresetName, resolution: Number(resolution.value), volume: Number(volume.value) / 100, steps: 100 });
}

worker.onmessage = ({ data }: MessageEvent<Update>) => {
  if (data.run !== run) return;
  if (data.type === "error") { $("status").textContent = data.message; pause.disabled = true; return; }
  latest = data;
  history.push(data.step.compliance);
  const { step, grid } = data;
  $("status").textContent = data.done ? `Finished after ${step.iteration} iterations` : `Iteration ${step.iteration}`;
  if (data.done) pause.disabled = true;
  const numbers: [string, string][] = [
    ["Compliance", step.compliance.toPrecision(4)], ["Versus start", `${((step.compliance / history[0]!) * 100).toFixed(0)}%`],
    ["Volume", `${(step.volume * 100).toFixed(1)}%`], ["Elements", (grid.nx * grid.ny * grid.nz).toLocaleString("en")],
    ["Solver iterations", String(step.solverIterations)], ["Time per step", `${data.ms.toFixed(0)} ms`],
  ];
  $("numbers").replaceChildren(...numbers.map(([k, v]) => {
    const div = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v; div.append(dt, dd);
    return div;
  }));
  draw();
  rebuild();
};

function rebuild() {
  $("threshold-out").textContent = Number(threshold.value).toFixed(2);
  if (!latest) return;
  surface = surfaceNets(latest.grid, latest.rho, Number(threshold.value));
  viewer.show(latest.grid, surface, latest.rho, latest.energy);
  save.disabled = surface.indices.length === 0;
}

function draw() {
  const { width, height } = chart.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  chart.width = width * dpr; chart.height = height * dpr;
  if (!history.length) return;
  const c = chart.getContext("2d")!;
  c.scale(dpr, dpr);
  const logs = history.map(Math.log10), lo = Math.min(...logs), hi = Math.max(...logs, lo + 0.1);
  const x = (i: number) => (i / Math.max(20, logs.length - 1)) * (width - 4) + 2;
  const y = (v: number) => 4 + (1 - (v - lo) / (hi - lo)) * (height - 8);
  c.strokeStyle = "#c8452d"; c.lineWidth = 2; c.beginPath();
  logs.forEach((v, i) => (i ? c.lineTo(x(i), y(v)) : c.moveTo(x(i), y(v))));
  c.stroke();
}

$("form").addEventListener("submit", (e) => { e.preventDefault(); start(); });
volume.addEventListener("input", () => { $("volume-out").textContent = `${volume.value}%`; });
threshold.addEventListener("input", rebuild);
pause.addEventListener("click", () => {
  paused = !paused;
  pause.textContent = paused ? "Resume" : "Pause";
  post({ type: paused ? "pause" : "resume" });
});
save.addEventListener("click", () => {
  if (!surface || !latest) return;
  // Export at 100 mm long.
  const url = URL.createObjectURL(new Blob([toStl(surface, 100 / latest.grid.nx)], { type: "model/stl" }));
  Object.assign(document.createElement("a"), { href: url, download: `${preset.value.toLowerCase()}.stl` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
new ResizeObserver(draw).observe(chart);
start();
