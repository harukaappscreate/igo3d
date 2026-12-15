// Board overlay drawn into a transparent canvas texture just above the board surface:
// coordinates, ownership heat map, territory marks and candidate moves.
import * as THREE from 'three';
import { colLabel, rowLabel } from '../core/coords.js';
import { BLACK, WHITE } from '../core/board.js';

export class Overlay {
  constructor(scene, layout, renderer) {
    this.scene = scene;
    this.layout = layout;
    const px = 2048 / Math.max(layout.width, layout.depth);
    this.pxPerCm = px;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(layout.width * px);
    this.canvas.height = Math.round(layout.depth * px);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const mat = new THREE.MeshBasicMaterial({
      map: this.texture, transparent: true, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(layout.width, layout.depth), mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = 0.015;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.state = { coords: false, ownership: null, territory: null, candidates: null, board: null, toPlay: BLACK, numbers: null };
    this.dirty = true;
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.dirty = true;
  }

  _xy(x, y) {
    const L = this.layout;
    const p = L.pointToWorld(x, y);
    return [(p.x + L.width / 2) * this.pxPerCm, (p.z + L.depth / 2) * this.pxPerCm];
  }

  redrawIfDirty() {
    if (!this.dirty) return;
    this.dirty = false;
    const { ctx } = this;
    const L = this.layout;
    const S = L.size;
    const px = this.pxPerCm;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const st = this.state;
    const cw = L.cellW * px, ch = L.cellH * px;

    if (st.ownership) {
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const v = st.ownership[y * S + x]; // +1 white, -1 black
          const a = Math.min(1, Math.abs(v)) * 0.55;
          if (a < 0.04) continue;
          const [cx, cy] = this._xy(x, y);
          ctx.fillStyle = v > 0 ? `rgba(250,248,240,${a})` : `rgba(18,18,22,${a})`;
          ctx.fillRect(cx - cw / 2, cy - ch / 2, cw, ch);
        }
    }

    if (st.territory && st.board) {
      const b = st.board;
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const o = st.territory[y * S + x];
          if (!o) continue;
          const stone = b.colors[b.loc(x, y)];
          if (stone === o) continue; // live stone of the owner
          const [cx, cy] = this._xy(x, y);
          const s = cw * 0.36;
          ctx.fillStyle = o === BLACK ? '#151518' : '#f7f4ec';
          ctx.strokeStyle = o === BLACK ? '#f7f4ec' : '#151518';
          ctx.lineWidth = px * 0.05;
          ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
          ctx.strokeRect(cx - s / 2, cy - s / 2, s, s);
        }
    }

    if (st.candidates && st.candidates.length) {
      const best = st.candidates[0];
      const maxVisits = Math.max(...st.candidates.map((c) => c.visits || 1));
      const fontPx = Math.round(Math.min(cw, ch) * 0.27);
      st.candidates.forEach((c, i) => {
        if (c.pass) return;
        const [cx, cy] = this._xy(c.x, c.y);
        const r = Math.min(cw, ch) * 0.44;
        const share = (c.visits || 1) / maxVisits;
        const drop = (best.winrate ?? 0) - (c.winrate ?? 0);
        // gold for the best move, then fading toward a cool grey for worse ones
        let fill;
        if (i === 0) fill = 'rgba(214,162,78,0.92)';
        else if (drop < 0.02) fill = 'rgba(150,180,120,0.85)';
        else if (drop < 0.07) fill = 'rgba(120,140,170,0.8)';
        else fill = 'rgba(110,110,120,0.7)';
        ctx.globalAlpha = 0.45 + 0.55 * share;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.globalAlpha = 1;
        if (i === 0) {
          ctx.lineWidth = px * 0.08;
          ctx.strokeStyle = '#1f2b45';
          ctx.stroke();
        }
        ctx.fillStyle = '#10141f';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `600 ${fontPx}px system-ui, sans-serif`;
        const wr = c.winrate != null ? `${Math.round(c.winrate * 100)}` : '';
        ctx.fillText(wr, cx, cy - fontPx * 0.45);
        ctx.font = `${Math.round(fontPx * 0.8)}px system-ui, sans-serif`;
        const sub = c.lead != null ? `${c.lead >= 0 ? '+' : ''}${c.lead.toFixed(1)}` : '';
        ctx.fillText(sub, cx, cy + fontPx * 0.55);
      });
    }

    if (st.numbers && st.board) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fontPx = Math.round(Math.min(cw, ch) * 0.38);
      ctx.font = `500 ${fontPx}px "Hiragino Mincho ProN","Yu Mincho",serif`;
      for (const n of st.numbers) {
        const [cx, cy] = this._xy(n.x, n.y);
        const stone = st.board.colors[st.board.loc(n.x, n.y)];
        if (stone !== BLACK && stone !== WHITE) continue;
        ctx.fillStyle = stone === BLACK ? '#f3efe4' : '#1a1a1d';
        ctx.fillText(String(n.n), cx, cy + fontPx * 0.04);
      }
    }

    if (st.coords) {
      ctx.fillStyle = 'rgba(40,24,10,0.75)';
      ctx.font = `500 ${Math.round(L.margin * px * 0.5)}px "Hiragino Mincho ProN","Yu Mincho",serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const m = L.margin * px * 0.5;
      for (let i = 0; i < S; i++) {
        const [cx] = this._xy(i, 0);
        const [, cy] = this._xy(0, i);
        ctx.fillText(colLabel(i), cx, m);
        ctx.fillText(colLabel(i), cx, this.canvas.height - m);
        ctx.fillText(rowLabel(i, S), m, cy);
        ctx.fillText(rowLabel(i, S), this.canvas.width - m, cy);
      }
    }
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}

export { WHITE };
