// Procedurally generated textures (no image assets): kaya board grain, chestnut bowls, tatami, shell stones.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(c, renderer, { repeat = false } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// Straight ("masame") grain running along the canvas height.
function paintGrain(ctx, w, h, seed, { base, dark, light, lines = 900, waviness = 6 }) {
  const r = rng(seed);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, light);
  g.addColorStop(0.5, base);
  g.addColorStop(1, light);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // broad colour bands
  for (let i = 0; i < 26; i++) {
    const x = r() * w;
    const bw = 20 + r() * 120;
    ctx.fillStyle = r() < 0.5 ? dark : light;
    ctx.globalAlpha = 0.04 + r() * 0.06;
    ctx.fillRect(x, 0, bw, h);
  }
  // fine grain lines
  ctx.lineCap = 'round';
  for (let i = 0; i < lines; i++) {
    const x0 = r() * w;
    const amp = r() * waviness;
    const freq = 0.5 + r() * 2.5;
    const phase = r() * Math.PI * 2;
    ctx.globalAlpha = 0.05 + r() * 0.16;
    ctx.strokeStyle = r() < 0.75 ? dark : light;
    ctx.lineWidth = 0.6 + r() * 1.6;
    ctx.beginPath();
    for (let y = 0; y <= h; y += 16) {
      const x = x0 + Math.sin((y / h) * Math.PI * freq + phase) * amp;
      if (y === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // pores
  for (let i = 0; i < 6000; i++) {
    ctx.globalAlpha = 0.05 + r() * 0.1;
    ctx.fillStyle = dark;
    ctx.fillRect(r() * w, r() * h, 1, 2 + r() * 5);
  }
  ctx.globalAlpha = 1;
}

// Board top: kaya grain plus lacquer grid lines and star points.
export function makeBoardTopTexture(layout, renderer) {
  const { size, cellW, cellH, width, depth } = layout;
  const pxPerCm = 2048 / Math.max(width, depth);
  const w = Math.round(width * pxPerCm), h = Math.round(depth * pxPerCm);
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  paintGrain(ctx, w, h, 7 + size, { base: '#d9a85e', dark: '#a8742f', light: '#e9c27f' });
  // Grid
  const ox = (width - (size - 1) * cellW) / 2;
  const oy = (depth - (size - 1) * cellH) / 2;
  ctx.strokeStyle = '#1c140c';
  ctx.globalAlpha = 0.88;
  ctx.lineWidth = Math.max(1.5, 0.09 * pxPerCm);
  ctx.beginPath();
  for (let i = 0; i < size; i++) {
    const x = (ox + i * cellW) * pxPerCm;
    const y = (oy + i * cellH) * pxPerCm;
    ctx.moveTo(x, oy * pxPerCm);
    ctx.lineTo(x, (oy + (size - 1) * cellH) * pxPerCm);
    ctx.moveTo(ox * pxPerCm, y);
    ctx.lineTo((ox + (size - 1) * cellW) * pxPerCm, y);
  }
  ctx.stroke();
  // Thicker outer frame line
  ctx.lineWidth = Math.max(2.5, 0.16 * pxPerCm);
  ctx.strokeRect(ox * pxPerCm, oy * pxPerCm, (size - 1) * cellW * pxPerCm, (size - 1) * cellH * pxPerCm);
  ctx.fillStyle = '#1c140c';
  for (const [sx, sy] of starPoints(size)) {
    ctx.beginPath();
    ctx.arc((ox + sx * cellW) * pxPerCm, (oy + sy * cellH) * pxPerCm, 0.21 * pxPerCm, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return toTexture(c, renderer);
}

export function starPoints(size) {
  if (size === 19) return [3, 9, 15].flatMap((x) => [3, 9, 15].map((y) => [x, y]));
  if (size === 13) return [[3, 3], [9, 3], [3, 9], [9, 9], [6, 6]];
  if (size === 9) return [[2, 2], [6, 2], [2, 6], [6, 6], [4, 4]];
  return [];
}

export function makeWoodTexture(renderer, seed, palette, { w = 1024, h = 1024 } = {}) {
  const c = canvas(w, h);
  paintGrain(c.getContext('2d'), w, h, seed, palette);
  return toTexture(c, renderer, { repeat: true });
}

export const KAYA = { base: '#d4a057', dark: '#9c6a2a', light: '#e6bd78' };
export const CHESTNUT = { base: '#6b4024', dark: '#3d2210', light: '#8a5634', lines: 700, waviness: 10 };

// Tatami: woven rush with a cloth border along one edge.
export function makeTatamiTexture(renderer) {
  const w = 1024, h = 2048;
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const r = rng(99);
  ctx.fillStyle = '#9c9a63';
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 6) {
    ctx.fillStyle = r() < 0.5 ? '#a8a56d' : '#8e8c57';
    ctx.globalAlpha = 0.55;
    ctx.fillRect(0, y, w, 3);
  }
  for (let i = 0; i < 4000; i++) {
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = r() < 0.5 ? '#6f6d3e' : '#c3c088';
    ctx.fillRect(r() * w, r() * h, 1 + r() * 30, 1);
  }
  // weave threads
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#5c5a33';
  for (let x = 40; x < w; x += 92) ctx.fillRect(x, 0, 2, h);
  // heri (border cloth)
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#243049';
  ctx.fillRect(0, 0, 54, h);
  ctx.fillStyle = '#31406a';
  for (let y = 0; y < h; y += 14) ctx.fillRect(10, y, 34, 4);
  return toTexture(c, renderer, { repeat: true });
}

// Clamshell white stone: fine concentric growth stripes.
export function makeShellTexture(renderer) {
  const s = 512;
  const c = canvas(s, s);
  const ctx = c.getContext('2d');
  const r = rng(5);
  ctx.fillStyle = '#f4f1e9';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    const y = (i / 70) * s + (r() - 0.5) * 3;
    ctx.globalAlpha = 0.05 + r() * 0.09;
    ctx.strokeStyle = r() < 0.7 ? '#cfc8b6' : '#ffffff';
    ctx.lineWidth = 1 + r() * 2.5;
    ctx.beginPath();
    for (let x = 0; x <= s; x += 16) {
      const yy = y + Math.sin((x / s) * Math.PI) * 18;
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return toTexture(c, renderer);
}
