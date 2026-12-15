// Stone bowls (goke) with their lids turned over beside them to hold captured stones.
import * as THREE from 'three';
import { BLACK, WHITE } from '../core/board.js';
import { makeWoodTexture, CHESTNUT } from './textures.js';
import { stoneGeometry, stoneMaterials, STONE_T } from './stones.js';

function bowlGeometry(r, h) {
  const pts = [];
  const n = 30;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // Squat, rounded body that narrows slightly toward the opening.
    const y = t * h;
    const x = r * (0.78 + 0.22 * Math.sin(t * Math.PI * 0.95)) * (t < 0.08 ? 0.86 + t * 1.7 : 1);
    pts.push(new THREE.Vector2(x, y));
  }
  // rim and inner wall
  const inner = [];
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    const y = h * 0.25 + t * (h * 0.73);
    inner.push(new THREE.Vector2(pts[i].x - 0.7, y));
  }
  return new THREE.LatheGeometry([new THREE.Vector2(0, 0), ...pts, ...inner, new THREE.Vector2(0, h * 0.25)], 56);
}

function lidGeometry(r) {
  // Lid turned upside down: a shallow dish.
  const pts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(r * 0.5, 0),
    new THREE.Vector2(r * 0.95, 0.4),
    new THREE.Vector2(r, 1.6),
    new THREE.Vector2(r - 0.5, 1.6),
    new THREE.Vector2(r * 0.9 - 0.4, 0.8),
    new THREE.Vector2(0, 0.55),
  ];
  return new THREE.LatheGeometry(pts, 56);
}

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

export class Bowls {
  constructor(scene, layout, renderer) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    const tex = makeWoodTexture(renderer, 211, CHESTNUT, { w: 1024, h: 512 });
    tex.repeat.set(2, 1);
    const wood = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3 });
    const r = 6.6, h = 8.8;
    const bowlGeo = bowlGeometry(r, h);
    const lidGeo = lidGeometry(r * 1.02);
    this.stoneGeo = stoneGeometry();
    this.stoneMats = stoneMaterials(renderer);
    const floorY = layout.floorY;
    const side = layout.width / 2 + (layout.size === 19 ? 9.5 : 12);
    // Black's bowl sits on the near (viewer) side, white's on the far side.
    this.places = {
      [BLACK]: { bowl: new THREE.Vector3(side, floorY, layout.depth * 0.18), lid: new THREE.Vector3(side + 2, floorY, layout.depth * 0.18 + 15) },
      [WHITE]: { bowl: new THREE.Vector3(-side, floorY, -layout.depth * 0.18), lid: new THREE.Vector3(-side - 2, floorY, -layout.depth * 0.18 - 15) },
    };
    this.captureMeshes = {};
    for (const c of [BLACK, WHITE]) {
      const p = this.places[c];
      const bowl = new THREE.Mesh(bowlGeo, wood);
      bowl.position.copy(p.bowl);
      bowl.castShadow = bowl.receiveShadow = true;
      this.group.add(bowl);
      const lid = new THREE.Mesh(lidGeo, wood);
      lid.position.copy(p.lid);
      lid.castShadow = lid.receiveShadow = true;
      this.group.add(lid);
      // A heap of stones inside the bowl
      const heap = new THREE.InstancedMesh(this.stoneGeo, this.stoneMats[c], 70);
      const rand = rng(c === BLACK ? 11 : 23);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
      for (let i = 0; i < 70; i++) {
        const a = rand() * Math.PI * 2;
        const rr = Math.sqrt(rand()) * (r - 2.1);
        const layer = Math.floor(i / 24);
        v.set(p.bowl.x + Math.cos(a) * rr, p.bowl.y + h * 0.62 + layer * STONE_T * 0.8 + (1 - rr / r) * 0.9, p.bowl.z + Math.sin(a) * rr);
        e.set((rand() - 0.5) * 0.7, rand() * 6.28, (rand() - 0.5) * 0.7);
        q.setFromEuler(e);
        heap.setMatrixAt(i, m.compose(v, q, s));
      }
      heap.castShadow = true;
      this.group.add(heap);
      // Captured stones (prisoners) shown in the lid
      const caps = new THREE.InstancedMesh(this.stoneGeo, this.stoneMats[c === BLACK ? WHITE : BLACK], 120);
      caps.count = 0;
      caps.castShadow = true;
      this.group.add(caps);
      this.captureMeshes[c] = caps;
    }
    this.lidR = r * 1.02;
  }

  // prisoners: { [BLACK]: stones black has captured, [WHITE]: ... }
  setPrisoners(prisoners) {
    for (const c of [BLACK, WHITE]) {
      const mesh = this.captureMeshes[c];
      const n = Math.min(120, prisoners[c] || 0);
      const p = this.places[c].lid;
      const rand = rng(c === BLACK ? 101 : 203);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = Math.sqrt(rand()) * (this.lidR - 2.4);
        const layer = Math.floor(i / 22);
        v.set(p.x + Math.cos(a) * rr, p.y + 0.55 + STONE_T / 2 + layer * STONE_T * 0.75, p.z + Math.sin(a) * rr);
        e.set((rand() - 0.5) * 0.3, rand() * 6.28, (rand() - 0.5) * 0.3);
        q.setFromEuler(e);
        mesh.setMatrixAt(i, m.compose(v, q, s));
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material && !Array.isArray(o.material)) {
        o.material.map?.dispose?.();
        o.material.dispose?.();
      }
    });
  }
}
