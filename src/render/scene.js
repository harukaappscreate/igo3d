// The 3D view: renderer, room, lighting, camera controls, and the board with its stones, bowls and overlay.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { boardLayout, createBoard } from './boardMesh.js';
import { StoneLayer } from './stones.js';
import { Bowls } from './bowls.js';
import { Overlay } from './overlays.js';
import { makeTatamiTexture } from './textures.js';
import { CameraRig, presetPosition } from './camera.js';
import { Picker } from './picking.js';

export class View3D {
  constructor(container, { onHover, onClick, reducedMotion = false } = {}) {
    this.container = container;
    this.reducedMotion = reducedMotion;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Go board');
    this.renderer = renderer;

    const scene = new THREE.Scene();
    const bg = new THREE.Color('#1c1a17');
    scene.background = bg;
    scene.fog = new THREE.Fog(bg, 160, 340);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.55;
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(38, 1, 1, 1000);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = !reducedMotion;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 220;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.addEventListener('change', () => (this.needsRender = true));
    this.rig = new CameraRig(this.camera, this.controls, () => (this.needsRender = true));

    // Lighting: warm key light from the upper left, cool fill, soft ambient.
    const key = new THREE.DirectionalLight('#ffe7c4', 2.4);
    key.position.set(-40, 90, 35);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -70;
    key.shadow.camera.right = 70;
    key.shadow.camera.top = 70;
    key.shadow.camera.bottom = -70;
    key.shadow.camera.near = 10;
    key.shadow.camera.far = 220;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    scene.add(key);
    const fill = new THREE.DirectionalLight('#c9d6ff', 0.35);
    fill.position.set(50, 40, -30);
    scene.add(fill);
    scene.add(new THREE.HemisphereLight('#fff4e0', '#3a3426', 0.45));

    // Tatami floor
    const tatami = makeTatamiTexture(renderer);
    tatami.repeat.set(2.2, 1.1);
    // Put the border cloth between mats, away from the board (mat boundaries at x = ±91 cm).
    tatami.offset.set(0.4005, 0.25);
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ map: tatami, roughness: 0.92, color: '#d6d2b0' }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    scene.add(this.floor);

    this.picker = new Picker(renderer.domElement, this.camera, () => this.board && { mesh: this.board.pickPlane, layout: this.layout }, {
      onHover: (p) => onHover?.(p),
      onClick: (p, e) => onClick?.(p, e),
    });

    this.needsRender = true;
    this.cameraPreset = 'player';
    this.playerSide = 1;
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  // (Re)builds the board for a size. Keeps the camera preset.
  setBoardSize(size) {
    if (this.layout && this.layout.size === size) return;
    this.board?.dispose();
    this.stones?.dispose();
    this.bowls?.dispose();
    this.overlay?.dispose();
    if (this.board) this.scene.remove(this.board.group);
    this.layout = boardLayout(size);
    this.board = createBoard(this.layout, this.renderer);
    this.scene.add(this.board.group);
    this.floor.position.y = this.layout.floorY;
    this.stones = new StoneLayer(this.scene, this.layout, this.renderer, { reducedMotion: this.reducedMotion });
    this.bowls = new Bowls(this.scene, this.layout, this.renderer);
    this.overlay = new Overlay(this.scene, this.layout, this.renderer);
    this.setCamera(this.cameraPreset, { instant: true });
    this.needsRender = true;
  }

  // Narrow (portrait) views need the camera further away to fit the board's width.
  _distanceFactor() {
    const a = this.camera.aspect;
    return a < 1.1 ? Math.min(2.4, Math.pow(1.1 / a, 0.62)) : 1;
  }

  setCamera(name, { instant = false } = {}) {
    this.cameraPreset = name;
    if (!this.layout) return;
    const preset = presetPosition(name, this.layout, this.playerSide);
    const f = this._distanceFactor();
    this._appliedFactor = f;
    preset.pos.sub(preset.target).multiplyScalar(f).add(preset.target);
    this.rig.goTo(preset, { instant: instant || this.reducedMotion });
    this.needsRender = true;
  }

  // side = 1: view from black's side (near bowl is black); -1: view from white's side.
  setPlayerSide(side, { animate = true } = {}) {
    if (this.playerSide === side) return;
    this.playerSide = side;
    this.setCamera(this.cameraPreset, { instant: !animate });
  }

  updateStones(board, opts) {
    this.stones.update(board, opts);
    this.needsRender = true;
  }

  setPrisoners(prisoners) {
    this.bowls.setPrisoners(prisoners);
    this.needsRender = true;
  }

  setGhost(point, color) {
    this.stones.setGhost(point, color);
    this.needsRender = true;
  }

  setOverlay(patch) {
    this.overlay.set(patch);
    this.needsRender = true;
  }

  // Pixels of interface covering the canvas: the side panel on the right (wide screens)
  // or the panel and move bar at the bottom (narrow screens).
  setInsets({ right = 0, bottom = 0 }) {
    this.rightInset = right;
    this.bottomInset = bottom;
    this.resize();
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    // Keep the whole board in view on narrow screens.
    this.camera.fov = w / h < 0.8 ? 56 : 36;
    // Centre the board in the area not covered by the interface: render a window of a virtual canvas
    // that is larger by the covered amount, so the projection centre moves into the free area.
    const right = this.rightInset || 0;
    const bottom = this.bottomInset || 0;
    if (right > 0 || bottom > 0) {
      this.camera.aspect = (w + right) / (h + bottom);
      this.camera.setViewOffset(w + right, h + bottom, right, bottom, w, h);
    } else {
      this.camera.aspect = w / h;
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();
    // Re-frame the board when the screen shape changes a lot (e.g. rotating a phone).
    if (this.layout && this._appliedFactor && Math.abs(this._distanceFactor() - this._appliedFactor) > 0.15) {
      this.setCamera(this.cameraPreset, { instant: true });
    }
    this.needsRender = true;
  }

  _loop(now) {
    requestAnimationFrame(this._loop);
    let active = false;
    if (this.rig.tick(now)) active = true;
    if (this.controls.enableDamping && this.controls.update()) active = true;
    if (this.stones && this.stones.tick(now)) active = true;
    if (this.overlay) this.overlay.redrawIfDirty();
    if (active || this.needsRender) {
      this.needsRender = false;
      this.renderer.render(this.scene, this.camera);
    }
  }

  // Renders one frame immediately (used for screenshots/tests).
  renderNow() {
    this.overlay?.redrawIfDirty();
    this.renderer.render(this.scene, this.camera);
  }
}
