import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Grid } from "../core/fem";
import type { Mesh } from "../core/surface";

const LOW = new THREE.Color(0x3d6f8e), MID = new THREE.Color(0xe9dfc3), HIGH = new THREE.Color(0xc8452d);

export class Viewer {
  private renderer = new THREE.WebGLRenderer({ antialias: true });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
  private controls: OrbitControls;
  private mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  private frame = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x8b8f8a }));
  private shape = "";

  constructor(private host: HTMLElement) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color(0xe4e6e1);
    host.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    const key = new THREE.DirectionalLight(0xffffff, 2.6), fill = new THREE.DirectionalLight(0xcfe0ff, 0.9);
    key.position.set(3, 6, 5); fill.position.set(-5, 1, -4);
    this.scene.add(key, fill, new THREE.HemisphereLight(0xffffff, 0x8d8f88, 1.1), this.mesh, this.frame);
    new ResizeObserver(() => this.resize()).observe(host);
    this.renderer.setAnimationLoop(() => { this.controls.update(); this.renderer.render(this.scene, this.camera); });
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.shape) this.fit();
  }

  private size = new THREE.Vector3(1, 1, 1);
  private fit() {
    // Fit the bounding sphere to the narrower field of view.
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const narrow = Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect));
    const distance = (this.size.length() / 2 / Math.sin(narrow)) * 0.92;
    this.controls.target.copy(this.size).multiplyScalar(0.5);
    this.camera.position.set(0.55, 0.42, 1).normalize().multiplyScalar(distance).add(this.controls.target);
  }

  show(grid: Grid, surface: Mesh, rho: Float32Array, energy: Float32Array) {
    const shape = `${grid.nx},${grid.ny},${grid.nz}`;
    if (shape !== this.shape) {
      this.shape = shape;
      this.size.set(grid.nx, grid.ny, grid.nz);
      const box = new THREE.BoxGeometry(grid.nx, grid.ny, grid.nz).translate(grid.nx / 2, grid.ny / 2, grid.nz / 2);
      this.frame.geometry.dispose();
      this.frame.geometry = new THREE.EdgesGeometry(box);
      box.dispose();
      this.fit();
    }
    // Colour on a log scale around the mean energy of the solid part.
    let total = 0, solid = 0;
    rho.forEach((r, e) => { if (r > 0.5) { total += energy[e]!; solid++; } });
    const mean = total / Math.max(1, solid) || 1;
    const colors = new Float32Array(surface.cells.length * 3), c = new THREE.Color();
    surface.cells.forEach((cell, v) => {
      const t = Math.max(-1, Math.min(1, Math.log10(energy[cell]! / mean + 1e-9)));
      c.copy(MID).lerp(t < 0 ? LOW : HIGH, Math.abs(t)).toArray(colors, v * 3);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(surface.positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
    geometry.computeVertexNormals();
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
  }
}
