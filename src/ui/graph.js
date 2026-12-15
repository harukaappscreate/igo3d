// Win-rate graph across the game. Black's win rate is drawn from the top (black) to the bottom (white).

export class WinGraph {
  constructor(canvas, { onSelect }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.data = []; // index -> black win rate (0..1) or undefined
    this.total = 0;
    this.current = 0;
    canvas.addEventListener('click', (e) => {
      const r = canvas.getBoundingClientRect();
      const n = Math.max(1, this.total);
      const i = Math.round(((e.clientX - r.left) / r.width) * n);
      onSelect(Math.max(0, Math.min(this.total, i)));
    });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  set(data, total, current) {
    this.data = data;
    this.total = total;
    this.current = current;
    this.draw();
  }

  draw() {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(243,240,232,0.92)';
    ctx.fillRect(0, 0, w, h);
    const n = Math.max(1, this.total);
    const X = (i) => (i / n) * w;
    const Y = (b) => (1 - b) * h; // b = black win rate; black area grows from the bottom
    // black area
    const pts = [];
    for (let i = 0; i <= this.total; i++) if (this.data[i] != null) pts.push([X(i), Y(this.data[i])]);
    if (pts.length) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], h);
      for (const [x, y] of pts) ctx.lineTo(x, y);
      ctx.lineTo(pts[pts.length - 1][0], h);
      ctx.closePath();
      ctx.fillStyle = '#1d1d21';
      ctx.fill();
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.strokeStyle = '#d6a24e';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // 50% line
    ctx.strokeStyle = 'rgba(214,162,78,0.7)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // current move
    const cx = X(this.current);
    ctx.strokeStyle = '#b4563d';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    ctx.stroke();
  }
}
