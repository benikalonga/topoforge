# Roadmap

## Known limits

- Regular box domains and one load case at a time.
- Linear elasticity only. No stress limit, buckling or overhang control.
- Solver iterations grow with mesh size, so fine meshes are slow.

## Planned sessions

1. **Multigrid solver.** Use geometric multigrid as the preconditioner. Done when iteration counts stay under 40 from 10,000 to 500,000 elements.
2. **WebGPU kernels.** Move the stiffness product to compute shaders with a CPU fallback. Done when 500,000 elements take under two seconds per step and compliance agrees within 0.1%.
3. **Stress and several loads.** Add an aggregated stress constraint and the MMA optimiser. Done when the L-bracket benchmark rounds its inner corner and all gradients pass finite differences.
4. **Printable parts.** Add an overhang filter and a minimum wall check. Done when exports slice without supports at 45 degrees.
5. **Any starting shape.** Voxelise an uploaded STL and let the user paint loads and supports on it.
