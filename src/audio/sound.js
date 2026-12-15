// Stone sounds synthesized with the Web Audio API (no recorded samples).
// A placed stone is a short filtered noise burst (the click) over a damped low resonance (the board).

export class Sound {
  constructor() {
    this.ctx = null;
    this.volume = 0.7;
    this.enabled = true;
  }

  _ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.value = this.volume;
    return this.ctx;
  }

  _noiseBuffer(dur) {
    const ctx = this.ctx;
    const n = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 6);
    return buf;
  }

  // strength 0..1 (placement force), delay in seconds
  stone(strength = 1, delay = 0) {
    if (!this.enabled) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    // Click: bright noise through a resonant band-pass
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(0.06);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400 + Math.random() * 500;
    bp.Q.value = 2.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9 * strength, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.08);
    // Wood body: two damped sine partials
    for (const [f, amp, decay] of [[190 + Math.random() * 20, 0.5, 0.09], [520 + Math.random() * 40, 0.18, 0.05]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f * 1.15, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.02);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(amp * strength, t + 0.003);
      og.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(og).connect(this.master);
      o.start(t);
      o.stop(t + decay + 0.02);
    }
  }

  // Captured stones being picked up: a few soft, quick clicks.
  capture(n) {
    if (!this.enabled || n <= 0) return;
    const k = Math.min(5, n);
    for (let i = 0; i < k; i++) this.stone(0.25, 0.14 + i * 0.055 + Math.random() * 0.02);
  }

  pass() {
    if (!this.enabled) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 660;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.4);
  }
}
