# Topoforge

Give it a load, some supports and a material budget, and it grows the stiffest part it can find. The finite element solver, the optimiser and the mesh export are written from scratch and run in the browser.

## Run it

```bash
npm install
npm test
npm run dev
```

## What is inside

| File | Purpose | How it is checked |
| --- | --- | --- |
| `core/fem.ts` | 8-node brick elements and a matrix-free conjugate gradient solver | Rigid modes, exact tension test, Timoshenko beam |
| `core/optimizer.ts` | SIMP with density filter, projection and optimality criteria | Gradients against finite differences, symmetry, volume |
| `core/problems.ts` | Cantilever, bridge and torsion load cases | |
| `core/surface.ts` | Surface nets and binary STL export | Closed mesh on random voxels, sphere volume |
| `ui/` | Three.js viewer and web worker | |

Units are normalised: element size, Young's modulus and total load are all 1. Results are not a substitute for engineering sign-off.

Fake values are marked with `//demo value`. See [docs/ROADMAP.md](docs/ROADMAP.md) for limits and planned work.
