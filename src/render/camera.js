// Camera presets and smooth transitions between them.
import * as THREE from 'three';

export const CAMERA_PRESETS = ['player', 'top', 'angled', 'opponent'];

export function presetPosition(name, layout, playerSide = 1) {
  // Scale with board size, but keep some of the room in view on small boards.
  const k = 0.3 + 0.7 * (layout.depth / 45);
  switch (name) {
    case 'top':
      return { pos: new THREE.Vector3(0, 118 * k, 0.01 * playerSide), target: new THREE.Vector3(0, 0, 0) };
    case 'angled':
      return { pos: new THREE.Vector3(-60 * k, 72 * k, 66 * k * playerSide), target: new THREE.Vector3(0, -3, 0) };
    case 'opponent':
      return { pos: new THREE.Vector3(0, 88 * k, -66 * k * playerSide), target: new THREE.Vector3(0, -3, -1 * k * playerSide) };
    case 'player':
    default:
      return { pos: new THREE.Vector3(0, 88 * k, 66 * k * playerSide), target: new THREE.Vector3(0, -3, 1 * k * playerSide) };
  }
}

export class CameraRig {
  constructor(camera, controls, onChange) {
    this.camera = camera;
    this.controls = controls;
    this.onChange = onChange;
    this.anim = null;
  }

  goTo({ pos, target }, { instant = false, duration = 700 } = {}) {
    if (instant) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.onChange();
      return;
    }
    this.anim = {
      start: performance.now(),
      duration,
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: pos,
      toTarget: target,
    };
  }

  tick(now) {
    if (!this.anim) return false;
    const a = this.anim;
    const t = Math.min(1, (now - a.start) / a.duration);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    this.camera.position.lerpVectors(a.fromPos, a.toPos, e);
    this.controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
    this.controls.update();
    if (t >= 1) this.anim = null;
    return true;
  }
}
