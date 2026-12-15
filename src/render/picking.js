// Pointer handling: hover and click on board intersections, distinguishing clicks from camera drags.
import * as THREE from 'three';

export class Picker {
  constructor(dom, camera, getTarget, { onHover, onClick }) {
    this.dom = dom;
    this.camera = camera;
    this.getTarget = getTarget; // () => { mesh, layout }
    this.onHover = onHover;
    this.onClick = onClick;
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.down = null;
    this.enabled = true;
    this._move = (e) => this._onMove(e);
    this._down = (e) => {
      this.down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    };
    this._up = (e) => this._onUp(e);
    this._leave = () => this.onHover(null);
    dom.addEventListener('pointermove', this._move);
    dom.addEventListener('pointerdown', this._down);
    dom.addEventListener('pointerup', this._up);
    dom.addEventListener('pointerleave', this._leave);
  }

  pick(clientX, clientY) {
    const t = this.getTarget();
    if (!t) return null;
    const r = this.dom.getBoundingClientRect();
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const hit = this.ray.intersectObject(t.mesh, false)[0];
    if (!hit) return null;
    return t.layout.worldToPoint(hit.point.x, hit.point.z);
  }

  _onMove(e) {
    if (!this.enabled || e.pointerType === 'touch') return;
    if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) {
      this.onHover(null);
      return;
    }
    this.onHover(this.pick(e.clientX, e.clientY));
  }

  _onUp(e) {
    const d = this.down;
    this.down = null;
    if (!this.enabled || !d || e.button > 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    if (performance.now() - d.t > 700) return;
    const p = this.pick(e.clientX, e.clientY);
    if (p) this.onClick(p, e);
  }

  dispose() {
    this.dom.removeEventListener('pointermove', this._move);
    this.dom.removeEventListener('pointerdown', this._down);
    this.dom.removeEventListener('pointerup', this._up);
    this.dom.removeEventListener('pointerleave', this._leave);
  }
}
