/* SRK Options Radar — canvas charts (payoff diagram, OI chart) */
(function (root) {
  const SRK = (root.SRK = root.SRK || {});
  const DARK = { grid: '#24314d', txt: '#9aa8c4', acc: '#f5b301', now: '#60a5fa', bg: '#18233a', zero: '#cfd8ea', line: '#e5edf9', be: '#ffffff' };
  const LIGHT = { grid: '#c9d1de', txt: '#1f2937', acc: '#b45309', now: '#1d4ed8', bg: '#ffffff', zero: '#111827', line: '#111827', be: '#111827' };

  function setup(cv, cssH) {
    const dpr = Math.max(1, root.devicePixelRatio || 1);
    const w = cv.clientWidth || cv.parentElement.clientWidth || 600;
    const h = cssH || cv.clientHeight || 260;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px';
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g, w, h };
  }
  const fmtK = (v) => { const a = Math.abs(v); const s = v < 0 ? '-' : ''; return a >= 1e7 ? s + (a / 1e7).toFixed(1) + 'Cr' : a >= 1e5 ? s + (a / 1e5).toFixed(1) + 'L' : a >= 1e3 ? s + (a / 1e3).toFixed(1) + 'k' : s + a.toFixed(0); };

  // Payoff: P&L (₹) at expiry (green/red fill) + today's curve (blue), breakevens, spot
  function payoff(cv, m, a, opts = {}) {
    const { g, w, h } = setup(cv, opts.height || 260);
    const C = opts.light ? LIGHT : DARK;
    if (opts.light) g.font = '14px system-ui';
    const pad = { l: 52, r: 12, t: 14, b: 28 };
    const q = m.lot;
    const ys = m.pts.flatMap((p) => [p.exp * q, p.now * q]);
    let ymin = Math.min(0, ...ys), ymax = Math.max(0, ...ys);
    const span = ymax - ymin || 1; ymin -= span * 0.08; ymax += span * 0.08;
    const x0 = m.pts[0].x, x1 = m.pts[m.pts.length - 1].x;
    const X = (x) => pad.l + ((x - x0) / (x1 - x0)) * (w - pad.l - pad.r);
    const Y = (y) => pad.t + ((ymax - y) / (ymax - ymin)) * (h - pad.t - pad.b);
    g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
    g.font = (opts.light ? '14px' : '12px') + ' system-ui'; g.fillStyle = C.txt; g.strokeStyle = C.grid; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const v = ymin + ((ymax - ymin) * i) / 4, y = Y(v);
      g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke();
      g.textAlign = 'right'; g.fillText(fmtK(v), pad.l - 6, y + 4);
    }
    g.textAlign = 'center';
    for (let i = 0; i <= 4; i++) { const x = x0 + ((x1 - x0) * i) / 4; g.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center'; g.fillText(Math.round(x), i === 0 ? X(x) - 2 : X(x), h - 8); }
    // fills
    const zero = Y(0);
    for (let i = 1; i < m.pts.length; i++) {
      const p0 = m.pts[i - 1], p1 = m.pts[i];
      g.fillStyle = (p0.exp + p1.exp) / 2 >= 0 ? 'rgba(34,197,94,.22)' : 'rgba(239,68,68,.22)';
      g.beginPath(); g.moveTo(X(p0.x), zero); g.lineTo(X(p0.x), Y(p0.exp * q)); g.lineTo(X(p1.x), Y(p1.exp * q)); g.lineTo(X(p1.x), zero); g.closePath(); g.fill();
    }
    g.strokeStyle = C.zero; g.beginPath(); g.moveTo(pad.l, zero); g.lineTo(w - pad.r, zero); g.stroke();
    // expiry line
    g.lineWidth = 2.4; g.strokeStyle = C.line; g.beginPath();
    m.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.exp * q)) : g.moveTo(X(p.x), Y(p.exp * q)))); g.stroke();
    // today line
    g.lineWidth = 1.8; g.strokeStyle = C.now; g.setLineDash([6, 4]); g.beginPath();
    m.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.now * q)) : g.moveTo(X(p.x), Y(p.now * q)))); g.stroke(); g.setLineDash([]);
    // spot
    g.strokeStyle = C.acc; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(a.S), pad.t); g.lineTo(X(a.S), h - pad.b); g.stroke();
    g.fillStyle = C.acc; g.textAlign = 'left'; g.fillText('Spot ' + a.S.toFixed(0), Math.min(X(a.S) + 4, w - 80), pad.t + 10);
    // breakevens
    g.fillStyle = C.be;
    for (const be of m.breakevens) { g.beginPath(); g.arc(X(be), zero, 4, 0, 7); g.fill(); g.textAlign = 'center'; g.fillText(be.toFixed(0), X(be), zero - 8); }
    g.fillStyle = C.now; g.textAlign = 'right'; g.fillText('-- today', w - pad.r - 4, h - pad.b - 6);
  }

  // OI chart: horizontal bars, strikes on Y around ATM; CE red, PE green; buildup tag letters
  function oi(cv, a, n = 14) {
    const rows = a.rows.filter((r) => Math.abs(r.strike - a.atm) <= a.step * n);
    const rh = 26, H = rows.length * rh + 30;
    const { g, w, h } = setup(cv, H);
    g.fillStyle = '#121b2e'; g.fillRect(0, 0, w, h);
    const max = Math.max(1, ...rows.flatMap((r) => [r.ce ? r.ce.oi : 0, r.pe ? r.pe.oi : 0]));
    const mid = w / 2, half = mid - 52;
    g.font = '12px system-ui';
    rows.slice().reverse().forEach((r, i) => {
      const y = 10 + i * rh;
      const isAtm = r.strike === a.atm;
      if (isAtm) { g.fillStyle = '#2a2410'; g.fillRect(0, y - 2, w, rh); }
      const ce = r.ce ? r.ce.oi : 0, pe = r.pe ? r.pe.oi : 0;
      g.fillStyle = '#ef4444'; g.fillRect(mid - 34 - (ce / max) * half, y + 3, (ce / max) * half, rh - 10);
      g.fillStyle = '#22c55e'; g.fillRect(mid + 34, y + 3, (pe / max) * half, rh - 10);
      g.fillStyle = isAtm ? '#f5b301' : '#e5edf9'; g.textAlign = 'center'; g.font = (isAtm ? 'bold ' : '') + '12px system-ui';
      g.fillText(r.strike, mid, y + rh / 2 + 2);
      g.font = '11px system-ui'; g.fillStyle = '#9aa8c4';
      const ab = (t) => ({ 'Long Buildup': 'LB', 'Short Buildup': 'SB', 'Short Covering': 'SC', 'Long Unwinding': 'LU' }[t] || '');
      g.textAlign = 'left'; g.fillText(ab(r.ceTag), 4, y + rh / 2 + 2);
      g.textAlign = 'right'; g.fillText(ab(r.peTag), w - 4, y + rh / 2 + 2);
    });
    // spot marker
    const sorted = rows.slice().reverse();
    for (let i = 0; i < sorted.length - 1; i++) {
      const hiK = sorted[i].strike, loK = sorted[i + 1].strike;
      if (a.S <= hiK && a.S >= loK) {
        const y = 10 + i * rh + rh / 2 + ((hiK - a.S) / (hiK - loK)) * rh;
        g.strokeStyle = '#f5b301'; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]);
        break;
      }
    }
    g.fillStyle = '#9aa8c4'; g.textAlign = 'center'; g.fillText('LB long buildup · SB short buildup · SC short covering · LU long unwinding', mid, h - 6);
  }

  SRK.charts = { payoff, oi, fmtK };
})(typeof window !== 'undefined' ? window : globalThis);
