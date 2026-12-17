/* SRK Options Radar — market view + strategy engine */
(function (root) {
  const SRK = (root.SRK = root.SRK || {});
  const { bs } = SRK;

  // ---------- helpers ----------
  function strikeStep(rows) {
    const diffs = {};
    for (let i = 1; i < rows.length; i++) { const d = +(rows[i].strike - rows[i - 1].strike).toFixed(2); if (d > 0) diffs[d] = (diffs[d] || 0) + 1; }
    let best = 0, cnt = -1;
    for (const [d, c] of Object.entries(diffs)) if (c > cnt) { cnt = c; best = +d; }
    return best || 1;
  }
  const premium = (l) => {
    if (!l) return 0;
    if (l.bid > 0 && l.ask > 0 && l.ask >= l.bid && (l.ask - l.bid) <= Math.max(1, l.ltp * 0.15)) return (l.bid + l.ask) / 2;
    return l.ltp;
  };
  function legIv(type, l, S, K, T) {
    if (l && l.iv > 0) return l.iv / 100;
    const v = bs.impliedVol(type, premium(l), S, K, T);
    return v || null;
  }

  function buildupLabel(l) {
    if (!l || (!l.chgOi && !l.chg)) return '';
    if (l.chg >= 0 && l.chgOi >= 0) return 'Long Buildup';
    if (l.chg < 0 && l.chgOi >= 0) return 'Short Buildup';
    if (l.chg >= 0 && l.chgOi < 0) return 'Short Covering';
    return 'Long Unwinding';
  }
  // direction implied for the underlying (+1 bullish, -1 bearish)
  const BUILDUP_DIR = {
    CE: { 'Long Buildup': 1, 'Short Buildup': -1, 'Short Covering': 1, 'Long Unwinding': -0.5 },
    PE: { 'Long Buildup': -1, 'Short Buildup': 1, 'Short Covering': -1, 'Long Unwinding': 0.5 },
  };

  // ---------- market view ----------
  function analyze(chain, closes, opts = {}) {
    const rows = chain.rows.filter((r) => r.ce || r.pe);
    const S = chain.spot;
    const T = Math.max(bs.yearsToExpiry(chain.expiry), 0.25 / 365);
    const dte = bs.daysToExpiry(chain.expiry);
    const step = strikeStep(rows);
    let atmRow = rows[0];
    for (const r of rows) if (Math.abs(r.strike - S) < Math.abs(atmRow.strike - S)) atmRow = r;
    const atm = atmRow.strike;

    // ATM IV
    const ivs = [legIv('CE', atmRow.ce, S, atm, T), legIv('PE', atmRow.pe, S, atm, T)].filter((x) => x);
    const atmIv = ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : 0.15;
    const monthlyIv = opts.monthlyIv || null;
    const ivRatio = monthlyIv ? atmIv / monthlyIv : 1;
    const prevIv = opts.prevIv || null;
    const ivJump = prevIv ? atmIv / prevIv - 1 : 0;
    const ivSpike = ivJump > 0.15 || ivRatio > 1.2;
    const ivState = ivSpike || ivRatio > 1.08 ? 'rich' : ivRatio < 0.93 ? 'cheap' : 'fair';
    const em = S * atmIv * Math.sqrt(T);

    // OI
    let ceOi = 0, peOi = 0, ceVol = 0, peVol = 0, callWall = null, putWall = null;
    for (const r of rows) {
      if (r.ce) { ceOi += r.ce.oi; ceVol += r.ce.vol; if (r.strike >= S && (!callWall || r.ce.oi > callWall.oi)) callWall = { strike: r.strike, oi: r.ce.oi }; }
      if (r.pe) { peOi += r.pe.oi; peVol += r.pe.vol; if (r.strike <= S && (!putWall || r.pe.oi > putWall.oi)) putWall = { strike: r.strike, oi: r.pe.oi }; }
      r.ceTag = buildupLabel(r.ce); r.peTag = buildupLabel(r.pe);
    }
    const pcr = ceOi ? peOi / ceOi : 1;
    const pcrVol = ceVol ? peVol / ceVol : 1;

    // OI buildup near ATM (±6 strikes), weighted by |change in OI|
    let bNum = 0, bDen = 0;
    for (const r of rows) {
      if (Math.abs(r.strike - atm) > step * 6) continue;
      for (const t of ['CE', 'PE']) {
        const l = t === 'CE' ? r.ce : r.pe; const tag = t === 'CE' ? r.ceTag : r.peTag;
        if (!l || !tag) continue;
        const w = Math.abs(l.chgOi); bNum += (BUILDUP_DIR[t][tag] || 0) * w; bDen += w;
      }
    }
    const buildup = bDen ? bNum / bDen : 0;

    // Trend
    let trend = null;
    if (closes && closes.length > 60) {
      const c = closes.slice(); c[c.length - 1] = S; // use live spot as latest close
      const e20 = bs.ema(c, 20).pop(), e50 = bs.ema(c, 50).pop(), r14 = bs.rsi(c, 14);
      let ts = 0;
      if (S > e20 && e20 > e50) ts = 1; else if (S < e20 && e20 < e50) ts = -1; else ts = S > e20 ? 0.4 : -0.4;
      trend = { ema20: e20, ema50: e50, rsi: r14, score: ts, label: ts >= 1 ? 'Uptrend' : ts <= -1 ? 'Downtrend' : ts > 0 ? 'Mixed, above EMA20' : 'Mixed, below EMA20' };
    }

    // Directional score
    const parts = [];
    let dir = 0;
    if (trend) {
      dir += trend.score; parts.push(['Trend', trend.label, trend.score]);
      const rs = trend.rsi > 60 ? 0.5 : trend.rsi > 55 ? 0.25 : trend.rsi < 40 ? -0.5 : trend.rsi < 45 ? -0.25 : 0;
      dir += rs; parts.push(['RSI-14', trend.rsi.toFixed(1), rs]);
    }
    const ps = pcr > 1.3 ? 0.5 : pcr > 1.1 ? 0.25 : pcr < 0.7 ? -0.5 : pcr < 0.9 ? -0.25 : 0;
    dir += ps; parts.push(['PCR (OI)', pcr.toFixed(2), ps]);
    dir += buildup; parts.push(['OI buildup', buildup > 0.2 ? 'Bullish' : buildup < -0.2 ? 'Bearish' : 'Mixed', buildup]);
    if (callWall && putWall && callWall.strike > putWall.strike) {
      const pos = (S - putWall.strike) / (callWall.strike - putWall.strike);
      const ws = pos > 0.85 ? -0.25 : pos < 0.15 ? 0.25 : 0;
      dir += ws; parts.push(['Spot vs OI walls', pos > 0.85 ? 'Near call wall' : pos < 0.15 ? 'Near put wall' : 'Mid-range', ws]);
    }

    const events = [];
    if (dte <= 1) events.push('Expiry within a day: high gamma, fast premium decay');
    if (ivSpike) events.push(prevIv && ivJump > 0.15 ? `ATM IV jumped ${(ivJump * 100).toFixed(0)}% since last check` : 'Near-expiry IV well above monthly IV (event priced in)');
    const eventRisk = events.length > 0;

    let view, confidence;
    if (dir >= 1.25) { view = 'Bullish'; confidence = 50 + Math.min(dir, 3.5) * 12; }
    else if (dir <= -1.25) { view = 'Bearish'; confidence = 50 + Math.min(-dir, 3.5) * 12; }
    else if (ivSpike || (eventRisk && ivRatio > 1.1)) { view = 'Volatile'; confidence = 55 + Math.min((ivRatio - 1) * 100, 25); }
    else { view = 'Neutral'; confidence = 50 + (1.25 - Math.abs(dir)) * 24; }
    if (!trend) confidence -= 10;
    confidence = Math.round(Math.max(35, Math.min(92, confidence)));

    return { symbol: chain.symbol, expiry: chain.expiry, source: chain.source, S, T, dte, step, atm, atmIv, monthlyIv, ivRatio, ivState, ivSpike, ivJump,
      em, emPct: (em / S) * 100, pcr, pcrVol, callWall, putWall, buildup, trend, dir, parts, events, eventRisk, view, confidence, rows };
  }

  // ---------- strategies ----------
  // dir: +1 bull, -1 bear, 0 neutral; vol: 'long' | 'short'; risk: 'defined' | 'unlimited'
  const STRATS = [
    { id: 'long_call', name: 'Long Call', dir: 1, vol: 'long', risk: 'defined', naked: true },
    { id: 'bull_call', name: 'Bull Call Spread', dir: 1, vol: 'long', risk: 'defined', spread: true },
    { id: 'bull_put', name: 'Bull Put Spread', dir: 1, vol: 'short', risk: 'defined', spread: true },
    { id: 'long_put', name: 'Long Put', dir: -1, vol: 'long', risk: 'defined', naked: true },
    { id: 'bear_put', name: 'Bear Put Spread', dir: -1, vol: 'long', risk: 'defined', spread: true },
    { id: 'bear_call', name: 'Bear Call Spread', dir: -1, vol: 'short', risk: 'defined', spread: true },
    { id: 'iron_condor', name: 'Iron Condor', dir: 0, vol: 'short', risk: 'defined' },
    { id: 'iron_fly', name: 'Iron Butterfly', dir: 0, vol: 'short', risk: 'defined' },
    { id: 'short_strangle', name: 'Short Strangle', dir: 0, vol: 'short', risk: 'unlimited' },
    { id: 'short_straddle', name: 'Short Straddle', dir: 0, vol: 'short', risk: 'unlimited' },
    { id: 'long_straddle', name: 'Long Straddle', dir: 0, vol: 'long', risk: 'defined' },
    { id: 'long_strangle', name: 'Long Strangle', dir: 0, vol: 'long', risk: 'defined' },
  ];

  function legsFor(id, a) {
    const { S, atm, em, step } = a;
    const r = (x) => Math.round(x / step) * step;
    const half = Math.max(step * 2, r(em * 0.5));
    const full = Math.max(step * 3, r(em));
    const width = Math.max(step * 2, r(em * 0.5));
    const B = 1, Sl = -1;
    switch (id) {
      case 'long_call': return [['CE', B, atm]];
      case 'long_put': return [['PE', B, atm]];
      case 'bull_call': return [['CE', B, atm], ['CE', Sl, atm + full]];
      case 'bear_put': return [['PE', B, atm], ['PE', Sl, atm - full]];
      case 'bull_put': { const k = r(S - half); return [['PE', Sl, k], ['PE', B, k - width]]; }
      case 'bear_call': { const k = r(S + half); return [['CE', Sl, k], ['CE', B, k + width]]; }
      case 'iron_condor': { const c = r(S + full), p = r(S - full); return [['PE', B, p - width], ['PE', Sl, p], ['CE', Sl, c], ['CE', B, c + width]]; }
      case 'iron_fly': return [['PE', B, atm - full], ['PE', Sl, atm], ['CE', Sl, atm], ['CE', B, atm + full]];
      case 'short_strangle': return [['PE', Sl, r(S - full)], ['CE', Sl, r(S + full)]];
      case 'short_straddle': return [['PE', Sl, atm], ['CE', Sl, atm]];
      case 'long_straddle': return [['PE', B, atm], ['CE', B, atm]];
      case 'long_strangle': return [['PE', B, r(S - half)], ['CE', B, r(S + half)]];
    }
    return [];
  }

  function snapLegs(raw, a) {
    const avail = a.rows.filter((r) => r.ce && r.pe && r.ce.ltp > 0 && r.pe.ltp > 0);
    const legs = [];
    for (const [type, side, k] of raw) {
      let best = avail[0];
      for (const r of avail) if (Math.abs(r.strike - k) < Math.abs(best.strike - k)) best = r;
      if (!best) return null;
      const l = type === 'CE' ? best.ce : best.pe;
      const iv = legIv(type, l, a.S, best.strike, a.T) || a.atmIv;
      legs.push({ type, side, strike: best.strike, price: +premium(l).toFixed(2), iv, qty: 1 });
    }
    // sanity: spreads must not collapse onto the same strike
    const keys = legs.map((l) => l.type + l.strike + l.side);
    if (new Set(keys).size !== keys.length) return null;
    return legs;
  }

  // P&L per unit at expiry
  function payoffAt(legs, x) {
    let p = 0;
    for (const l of legs) { const intr = Math.max(0, l.type === 'CE' ? x - l.strike : l.strike - x); p += l.side * l.qty * (intr - l.price); }
    return p;
  }
  function valueNow(legs, x, T) {
    let p = 0;
    for (const l of legs) p += l.side * l.qty * (bs.price(l.type, x, l.strike, T, l.iv) - l.price);
    return p;
  }

  function metrics(legs, a, lot) {
    const lo = a.S - Math.max(a.em * 3, a.S * 0.05), hi = a.S + Math.max(a.em * 3, a.S * 0.05);
    const N = 240, pts = [];
    for (let i = 0; i <= N; i++) { const x = lo + ((hi - lo) * i) / N; pts.push({ x, exp: payoffAt(legs, x), now: valueNow(legs, x, a.T) }); }
    const bes = [];
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      if ((p0.exp <= 0 && p1.exp > 0) || (p0.exp >= 0 && p1.exp < 0)) bes.push(p0.x + ((0 - p0.exp) * (p1.x - p0.x)) / (p1.exp - p0.exp));
    }
    // slopes beyond range detect unlimited
    const slope = (x) => legs.reduce((s, l) => s + l.side * l.qty * (l.type === 'CE' ? (x > l.strike ? 1 : 0) : (x < l.strike ? -1 : 0)), 0);
    const upSlope = slope(1e12);
    let maxP = -Infinity, maxL = Infinity;
    const strikes = [...new Set(legs.map((l) => l.strike))];
    // payoff is piecewise linear: extremes sit at 0, the strikes or the far upside
    for (const x of [0, lo, hi, ...strikes]) { const v = payoffAt(legs, x); maxP = Math.max(maxP, v); maxL = Math.min(maxL, v); }
    const unlimitedProfit = upSlope > 0;
    const unlimitedLoss = upSlope < 0;
    const net = legs.reduce((s, l) => s + l.side * l.qty * l.price, 0); // + = debit
    const g = { delta: 0, gamma: 0, theta: 0, vega: 0 };
    for (const l of legs) { const k = bs.greeks(l.type, a.S, l.strike, a.T, l.iv); for (const key in g) g[key] += k[key] * l.side * l.qty * lot; }
    // probability of profit at expiry (lognormal, ATM IV)
    const sig = a.atmIv * Math.sqrt(a.T);
    const cdf = (x) => bs.ncdf((Math.log(x / a.S) + 0.5 * sig * sig) / sig);
    let pop = 0;
    const edges = [0, ...bes.sort((p, q) => p - q), Infinity];
    for (let i = 0; i < edges.length - 1; i++) {
      const lo2 = edges[i], hi2 = edges[i + 1];
      const mid = lo2 === 0 ? hi2 * 0.5 : hi2 === Infinity ? lo2 * 1.5 : (lo2 + hi2) / 2;
      if (payoffAt(legs, mid) > 0) pop += (hi2 === Infinity ? 1 : cdf(hi2)) - (lo2 === 0 ? 0 : cdf(lo2));
    }
    if (!bes.length) pop = payoffAt(legs, a.S) > 0 ? 1 : 0;
    return { pts, breakevens: bes, maxProfit: unlimitedProfit ? Infinity : maxP * lot, maxLoss: unlimitedLoss ? -Infinity : maxL * lot,
      net, netRupees: net * lot, greeks: g, pop: Math.max(0, Math.min(1, pop)), lot };
  }

  function score(st, a) {
    let s = 0; const why = [];
    const strong = Math.abs(a.dir) >= 2;
    // 1. view fit
    if (a.view === 'Bullish' || a.view === 'Bearish') {
      const vd = a.view === 'Bullish' ? 1 : -1;
      if (st.dir === vd) {
        const pts = st.naked ? (strong ? 3 : 1.5) : 3; s += pts;
        why.push(`Matches the ${a.view.toLowerCase()} view` + (st.naked && !strong ? ' (but the signal is only moderate for a naked option)' : ''));
      } else if (st.dir === -vd) { s -= 4; why.push(`Bets against the ${a.view.toLowerCase()} view`); }
      else { s -= st.vol === 'short' ? 0.5 : 1.5; why.push('Direction-neutral while the market has a directional bias'); }
    } else if (a.view === 'Neutral') {
      if (st.dir === 0 && st.vol === 'short') { s += 3; why.push('Range-bound view suits premium selling'); }
      else if (st.dir === 0) { s -= 2; why.push('Needs a big move, but the view is range-bound'); }
      else { s -= 1; why.push('Needs a directional move the view does not support'); }
    } else { // Volatile
      if (st.dir === 0 && st.vol === 'long') { s += 3; why.push('A big move is likely; this profits from either direction'); }
      else if (st.vol === 'short' && st.dir === 0) { s -= 3; why.push('Short premium into likely volatility'); }
      else { s -= 0.5; why.push('Direction is unclear in a volatile setup'); }
    }
    // 2. IV fit
    const w = st.spread ? 0.5 : 1;
    if (a.ivState === 'rich') {
      if (st.vol === 'short') { s += 1.5 * w; why.push('IV is rich: selling premium is favoured'); }
      else { s -= 1.5 * w; why.push('IV is rich: buying premium is expensive'); }
    } else if (a.ivState === 'cheap') {
      if (st.vol === 'long') { s += 1 * w; why.push('IV is cheap: buying premium is favoured'); }
      else { s -= 1.5 * w; why.push('IV is cheap: little premium to collect'); }
    }
    // 3. time to expiry
    if (a.dte <= 1) {
      if (st.naked || (st.dir === 0 && st.vol === 'long')) { s -= 2; why.push('Expiry is near: time decay hits bought options hard'); }
      if (st.risk === 'unlimited') { s -= 1.5; why.push('Expiry-day gamma makes naked shorts risky'); }
    } else if (a.dte > 25 && st.vol === 'short' && !st.spread) { s -= 0.5; why.push('Far expiry: premium decays slowly'); }
    // 4. risk
    if (st.risk === 'unlimited') {
      s -= 0.5; why.push('Unlimited risk: needs margin and a strict stop-loss');
      if (a.eventRisk) { s -= 2; why.push('Event risk flagged: avoid unlimited-risk shorts'); }
    }
    const rating = s >= 3 ? 'RECOMMENDED' : s >= 1 ? 'VIABLE' : s >= -1 ? 'CAUTION' : 'AVOID';
    return { s, rating, why };
  }

  function rankStrategies(a, lot) {
    const out = [];
    for (const st of STRATS) {
      const legs = snapLegs(legsFor(st.id, a), a);
      if (!legs) continue;
      const m = metrics(legs, a, lot);
      const sc = score(st, a);
      out.push(Object.assign({}, st, { legs, m }, sc));
    }
    const order = { RECOMMENDED: 0, VIABLE: 1, CAUTION: 2, AVOID: 3 };
    out.sort((p, q) => order[p.rating] - order[q.rating] || q.s - p.s || q.m.pop - p.m.pop);
    return out;
  }

  // Monthly expiry = last expiry of the first month in the list
  function monthlyExpiry(expiries, selected) {
    const ds = expiries.map((e) => [e, bs.parseExpiry(e)]).filter((x) => x[1]);
    if (!ds.length) return null;
    const sel = bs.parseExpiry(selected) || ds[0][1];
    const sameMonth = ds.filter((x) => x[1].getUTCMonth() === sel.getUTCMonth() && x[1].getUTCFullYear() === sel.getUTCFullYear());
    let m = sameMonth[sameMonth.length - 1][0];
    if (m === selected) { // selected is already monthly → compare with next month's monthly
      const next = ds.filter((x) => x[1] > sel && (x[1].getUTCMonth() !== sel.getUTCMonth() || x[1].getUTCFullYear() !== sel.getUTCFullYear()));
      if (next.length) { const nm = next[0][1]; const nn = next.filter((x) => x[1].getUTCMonth() === nm.getUTCMonth()); m = nn[nn.length - 1][0]; }
    }
    return m === selected ? null : m;
  }
  function atmIvOf(chain) {
    const T = Math.max(bs.yearsToExpiry(chain.expiry), 0.25 / 365);
    let r0 = chain.rows[0];
    for (const r of chain.rows) if (Math.abs(r.strike - chain.spot) < Math.abs(r0.strike - chain.spot)) r0 = r;
    const v = [legIv('CE', r0.ce, chain.spot, r0.strike, T), legIv('PE', r0.pe, chain.spot, r0.strike, T)].filter((x) => x);
    return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null;
  }

  SRK.engine = { analyze, rankStrategies, metrics, payoffAt, valueNow, STRATS, monthlyExpiry, atmIvOf, strikeStep, premium };
})(typeof window !== 'undefined' ? window : globalThis);
