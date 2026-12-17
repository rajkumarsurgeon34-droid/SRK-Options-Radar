/* SRK Options Radar — option maths (Black-Scholes, Greeks, IV, indicators) */
(function (root) {
  const SRK = (root.SRK = root.SRK || {});
  const R = 0.065; // risk-free rate (approx. India 91-day T-bill)

  function ncdf(x) {
    // Abramowitz-Stegun 7.1.26
    const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
    const s = x < 0 ? -1 : 1;
    const z = Math.abs(x) / Math.SQRT2;
    const t = 1 / (1 + p * z);
    const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-z * z);
    return 0.5 * (1 + s * y);
  }
  function npdf(x) { return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI); }

  // type: 'CE' | 'PE'; S spot, K strike, T years, v vol (decimal)
  function price(type, S, K, T, v, r = R) {
    if (T <= 0 || v <= 0) return Math.max(0, type === 'CE' ? S - K : K - S);
    const sq = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + 0.5 * v * v) * T) / (v * sq);
    const d2 = d1 - v * sq;
    return type === 'CE'
      ? S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2)
      : K * Math.exp(-r * T) * ncdf(-d2) - S * ncdf(-d1);
  }

  // Greeks per 1 unit. theta = per calendar day, vega = per 1 vol point (1%)
  function greeks(type, S, K, T, v, r = R) {
    if (T <= 0 || v <= 0) {
      const itm = type === 'CE' ? S > K : S < K;
      return { delta: itm ? (type === 'CE' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0 };
    }
    const sq = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + 0.5 * v * v) * T) / (v * sq);
    const d2 = d1 - v * sq;
    const gamma = npdf(d1) / (S * v * sq);
    const vega = (S * npdf(d1) * sq) / 100;
    let delta, theta;
    if (type === 'CE') {
      delta = ncdf(d1);
      theta = (-(S * npdf(d1) * v) / (2 * sq) - r * K * Math.exp(-r * T) * ncdf(d2)) / 365;
    } else {
      delta = ncdf(d1) - 1;
      theta = (-(S * npdf(d1) * v) / (2 * sq) + r * K * Math.exp(-r * T) * ncdf(-d2)) / 365;
    }
    return { delta, gamma, theta, vega };
  }

  // Implied vol from premium (bisection, robust). Returns decimal or null.
  function impliedVol(type, prem, S, K, T, r = R) {
    if (!(prem > 0) || T <= 0) return null;
    const intrinsic = Math.max(0, type === 'CE' ? S - K * Math.exp(-r * T) : K * Math.exp(-r * T) - S);
    if (prem <= intrinsic + 1e-6) return null;
    let lo = 0.005, hi = 4;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (price(type, S, K, T, mid, r) > prem) hi = mid; else lo = mid;
    }
    const iv = (lo + hi) / 2;
    return iv > 3.9 ? null : iv;
  }

  function ema(values, n) {
    if (values.length < n) return [];
    const k = 2 / (n + 1);
    const out = new Array(values.length).fill(null);
    let prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
    out[n - 1] = prev;
    for (let i = n; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
    return out;
  }

  function rsi(values, n = 14) {
    if (values.length <= n) return null;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = values[i] - values[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    for (let i = n + 1; i < values.length; i++) {
      const d = values[i] - values[i - 1];
      g = (g * (n - 1) + Math.max(d, 0)) / n;
      l = (l * (n - 1) + Math.max(-d, 0)) / n;
    }
    if (l === 0) return 100;
    return 100 - 100 / (1 + g / l);
  }

  // Years to expiry: NSE options expire at 15:30 IST on expiry day
  function yearsToExpiry(expiryStr, now = new Date()) {
    const d = parseExpiry(expiryStr);
    if (!d) return 0;
    const exp = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 10, 0); // 15:30 IST = 10:00 UTC
    const ms = exp - now.getTime();
    return Math.max(ms, 0) / (365 * 24 * 3600 * 1000);
  }
  const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  // "25-Dec-2025" or "2025-12-25"
  function parseExpiry(s) {
    if (!s) return null;
    let m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
    if (m) return new Date(Date.UTC(+m[3], MONTHS[m[2].toUpperCase()], +m[1]));
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return null;
  }
  function daysToExpiry(expiryStr, now = new Date()) {
    return yearsToExpiry(expiryStr, now) * 365;
  }

  SRK.bs = { R, ncdf, npdf, price, greeks, impliedVol, ema, rsi, yearsToExpiry, daysToExpiry, parseExpiry };
})(typeof window !== 'undefined' ? window : globalThis);
