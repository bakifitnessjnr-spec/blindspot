// Candlestick blocks with volume underneath, drawn on a canvas.
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const fmtPrice = (p) => '$' + (p >= 1 ? p.toLocaleString('en-US', { maximumFractionDigits: 4 }) : p.toPrecision(4));

export function drawCandles(canvas, data, { marker = null, animate = true, readout = null } = {}) {
  const dpr = devicePixelRatio || 1;
  const W = canvas.clientWidth || 300, H = canvas.clientHeight || 120;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  if (!data.length) return;
  const max = Math.max(...data.map((c) => c.h)), min = Math.min(...data.map((c) => c.l)), vmax = Math.max(...data.map((c) => c.v)) || 1;
  const vh = H * 0.18, ph = H - vh - 6;
  const y = (p) => 3 + (max === min ? ph / 2 : ((max - p) / (max - min)) * ph);
  const step = W / data.length, bw = Math.max(1, step * 0.66);
  const paint = (k) => {
    g.clearRect(0, 0, W, H);
    data.forEach((c, i) => {
      const t = Math.min(1, Math.max(0, k * 1.6 - (i / data.length) * 0.6));
      if (!t) return;
      const x = i * step + (step - bw) / 2, up = c.c >= c.o, mid = y((c.o + c.c) / 2);
      g.fillStyle = up ? '#0b8a63' : '#d0362c';
      g.fillRect(x + bw / 2 - 0.5, mid + (y(c.h) - mid) * t, 1, (y(c.l) - y(c.h)) * t);
      const top = y(Math.max(c.o, c.c)), h = Math.max(1, y(Math.min(c.o, c.c)) - top);
      g.fillRect(x, mid + (top - mid) * t, bw, h * t);
      g.globalAlpha = 0.35; const v = (c.v / vmax) * vh * t; g.fillRect(x, H - v, bw, v); g.globalAlpha = 1;
    });
    if (marker !== null) { g.strokeStyle = '#4a35d4'; g.setLineDash([4, 3]); g.beginPath(); const x = marker * step + step / 2; g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.setLineDash([]); }
  };
  cancelAnimationFrame(canvas._raf);
  if (!animate || still()) paint(1);
  else {
    const t0 = performance.now();
    const tick = (now) => { const k = Math.min(1, (now - t0) / 700); paint(k); if (k < 1) canvas._raf = requestAnimationFrame(tick); };
    canvas._raf = requestAnimationFrame(tick);
  }
  if (readout) canvas.onpointermove = (e) => {
    const c = data[Math.min(data.length - 1, Math.max(0, Math.floor((e.offsetX / W) * data.length)))];
    readout.textContent = `${new Date(c.t * 1000).toLocaleString()}: open ${fmtPrice(c.o)}, high ${fmtPrice(c.h)}, low ${fmtPrice(c.l)}, close ${fmtPrice(c.c)}, volume $${Math.round(c.v).toLocaleString('en-US')}`;
  };
}
