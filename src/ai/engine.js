// Main-thread interface to the AI worker. All AI work goes through a common interface so another engine
// (for example a native KataGo connected over a local bridge) can be added later with the same methods.

export class Engine extends EventTarget {
  constructor() {
    super();
    this.worker = null;
    this.ready = false;
    this.backend = null;
    this.pending = new Map();
    this.nextId = 1;
    this.models = null;
    this.humanReady = false;
  }

  // Loads models/models.json and starts the worker. Resolves when the main network is ready.
  async init({ base, preferBackend = 'auto' }) {
    const noModels = () => Object.assign(new Error('models.json not found'), { code: 'NO_MODELS' });
    const res = await fetch(`${base}models/models.json`, { cache: 'no-cache' });
    if (!res.ok) throw noModels();
    try {
      this.models = await res.json();
    } catch {
      throw noModels();
    }
    if (!this.models?.main?.file) throw noModels();
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this._onMessage(e.data);
    this.worker.onerror = (e) => this._emit('error', { message: e.message || 'Worker error', fatal: true });
    return new Promise((resolve, reject) => {
      this._initResolve = resolve;
      this._initReject = reject;
      this.worker.postMessage({ type: 'init', base, models: this.models, preferBackend });
    });
  }

  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  _onMessage(msg) {
    switch (msg.type) {
      case 'progress':
        this._emit('progress', msg);
        break;
      case 'ready':
        this.ready = true;
        this.backend = msg.backend;
        this._emit('ready', msg);
        this._initResolve?.(msg);
        break;
      case 'humanReady':
        this.humanReady = true;
        this._emit('humanReady', msg);
        break;
      case 'thinking':
      case 'analysis': {
        const p = this.pending.get(msg.id);
        p?.onUpdate?.(msg.analysis, msg.seconds);
        break;
      }
      case 'result': {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        p?.resolve(msg.result);
        break;
      }
      case 'error': {
        if (msg.fatal || !this.ready) {
          this._initReject?.(new Error(msg.message));
          this._emit('error', msg);
        }
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          p.reject(new Error(msg.message));
        }
        break;
      }
      default:
        break;
    }
  }

  _request(type, payload, onUpdate) {
    const id = this.nextId++;
    const promise = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, onUpdate }));
    this.worker.postMessage({ type, id, ...payload });
    return { id, promise, stop: () => this.worker.postMessage({ type: 'stop', id }) };
  }

  // Asks the AI for a move. Returns { move: {x,y}|{pass}, analysis, seconds, visits }.
  genmove(spec, levelId, { timeMs, onThinking } = {}) {
    return this._request('genmove', { spec, levelId, timeMs }, onThinking);
  }

  // Continuous analysis; onUpdate(analysis) is called periodically until stop().
  analyze(spec, { timeMs = null, onUpdate } = {}) {
    return this._request('analyze', { spec, timeMs }, onUpdate);
  }

  // Quick evaluation of a position (no search).
  evaluate(spec) {
    return this._request('evaluate', { spec }).promise;
  }

  loadHumanModel() {
    this.worker?.postMessage({ type: 'loadHuman' });
  }

  stopAll() {
    this.worker?.postMessage({ type: 'stop' });
  }
}
