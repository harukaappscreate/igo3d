// Stones: biconvex lathe geometry, instanced per colour, with drop and capture animations.
import * as THREE from 'three';
import { BLACK, WHITE } from '../core/board.js';
import { makeShellTexture } from './textures.js';

export const STONE_D = 2.2;
export const STONE_T = 0.92;

export function stoneGeometry(d = STONE_D, t = STONE_T) {
  const pts = [];
  const n = 28;
  const a = 0.62; // edge roundness (superellipse exponent)
  for (let i = 0; i <= n; i++) {
    const th = -Math.PI / 2 + (i / n) * Math.PI;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const x = (d / 2) * Math.pow(Math.max(0, c), a);
    const y = (t / 2) * Math.sign(s) * Math.pow(Math.abs(s), 1.15);
    pts.push(new THREE.Vector2(Math.max(0.0001, x), y));
  }
  pts[0].x = 0;
  pts[n].x = 0;
  const geo = new THREE.LatheGeometry(pts, 48);
  // Planar UVs from the top so the shell stripes lie across the face.
  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / d + 0.5;
    uv[i * 2 + 1] = pos.getZ(i) / d + 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

export function stoneMaterials(renderer) {
  const shell = makeShellTexture(renderer);
  return {
    [BLACK]: new THREE.MeshPhysicalMaterial({ color: '#17171a', roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.45 }),
    [WHITE]: new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: shell, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.18 }),
  };
}

// Stable small jitter per point so stones look hand-placed but don't move between redraws.
function jitter(x, y, k) {
  let h = (x * 73856093) ^ (y * 19349663) ^ (k * 83492791);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h >>> 0) % 1000) / 1000 - 0.5;
}

