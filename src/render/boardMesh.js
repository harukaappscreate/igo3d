// The go board (goban): a thick kaya block on four gardenia-shaped legs, sized like a real board
// (cells 2.20 cm wide and 2.37 cm deep). 1 world unit = 1 cm. The board top is at y = 0.
import * as THREE from 'three';
import { makeBoardTopTexture, makeWoodTexture, KAYA } from './textures.js';

export function boardLayout(size) {
  const cellW = 2.2;
  const cellH = 2.37;
  const margin = size === 19 ? 1.45 : 1.75;
  const width = (size - 1) * cellW + 2 * margin;
  const depth = (size - 1) * cellH + 2 * margin;
  const thickness = size === 19 ? 15 : size === 13 ? 11 : 9;
  const legH = size === 19 ? 9 : 8;
  const layout = {
    size, cellW, cellH, margin, width, depth, thickness, legH,
    floorY: -(thickness + legH),
    pointToWorld(x, y, out = new THREE.Vector3()) {
      return out.set((x - (size - 1) / 2) * cellW, 0, (y - (size - 1) / 2) * cellH);
    },
    worldToPoint(wx, wz) {
      const fx = wx / cellW + (size - 1) / 2;
      const fy = wz / cellH + (size - 1) / 2;
      const x = Math.round(fx), y = Math.round(fy);
      if (x < 0 || y < 0 || x >= size || y >= size) return null;
      // Require the pointer to be reasonably close to the intersection.
      if (Math.abs(fx - x) > 0.5 || Math.abs(fy - y) > 0.5) return null;
      return { x, y };
    },
  };
  return layout;
}

function legGeometry(h, r) {
  // Gardenia ("kuchinashi") leg: wide shoulder, narrow waist, flared foot.
  const pts = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = -t * h;
    const bulb = Math.sin(Math.min(1, t / 0.7) * Math.PI) * 0.35;
    const waist = t > 0.7 ? 0.55 + (t - 0.7) * 1.2 : 0.7 - t * 0.2;
    pts.push(new THREE.Vector2(r * (waist + bulb), y));
  }
  pts.push(new THREE.Vector2(0, -h));
  pts.unshift(new THREE.Vector2(0, 0));
  return new THREE.LatheGeometry(pts, 32);
}

export function createBoard(layout, renderer) {
  const group = new THREE.Group();
  group.name = 'board';
  const topTex = makeBoardTopTexture(layout, renderer);
  const sideTex = makeWoodTexture(renderer, 31, KAYA, { w: 1024, h: 512 });
  sideTex.repeat.set(1, 0.6);
  const endTex = makeWoodTexture(renderer, 47, { ...KAYA, waviness: 18, lines: 1200 }, { w: 512, h: 512 });
  endTex.rotation = Math.PI / 2;
  endTex.center.set(0.5, 0.5);

  const topMat = new THREE.MeshPhysicalMaterial({
    map: topTex, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.35, sheen: 0.2, sheenColor: new THREE.Color('#ffe2b0'),
  });
  const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.62 });
  const endMat = new THREE.MeshStandardMaterial({ map: endTex, roughness: 0.7, color: '#e8d6b8' });
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  const geo = new THREE.BoxGeometry(layout.width, layout.thickness, layout.depth);
  const mats = [sideMat, sideMat, topMat, endMat, endMat, endMat];
  const block = new THREE.Mesh(geo, mats);
  block.position.y = -layout.thickness / 2;
  block.castShadow = true;
  block.receiveShadow = true;
  group.add(block);

  // Slight chamfer highlight: a thin darker band just under the top edge.
  const bandGeo = new THREE.BoxGeometry(layout.width + 0.02, 0.25, layout.depth + 0.02);
  const band = new THREE.Mesh(bandGeo, new THREE.MeshStandardMaterial({ color: '#b07a37', roughness: 0.6 }));
  band.position.y = -0.18;
  group.add(band);

  const legGeo = legGeometry(layout.legH, Math.min(layout.width, layout.depth) * 0.085);
  const legMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.6, color: '#f2dcb4' });
  const ix = layout.width / 2 - layout.width * 0.17;
  const iz = layout.depth / 2 - layout.depth * 0.17;
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const leg = new THREE.Mesh(legGeo, legMat);
    leg.position.set(sx * ix, -layout.thickness, sz * iz);
    leg.castShadow = true;
    leg.receiveShadow = true;
    group.add(leg);
  }

  // Invisible plane for pointer picking at the board surface.
  const pickPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.width, layout.depth),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  pickPlane.rotation.x = -Math.PI / 2;
  pickPlane.position.y = 0.01;
  pickPlane.name = 'pickPlane';
  group.add(pickPlane);

  return {
    group,
    pickPlane,
    dispose() {
      group.traverse((o) => {
        o.geometry?.dispose?.();
        const m = o.material;
        for (const mm of Array.isArray(m) ? m : m ? [m] : []) {
          mm.map?.dispose?.();
          mm.dispose?.();
        }
      });
    },
  };
}
