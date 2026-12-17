/* SRK Options Radar — data layer
   Live: NSE option chain + Yahoo daily candles.
   Transport: Android (Capacitor native HTTP, no CORS) | Windows & web dashboard (local Node server /api/*).
   Falls back to clearly-labelled DEMO data when live data can't be reached. */
(function (root) {
  const SRK = (root.SRK = root.SRK || {});
  const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

  const INDICES = {
    NIFTY: { yahoo: '^NSEI', lot: 65, demoSpot: 25800, step: 50 },
    BANKNIFTY: { yahoo: '^NSEBANK', lot: 30, demoSpot: 58000, step: 100 },
    FINNIFTY: { yahoo: 'NIFTY_FIN_SERVICE.NS', lot: 60, demoSpot: 27200, step: 50 },
    MIDCPNIFTY: { yahoo: 'NIFTY_MID_SELECT.NS', lot: 120, demoSpot: 13400, step: 25 },
  };
  const SCREENER = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY',
    'TCS', 'SBIN', 'AXISBANK', 'KOTAKBANK', 'LT', 'ITC', 'BHARTIARTL', 'MARUTI', 'BAJFINANCE', 'HINDUNILVR',
    'SUNPHARMA', 'TATASTEEL'];
  const STOCK_DEMO = { RELIANCE: [1550, 10], HDFCBANK: [1000, 5], ICICIBANK: [1380, 10], INFY: [1620, 20], TCS: [3250, 20],
    SBIN: [970, 5], AXISBANK: [1260, 10], KOTAKBANK: [2150, 10], LT: [4050, 20], ITC: [405, 2.5], BHARTIARTL: [2100, 20],
    MARUTI: [16500, 100], BAJFINANCE: [1020, 10], HINDUNILVR: [2350, 20], SUNPHARMA: [1800, 10], TATASTEEL: [170, 2.5] };

  const isIndex = (s) => !!INDICES[s];
  const isNative = () => !!(root.Capacitor && root.Capacitor.isNativePlatform && root.Capacitor.isNativePlatform());

  // ---------- transport ----------
  let serverOk = null;
  async function hasServer() {
    if (serverOk !== null) return serverOk;
    if (location.protocol === 'file:' || location.protocol === 'about:') return (serverOk = false);
    try {
      const r = await fetch('/api/ping', { cache: 'no-store' });
      serverOk = r.ok && (await r.json()).app === 'srk-options-radar';
    } catch (e) { serverOk = false; }
    return serverOk;
  }

  async function nativeGet(url, headers = {}) {
    const Http = root.Capacitor.Plugins.CapacitorHttp;
    const res = await Http.request({ url, method: 'GET', headers: Object.assign({ 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, headers), responseType: 'json', connectTimeout: 12000, readTimeout: 15000 });
    if (res.status < 200 || res.status >= 300) throw new Error('HTTP ' + res.status);
    let d = res.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { /* html */ } }
    return d;
  }

  let nseWarmAt = 0;
  async function nseGet(path) {
    if (isNative()) {
      if (Date.now() - nseWarmAt > 4 * 60 * 1000) {
        try { await nativeGet('https://www.nseindia.com/option-chain', { Accept: 'text/html' }); } catch (e) { /* cookies may still be set */ }
        nseWarmAt = Date.now();
      }
      return nativeGet('https://www.nseindia.com' + path, { Accept: 'application/json, text/plain, */*', Referer: 'https://www.nseindia.com/option-chain' });
    }
    if (await hasServer()) {
      const r = await fetch('/api/nse?path=' + encodeURIComponent(path), { cache: 'no-store' });
      if (!r.ok) throw new Error('NSE ' + r.status);
      return r.json();
    }
    throw new Error('no-live-transport');
  }

  async function yahooCandles(sym) {
    const ysym = INDICES[sym] ? INDICES[sym].yahoo : sym + '.NS';
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ysym) + '?range=1y&interval=1d';
    let d;
    if (isNative()) d = await nativeGet(url, { Accept: 'application/json' });
    else if (await hasServer()) { const r = await fetch('/api/candles?sym=' + encodeURIComponent(ysym)); if (!r.ok) throw new Error('candles ' + r.status); d = await r.json(); }
    else throw new Error('no-live-transport');
    const res = d && d.chart && d.chart.result && d.chart.result[0];
    if (!res) throw new Error('no candles');
    const close = res.indicators.quote[0].close;
    return close.filter((x) => x != null);
  }

  // ---------- NSE parsing ----------
  const num = (x) => { const n = parseFloat(x); return isFinite(n) ? n : 0; };
  function leg(o) {
    if (!o) return null;
    return { ltp: num(o.lastPrice), iv: num(o.impliedVolatility), oi: num(o.openInterest), chgOi: num(o.changeinOpenInterest),
      vol: num(o.totalTradedVolume), chg: num(o.change), bid: num(o.bidprice ?? o.buyPrice1), ask: num(o.askPrice ?? o.sellPrice1) };
  }
  function parseChain(json, expiry) {
    const rec = json && (json.records || json);
    const data = (rec && rec.data) || (json && json.filtered && json.filtered.data) || [];
    let spot = num(rec && rec.underlyingValue);
    const rows = [];
    for (const r of data) {
      const e = r.expiryDate || r.expiryDates || (r.CE && (r.CE.expiryDate || r.CE.expiryDates)) || (r.PE && (r.PE.expiryDate || r.PE.expiryDates));
      if (expiry && e && e !== expiry) continue;
      if (!spot) spot = num((r.CE && r.CE.underlyingValue) || (r.PE && r.PE.underlyingValue));
      rows.push({ strike: num(r.strikePrice), ce: leg(r.CE), pe: leg(r.PE) });
    }
    rows.sort((a, b) => a.strike - b.strike);
    return { spot, rows, expiries: (rec && rec.expiryDates) || [] };
  }

  async function nseExpiries(sym) {
    try {
      const j = await nseGet('/api/option-chain-contract-info?symbol=' + encodeURIComponent(sym));
      if (j && j.expiryDates && j.expiryDates.length) return j.expiryDates;
    } catch (e) { /* try legacy */ }
    const j = await nseGet((isIndex(sym) ? '/api/option-chain-indices?symbol=' : '/api/option-chain-equities?symbol=') + encodeURIComponent(sym));
    return parseChain(j).expiries;
  }

  async function nseChain(sym, expiry) {
    const type = isIndex(sym) ? 'Indices' : 'Equity';
    try {
      const j = await nseGet('/api/option-chain-v3?type=' + type + '&symbol=' + encodeURIComponent(sym) + '&expiry=' + encodeURIComponent(expiry));
      const c = parseChain(j, expiry);
      if (c.rows.length) return c;
    } catch (e) { /* legacy */ }
    const j = await nseGet((isIndex(sym) ? '/api/option-chain-indices?symbol=' : '/api/option-chain-equities?symbol=') + encodeURIComponent(sym));
    return parseChain(j, expiry);
  }

  // ---------- DEMO data (synthetic, for offline / preview) ----------
  function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function demoInfo(sym) {
    if (INDICES[sym]) return { spot: INDICES[sym].demoSpot, step: INDICES[sym].step };
    const s = STOCK_DEMO[sym] || [500 + (hash(sym) % 3000), 10];
    return { spot: s[0], step: s[1] };
  }
  function demoExpiries(sym, now = new Date()) {
    // Weekly Tuesdays for NIFTY, last-Tuesday monthlies for the rest, plus quarterlies
    const out = [];
    const fmt = (d) => String(d.getUTCDate()).padStart(2, '0') + '-' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + '-' + d.getUTCFullYear();
    const lastTue = (y, m) => { const d = new Date(Date.UTC(y, m + 1, 0)); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1); return d; };
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (sym === 'NIFTY') {
      const d = new Date(today); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
      for (let i = 0; i < 5; i++) { out.push(new Date(d)); d.setUTCDate(d.getUTCDate() + 7); }
    }
    for (let k = 0; k < 3; k++) { const d = lastTue(today.getUTCFullYear(), today.getUTCMonth() + k); if (d >= today) out.push(d); }
    for (const m of [2, 5, 8, 11]) { const y = today.getUTCFullYear() + (m < today.getUTCMonth() + 3 ? 1 : 0); out.push(lastTue(y, m)); }
    const uniq = [...new Map(out.map((d) => [d.getTime(), d])).values()].sort((a, b) => a - b);
    return uniq.slice(0, 10).map(fmt);
  }
  function demoChain(sym, expiry, now = new Date()) {
    const { spot: base, step } = demoInfo(sym);
    const rnd = seeded(hash(sym) ^ Math.floor(now.getTime() / 60000)); // changes each minute
    const drift = (rnd() - 0.5) * 0.012;
    const spot = Math.round(base * (1 + drift) * 100) / 100;
    const T = Math.max(SRK.bs.yearsToExpiry(expiry, now), 0.5 / 365);
    const dte = T * 365;
    const baseIv = (isIndex(sym) ? 0.12 : 0.24) * (dte < 3 ? 1.12 : 1) * (0.9 + rnd() * 0.25) * (0.94 + (hash(expiry) % 13) / 100);
    const atm = Math.round(spot / step) * step;
    const n = 30;
    const tilt = rnd() - 0.5; // >0 more put writing (bullish)
    const rows = [];
    for (let i = -n; i <= n; i++) {
      const K = atm + i * step;
      if (K <= 0) continue;
      const m = Math.log(K / spot);
      const ivK = Math.max(0.05, baseIv * (1 - 0.9 * m + 6 * m * m));
      const shape = Math.exp(-Math.pow(i / 12, 2));
      const wall = (x) => (Math.abs(i - x) < 0.5 ? 1.8 : 1);
      const ceOi = Math.round((isIndex(sym) ? 80000 : 2000) * shape * (i >= 0 ? 1.3 : 0.4) * (1 - tilt * 0.6) * wall(Math.round(6 + tilt * 4)) * (0.7 + rnd() * 0.6));
      const peOi = Math.round((isIndex(sym) ? 80000 : 2000) * shape * (i <= 0 ? 1.3 : 0.4) * (1 + tilt * 0.6) * wall(-Math.round(6 - tilt * 4)) * (0.7 + rnd() * 0.6));
      const mk = (type, oi) => {
        const p = SRK.bs.price(type, spot, K, T, ivK);
        const ltp = Math.max(0.05, Math.round(p * 20) / 20);
        return { ltp, iv: +(ivK * 100).toFixed(2), oi, chgOi: Math.round(oi * (rnd() - 0.45) * 0.4), vol: Math.round(oi * rnd() * 3),
          chg: +((rnd() - 0.5) * ltp * 0.3).toFixed(2), bid: Math.max(0.05, ltp - step * 0.002), ask: ltp + step * 0.002 };
      };
      rows.push({ strike: K, ce: mk('CE', ceOi), pe: mk('PE', peOi) });
    }
    return { spot, rows, expiries: demoExpiries(sym, now) };
  }
  function demoCandles(sym) {
    const { spot } = demoInfo(sym);
    const rnd = seeded(hash(sym + 'c') ^ Math.floor(Date.now() / 86400000));
    const trend = (rnd() - 0.5) * 0.004;
    const out = []; let p = spot * (1 - trend * 120);
    for (let i = 0; i < 240; i++) { p *= 1 + trend + (rnd() - 0.5) * 0.018; out.push(p); }
    const k = spot / out[out.length - 1];
    return out.map((x) => x * k);
  }

  // ---------- public API ----------
  const state = { mode: 'auto', lastError: null }; // mode: auto | demo
  async function liveAvailable() { return state.mode !== 'demo' && (isNative() || (await hasServer())); }

  async function getExpiries(sym) {
    if (await liveAvailable()) {
      try { const e = await nseExpiries(sym); if (e && e.length) return { expiries: e, source: 'live' }; }
      catch (err) { state.lastError = err.message; }
    }
    return { expiries: demoExpiries(sym), source: 'demo' };
  }

  async function getChain(sym, expiry) {
    if (await liveAvailable()) {
      try {
        const c = await nseChain(sym, expiry);
        if (c.rows.length && c.spot) return Object.assign(c, { symbol: sym, expiry, source: 'live', ts: Date.now() });
        state.lastError = 'Empty option chain from NSE';
      } catch (err) { state.lastError = err.message; }
    }
    return Object.assign(demoChain(sym, expiry), { symbol: sym, expiry, source: 'demo', ts: Date.now() });
  }

  async function getCandles(sym, source) {
    if (source === 'live') {
      try { return { closes: await yahooCandles(sym), source: 'live' }; }
      catch (e) { return { closes: null, source: 'unavailable' }; } // never mix demo trend into live chain
    }
    return { closes: demoCandles(sym), source: 'demo' };
  }

  SRK.data = { INDICES, SCREENER, isIndex, isNative, getExpiries, getChain, getCandles, state, demoChain, demoExpiries, demoCandles, parseChain };
})(typeof window !== 'undefined' ? window : globalThis);