const easeOutBack = (t) => {
  const c1 = 1.3, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export class StoneLayer {
  constructor(scene, layout, renderer, { reducedMotion = false } = {}) {
    this.scene = scene;
    this.layout = layout;
    this.reducedMotion = reducedMotion;
    this.geo = stoneGeometry();
    this.mats = stoneMaterials(renderer);
    const cap = layout.size * layout.size;
    this.meshes = {};
    this.deadMeshes = {};
    for (const c of [BLACK, WHITE]) {
      const m = new THREE.InstancedMesh(this.geo, this.mats[c], cap);
      m.castShadow = true;
      m.receiveShadow = true;
      m.count = 0;
      m.frustumCulled = false;
      scene.add(m);
      this.meshes[c] = m;
      const dm = this.mats[c].clone();
      dm.transparent = true;
      dm.opacity = 0.38;
      dm.depthWrite = false;
      const d = new THREE.InstancedMesh(this.geo, dm, cap);
      d.count = 0;
      d.frustumCulled = false;
      scene.add(d);
      this.deadMeshes[c] = d;
    }
    // Hover preview stone
    this.ghostMats = {};
    for (const c of [BLACK, WHITE]) {
      const gm = this.mats[c].clone();
      gm.transparent = true;
      gm.opacity = 0.55;
      gm.depthWrite = false;
      this.ghostMats[c] = gm;
    }
    this.ghost = new THREE.Mesh(this.geo, this.ghostMats[BLACK]);
    this.ghost.visible = false;
    scene.add(this.ghost);
    // Last move marker: a thin gold ring on top of the stone
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.5, 40),
      new THREE.MeshBasicMaterial({ color: '#d6a24e', side: THREE.DoubleSide, toneMapped: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    scene.add(this.marker);
    this.anims = new Map(); // key "x,y" -> { start, dur }
    this.fx = []; // captured stones flying away
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3(1, 1, 1);
    this._up = new THREE.Vector3(0, 1, 0);
    this.current = null;
  }

  _matrix(x, y, lift = 0, scale = 1) {
    const L = this.layout;
    L.pointToWorld(x, y, this._v);
    this._v.x += jitter(x, y, 1) * 0.12;
    this._v.z += jitter(x, y, 2) * 0.12;
    this._v.y = STONE_T / 2 + lift;
    this._q.setFromAxisAngle(this._up, jitter(x, y, 3) * Math.PI * 2);
    this._s.setScalar(scale);
    return this._m.compose(this._v, this._q, this._s);
  }

  // board: Board; dead: Set of locs; lastMove: {x,y} | null; placed: {x,y} newly played (animated)
  update(board, { dead = null, lastMove = null, placed = null, captured = [] } = {}) {
    const now = performance.now();
    if (placed && !this.reducedMotion) this.anims.set(`${placed.x},${placed.y}`, { start: now, dur: 230 });
    for (const c of captured) this._spawnCaptureFx(c, now);
    this.current = { board, dead, lastMove };
    this._rebuild(now);
  }

  _rebuild(now) {
    const { board, dead, lastMove } = this.current;
    const S = board.size;
    const counts = { [BLACK]: 0, [WHITE]: 0 };
    const dcounts = { [BLACK]: 0, [WHITE]: 0 };
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const loc = board.loc(x, y);
        const c = board.colors[loc];
        if (c !== BLACK && c !== WHITE) continue;
        let lift = 0, scale = 1;
        const a = this.anims.get(`${x},${y}`);
        if (a) {
          const t = Math.min(1, (now - a.start) / a.dur);
          lift = (1 - easeOutBack(t)) * 1.6;
          scale = 0.96 + 0.04 * t;
          if (t >= 1) this.anims.delete(`${x},${y}`);
        }
        const m = this._matrix(x, y, lift, scale);
        if (dead && dead.has(loc)) this.deadMeshes[c].setMatrixAt(dcounts[c]++, m);
        else this.meshes[c].setMatrixAt(counts[c]++, m);
      }
    for (const c of [BLACK, WHITE]) {
      this.meshes[c].count = counts[c];
      this.meshes[c].instanceMatrix.needsUpdate = true;
      this.deadMeshes[c].count = dcounts[c];
      this.deadMeshes[c].instanceMatrix.needsUpdate = true;
    }
    if (lastMove && !lastMove.pass) {
      const p = this.layout.pointToWorld(lastMove.x, lastMove.y);
      p.x += jitter(lastMove.x, lastMove.y, 1) * 0.12;
      p.z += jitter(lastMove.x, lastMove.y, 2) * 0.12;
      this.marker.position.set(p.x, STONE_T + 0.012, p.z);
      const c = board.colors[board.loc(lastMove.x, lastMove.y)];
      this.marker.material.color.set(c === WHITE ? '#a8762c' : '#d6a24e');
      this.marker.visible = !this.anims.size;
    } else this.marker.visible = false;
  }

  _spawnCaptureFx(c, now) {
    if (this.reducedMotion) return;
    const mat = this.mats[c.color].clone();
    mat.transparent = true;
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(this._matrix(c.x, c.y));
    this.scene.add(mesh);
    this.fx.push({ mesh, start: now + 120, dur: 380, base: mesh.matrix.clone() });
  }

  setGhost(point, color) {
    if (!point) {
      this.ghost.visible = false;
      return;
    }
    this.ghost.material = this.ghostMats[color];
    this.ghost.matrixAutoUpdate = false;
    this.ghost.matrix.copy(this._matrix(point.x, point.y));
    this.ghost.visible = true;
  }

  // Called every frame; returns true while something is animating.
  tick(now) {
    let active = false;
    if (this.anims.size && this.current) {
      this._rebuild(now);
      active = true;
    }
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      const t = (now - f.start) / f.dur;
      if (t < 0) {
        active = true;
        continue;
      }
      if (t >= 1) {
        this.scene.remove(f.mesh);
        f.mesh.material.dispose();
        this.fx.splice(i, 1);
        continue;
      }
      const m = f.base.clone();
      const lift = new THREE.Matrix4().makeTranslation(0, t * 2.4, 0);
      f.mesh.matrix.copy(lift.multiply(m));
      f.mesh.material.opacity = 1 - t;
      active = true;
    }
    return active;
  }

  dispose() {
    for (const c of [BLACK, WHITE]) {
      this.scene.remove(this.meshes[c], this.deadMeshes[c]);
      this.meshes[c].dispose();
      this.deadMeshes[c].dispose();
      this.deadMeshes[c].material.dispose();
      this.ghostMats[c].dispose();
      this.mats[c].map?.dispose();
      this.mats[c].dispose();
    }
    for (const f of this.fx) this.scene.remove(f.mesh);
    this.scene.remove(this.ghost, this.marker);
    this.geo.dispose();
  }
}
