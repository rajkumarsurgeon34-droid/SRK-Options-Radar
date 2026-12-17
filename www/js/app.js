/* SRK Options Radar — app controller */
(function () {
  const { bs, data, engine, charts } = SRK;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem('srk.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('srk.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };
  const inr = (v, d = 0) => (v < 0 ? '-₹' : '₹') + Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toast = (msg, ms = 2600) => { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); };

  const S = { sym: store.get('sym', 'NIFTY'), expiry: null, expiries: [], chain: null, a: null, strats: [], busy: false, timer: null };
  data.state.mode = store.get('mode', 'auto');

  function lotSizeFor(sym) {
    const saved = store.get('lots', {});
    if (saved[sym]) return saved[sym];
    return data.INDICES[sym] ? data.INDICES[sym].lot : null;
  }
  function qty() {
    const lots = Math.max(1, parseInt($('lotsInput').value, 10) || 1);
    const ls = parseInt($('lotSizeInput').value, 10) || lotSizeFor(S.sym) || 1;
    return lots * ls;
  }

  // ---------- notifications ----------
  async function notify(title, body) {
    if (!store.get('alerts', false)) return;
    try {
      if (data.isNative() && Capacitor.Plugins.LocalNotifications) {
        const LN = Capacitor.Plugins.LocalNotifications;
        await LN.requestPermissions();
        await LN.schedule({ notifications: [{ id: Math.floor(Date.now() % 2e9), title, body }] });
      } else if ('Notification' in window) {
        if (Notification.permission !== 'granted') await Notification.requestPermission();
        if (Notification.permission === 'granted') new Notification(title, { body, icon: 'icon.png' });
      }
    } catch (e) { /* ignore */ }
    toast(title + ': ' + body, 5000);
  }

  // ---------- load & analyse ----------
  async function loadExpiries() {
    const r = await data.getExpiries(S.sym);
    S.expiries = r.expiries;
    const sel = $('expSel');
    sel.innerHTML = S.expiries.map((e) => `<option>${esc(e)}</option>`).join('');
    S.expiry = S.expiries.includes(S.expiry) ? S.expiry : S.expiries[0];
    sel.value = S.expiry;
  }

  async function analyseSymbol(sym, expiry, expiries, prevIv) {
    const chain = await data.getChain(sym, expiry);
    const mexp = engine.monthlyExpiry(expiries, expiry);
    let monthlyIv = null;
    if (mexp) { try { const mc = await data.getChain(sym, mexp); if (mc.source === chain.source) monthlyIv = engine.atmIvOf(mc); } catch (e) { /* optional */ } }
    const cand = await data.getCandles(sym, chain.source);
    const a = engine.analyze(chain, cand.closes, { monthlyIv, prevIv });
    a.trendSource = cand.source; a.monthlyExpiry = mexp;
    return { chain, a };
  }

  async function load(opts = {}) {
    if (S.busy) return; S.busy = true; $('refreshBtn').classList.add('spin');
    try {
      if (opts.newSymbol || !S.expiries.length) await loadExpiries();
      const ivKey = 'iv.' + S.sym + '.' + S.expiry;
      const prev = store.get(ivKey, null);
      const prevIv = prev && Date.now() - prev.t < 6 * 3600e3 ? prev.v : null;
      const { chain, a } = await analyseSymbol(S.sym, S.expiry, S.expiries, prevIv);
      S.chain = chain; S.a = a;
      store.set(ivKey, { v: a.atmIv, t: Date.now() });
      S.strats = engine.rankStrategies(a, qty());
      render();
      checkAlerts(a);
    } catch (e) {
      console.error(e); $('viewCard').innerHTML = `<div class="loading">Could not load: ${esc(e.message)}</div>`;
    } finally { S.busy = false; $('refreshBtn').classList.remove('spin'); }
  }

  function checkAlerts(a) {
    const key = 'lastView.' + a.symbol;
    const last = store.get(key, null);
    const evKey = 'lastEvent.' + a.symbol;
    const lastEv = store.get(evKey, false);
    if (last && last !== a.view && a.source === 'live') notify(`${a.symbol}: view changed`, `${last} → ${a.view} (${a.confidence}% confidence)`);
    if (a.eventRisk && !lastEv && a.source === 'live') notify(`${a.symbol}: event risk`, a.events.join('; '));
    store.set(key, a.view); store.set(evKey, a.eventRisk);
  }

  // ---------- render ----------
  function render() {
    const a = S.a;
    const live = a.source === 'live';
    const b = $('srcBadge'); b.textContent = live ? 'LIVE' : 'DEMO'; b.className = 'badge ' + (live ? 'live' : 'demo');
    const ban = $('banner');
    if (!live) {
      ban.textContent = data.state.mode === 'demo' ? 'Demo data: synthetic prices for practice. Switch to live in Settings.'
        : 'NSE could not be reached, so this is DEMO data, not the real market. ' + (data.state.lastError ? '(' + data.state.lastError + ')' : '');
      ban.classList.remove('hidden');
    } else if (a.trendSource !== 'live') { ban.textContent = 'Daily price history unavailable: trend and RSI are left out of the view.'; ban.classList.remove('hidden'); }
    else ban.classList.add('hidden');
    $('updated').textContent = 'Updated ' + new Date(S.chain.ts).toLocaleTimeString('en-IN') + ' · Qty ' + qty();
    renderView(a); renderStrats(); renderChain(a);
  }

  function renderView(a) {
    const sig = a.parts.map(([k, v, s]) => `<span class="sig ${s > 0.05 ? 'sp' : s < -0.05 ? 'sn' : ''}">${esc(k)}: ${esc(v)}</span>`).join('');
    const tr = a.trend ? `<div class="stat"><small>EMA 20 / 50</small><b>${a.trend.ema20.toFixed(0)} / ${a.trend.ema50.toFixed(0)}</b></div><div class="stat"><small>RSI 14 (daily)</small><b>${a.trend.rsi.toFixed(1)}</b></div>` : '';
    $('viewCard').innerHTML = `
      <div class="view-head"><div><div class="muted">${esc(a.symbol)} · ${esc(a.expiry)}</div><div class="view-label v-${a.view}">${a.view}</div></div>
        <div class="conf"><div class="muted small">Confidence ${a.confidence}%</div><div class="bar"><i style="width:${a.confidence}%"></i></div></div></div>
      <div class="stats">
        <div class="stat"><small>Spot</small><b>${a.S.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</b></div>
        <div class="stat"><small>ATM strike</small><b>${a.atm}</b></div>
        <div class="stat"><small>Days to expiry</small><b>${a.dte.toFixed(1)}</b></div>
        <div class="stat"><small>Expected move</small><b>±${a.em.toFixed(0)} (${a.emPct.toFixed(1)}%)</b></div>
        <div class="stat"><small>ATM IV${a.monthlyIv ? ' / monthly IV' : ''}</small><b>${(a.atmIv * 100).toFixed(1)}%${a.monthlyIv ? ' / ' + (a.monthlyIv * 100).toFixed(1) + '%' : ''}</b></div>
        <div class="stat"><small>IV is</small><b>${a.ivState}</b></div>
        <div class="stat"><small>PCR (OI / vol)</small><b>${a.pcr.toFixed(2)} / ${a.pcrVol.toFixed(2)}</b></div>
        <div class="stat"><small>Put wall / Call wall</small><b><span class="up">${a.putWall ? a.putWall.strike : '–'}</span> / <span class="dn">${a.callWall ? a.callWall.strike : '–'}</span></b></div>
        ${tr}
      </div>
      <div class="signals">${sig}</div>
      ${a.events.length ? `<div class="events">⚠ ${a.events.map(esc).join('<br>⚠ ')}</div>` : ''}`;
  }

  function legsText(legs) { return legs.map((l) => `${l.side > 0 ? 'Buy' : 'Sell'} ${l.strike} ${l.type} @ ${l.price.toFixed(2)}`).join(' · '); }
  function maxTxt(v) { return !isFinite(v) ? 'Unlimited' : inr(v); }

  function renderStrats() {
    const a = S.a;
    $('stratList').innerHTML = S.strats.map((s, i) => {
      const m = s.m; const credit = m.net < 0;
      return `<div class="strat" data-i="${i}">
        <div class="strat-head"><div class="strat-name">${esc(s.name)}</div><span class="chip r-${s.rating}">${s.rating}</span>
          <div class="legs">${esc(legsText(s.legs))}</div>
          <div class="kpis"><span>${credit ? 'Credit' : 'Debit'} <b>${inr(Math.abs(m.netRupees))}</b></span><span>Max profit <b class="up">${maxTxt(m.maxProfit)}</b></span>
            <span>Max loss <b class="dn">${maxTxt(m.maxLoss)}</b></span><span>Win chance <b>${(m.pop * 100).toFixed(0)}%</b></span></div></div>
        <div class="strat-body">
          <canvas></canvas>
          <div class="muted small">Breakeven: ${m.breakevens.map((x) => x.toFixed(0)).join(' / ') || '–'} · Win chance uses ATM IV ${(a.atmIv * 100).toFixed(1)}% and a lognormal model</div>
          <div class="greeks">
            <div class="stat"><small>Delta</small><b>${m.greeks.delta.toFixed(1)}</b></div>
            <div class="stat"><small>Gamma</small><b>${m.greeks.gamma.toFixed(3)}</b></div>
            <div class="stat"><small>Theta /day</small><b class="${m.greeks.theta >= 0 ? 'up' : 'dn'}">${inr(m.greeks.theta)}</b></div>
            <div class="stat"><small>Vega /1% IV</small><b>${inr(m.greeks.vega)}</b></div></div>
          <ul class="why">${s.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
          <div class="actions"><button class="btn primary" data-act="paper">Paper trade this</button><button class="btn" data-act="pdf">Export PDF plan</button></div>
        </div></div>`;
    }).join('');
  }

  function renderChain(a) {
    if (!$('tab-chain').classList.contains('active')) { S.chainDirty = true; return; }
    S.chainDirty = false;
    charts.oi($('oiChart'), a);
    const tag = (t) => (t ? `<span class="tag ${{ 'Long Buildup': 'LB', 'Short Buildup': 'SB', 'Short Covering': 'SC', 'Long Unwinding': 'LU' }[t]}">${t}</span>` : '');
    const f = (n, d = 0) => (n ? n.toLocaleString('en-IN', { maximumFractionDigits: d }) : '–');
    const rows = a.rows.filter((r) => Math.abs(r.strike - a.atm) <= a.step * 15);
    $('chainTbl').innerHTML = `<tr><th>CE tag</th><th>OI chg</th><th>OI</th><th>IV</th><th>LTP</th><th class="k">Strike</th><th>LTP</th><th>IV</th><th>OI</th><th>OI chg</th><th>PE tag</th></tr>` +
      rows.map((r) => `<tr class="${r.strike === a.atm ? 'atm' : ''}"><td>${tag(r.ceTag)}</td><td>${f(r.ce && r.ce.chgOi)}</td><td>${f(r.ce && r.ce.oi)}</td><td>${f(r.ce && r.ce.iv, 1)}</td><td>${f(r.ce && r.ce.ltp, 2)}</td>
        <td class="k">${r.strike}</td><td>${f(r.pe && r.pe.ltp, 2)}</td><td>${f(r.pe && r.pe.iv, 1)}</td><td>${f(r.pe && r.pe.oi)}</td><td>${f(r.pe && r.pe.chgOi)}</td><td>${tag(r.peTag)}</td></tr>`).join('');
  }

  // ---------- paper trading ----------
  function paperTrade(s) {
    const pos = store.get('positions', []);
    pos.unshift({ id: Date.now(), sym: S.sym, expiry: S.expiry, name: s.name, qty: qty(), source: S.a.source, opened: new Date().toISOString(),
      legs: s.legs.map((l) => ({ type: l.type, side: l.side, strike: l.strike, entry: l.price })), status: 'open', pnl: 0 });
    store.set('positions', pos);
    toast(`${s.name} added to paper trades`);
  }
  async function updatePositions() {
    const pos = store.get('positions', []);
    const open = pos.filter((p) => p.status === 'open');
    $('posRefresh').disabled = true;
    const cache = {};
    for (const p of open) {
      const key = p.sym + '|' + p.expiry;
      try {
        if (!cache[key]) cache[key] = await data.getChain(p.sym, p.expiry);
        const c = cache[key];
        let pnl = 0;
        for (const l of p.legs) {
          const r = c.rows.find((x) => x.strike === l.strike); const leg = r && (l.type === 'CE' ? r.ce : r.pe);
          l.cur = leg ? engine.premium(leg) : (bs.yearsToExpiry(p.expiry) <= 0 ? Math.max(0, l.type === 'CE' ? c.spot - l.strike : l.strike - c.spot) : l.cur ?? l.entry);
          pnl += l.side * (l.cur - l.entry) * p.qty;
        }
        p.pnl = pnl; p.curSource = c.source; p.updated = Date.now();
      } catch (e) { p.err = e.message; }
    }
    store.set('positions', pos); $('posRefresh').disabled = false; renderPositions();
  }
  function renderPositions() {
    const pos = store.get('positions', []);
    const open = pos.filter((p) => p.status === 'open');
    const tot = open.reduce((s, p) => s + (p.pnl || 0), 0), realised = pos.filter((p) => p.status === 'closed').reduce((s, p) => s + p.pnl, 0);
    $('posSummary').innerHTML = `Open: ${open.length} · Open P&amp;L <b class="${tot >= 0 ? 'up' : 'dn'}">${inr(tot)}</b> · Booked <b class="${realised >= 0 ? 'up' : 'dn'}">${inr(realised)}</b>`;
    $('posList').innerHTML = pos.length ? pos.map((p) => `<div class="pos">
      <div class="row between"><div><b>${esc(p.name)}</b> <span class="muted">${esc(p.sym)} · ${esc(p.expiry)} · qty ${p.qty}</span></div>
      <div class="pnl ${p.pnl >= 0 ? 'up' : 'dn'}">${inr(p.pnl || 0)}</div></div>
      <div class="muted small">${p.legs.map((l) => `${l.side > 0 ? 'B' : 'S'} ${l.strike}${l.type} ${l.entry.toFixed(2)}${l.cur != null ? ' → ' + l.cur.toFixed(2) : ''}`).join(' · ')}</div>
      <div class="muted small">${p.status === 'open' ? 'Open' : 'Closed'} · ${new Date(p.opened).toLocaleString('en-IN')}${p.source === 'demo' || p.curSource === 'demo' ? ' · demo prices' : ''}</div>
      <div class="actions" style="margin-top:8px">${p.status === 'open' ? `<button class="btn" data-close="${p.id}">Close (book P&amp;L)</button>` : ''}<button class="btn danger" data-del="${p.id}">Delete</button></div>
    </div>`).join('') : '<div class="card muted">No paper trades yet. Open a strategy on the Radar tab and tap “Paper trade this”.</div>';
  }

  // ---------- screener ----------
  async function scan() {
    const btn = $('scanBtn'); btn.disabled = true;
    const out = [];
    const list = data.SCREENER;
    for (let i = 0; i < list.length; i++) {
      const sym = list[i];
      $('scanProg').textContent = `Scanning ${sym} (${i + 1}/${list.length})…`;
      try {
        const ex = await data.getExpiries(sym);
        const { a } = await analyseSymbol(sym, ex.expiries[0], ex.expiries, null);
        const top = engine.rankStrategies(a, lotSizeFor(sym) || 1)[0];
        out.push({ sym, a, top });
      } catch (e) { out.push({ sym, err: e.message }); }
      if (data.state.mode !== 'demo') await new Promise((r) => setTimeout(r, 700)); // be gentle with NSE
      renderScan(out);
    }
    $('scanProg').textContent = `Done · ${new Date().toLocaleTimeString('en-IN')}` + (out.some((o) => o.a && o.a.source === 'demo') ? ' · some results use DEMO data' : '');
    btn.disabled = false;
  }
  function renderScan(out) {
    const ok = out.filter((o) => o.a).sort((p, q) => (q.a.view !== 'Neutral') - (p.a.view !== 'Neutral') || q.a.confidence - p.a.confidence);
    $('scanResults').innerHTML = ok.map((o) => `<div class="card scan-row" data-sym="${o.sym}">
      <div><b style="font-size:17px">${o.sym}</b> <span class="view-label v-${o.a.view}" style="font-size:16px">${o.a.view}</span>${o.a.source === 'demo' ? ' <span class="badge demo">DEMO</span>' : ''}</div>
      <div><b>${o.a.confidence}%</b></div>
      <div class="muted small">Spot ${o.a.S.toFixed(1)} · IV ${(o.a.atmIv * 100).toFixed(1)}% (${o.a.ivState}) · PCR ${o.a.pcr.toFixed(2)} · ${o.a.dte.toFixed(0)}d</div>
      <div></div>
      <div class="small">Top idea: <b>${o.top ? esc(o.top.name) : '–'}</b> ${o.top ? `<span class="chip r-${o.top.rating}">${o.top.rating}</span>` : ''}</div>
    </div>`).join('') + out.filter((o) => o.err).map((o) => `<div class="card muted">${o.sym}: ${esc(o.err)}</div>`).join('');
  }

  // ---------- PDF ----------
  async function exportPdf(s) {
    const a = S.a;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const W = 595, M = 40; let y = 50;
    const line = (txt, size = 12, bold = false, color = [20, 20, 20]) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color);
      for (const ln of doc.splitTextToSize(txt, W - 2 * M)) { if (y > 800) { doc.addPage(); y = 50; } doc.text(ln, M, y); y += size * 1.35; }
    };
    const rs = (v) => (!isFinite(v) ? 'Unlimited' : (v < 0 ? '-Rs ' : 'Rs ') + Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }));
    line('SRK Options Radar — Strategy Plan', 20, true, [11, 18, 32]);
    line(`${a.symbol} · Expiry ${a.expiry} · ${new Date().toLocaleString('en-IN')}${a.source === 'demo' ? ' · DEMO DATA' : ''}`, 11, false, [60, 60, 60]);
    y += 6;
    line(`Market view: ${a.view} (${a.confidence}% confidence)`, 15, true);
    line(`Spot ${a.S.toFixed(2)} · ATM ${a.atm} · ${a.dte.toFixed(1)} days to expiry · Expected move ±${a.em.toFixed(0)} (${a.emPct.toFixed(1)}%)`, 12);
    line(`ATM IV ${(a.atmIv * 100).toFixed(1)}%${a.monthlyIv ? ` vs monthly ${(a.monthlyIv * 100).toFixed(1)}%` : ''} (${a.ivState}) · PCR ${a.pcr.toFixed(2)} · Put wall ${a.putWall ? a.putWall.strike : '-'} · Call wall ${a.callWall ? a.callWall.strike : '-'}`, 12);
    if (a.trend) line(`EMA20 ${a.trend.ema20.toFixed(0)} · EMA50 ${a.trend.ema50.toFixed(0)} · RSI ${a.trend.rsi.toFixed(1)} · ${a.trend.label}`, 12);
    if (a.events.length) line('Event risk: ' + a.events.join('; '), 12, true, [160, 20, 20]);
    y += 8;
    line(`${s.name} — ${s.rating}`, 16, true, [11, 18, 32]);
    line(`Quantity per leg: ${s.m.lot}`, 12);
    for (const l of s.legs) line(`  ${l.side > 0 ? 'BUY ' : 'SELL'}  ${l.strike} ${l.type}  @ ${l.price.toFixed(2)}  (IV ${(l.iv * 100).toFixed(1)}%)`, 12.5, true);
    line(`${s.m.net < 0 ? 'Net credit' : 'Net debit'}: ${rs(Math.abs(s.m.netRupees))} · Max profit ${rs(s.m.maxProfit)} · Max loss ${rs(s.m.maxLoss)}`, 12);
    line(`Breakeven: ${s.m.breakevens.map((x) => x.toFixed(0)).join(' / ') || '-'} · Win chance ${(s.m.pop * 100).toFixed(0)}%`, 12);
    const g = s.m.greeks;
    line(`Greeks: Delta ${g.delta.toFixed(1)} · Gamma ${g.gamma.toFixed(3)} · Theta ${rs(g.theta)}/day · Vega ${rs(g.vega)} per 1% IV`, 12);
    y += 4; line('Why:', 12, true); for (const w of s.why) line('• ' + w, 12);
    const cv = document.createElement('canvas'); cv.style.width = '720px'; document.body.appendChild(cv);
    charts.payoff(cv, s.m, a, { height: 330, light: true });
    const img = cv.toDataURL('image/png'); cv.remove();
    if (y > 520) { doc.addPage(); y = 50; }
    doc.addImage(img, 'PNG', M, y + 6, W - 2 * M, ((W - 2 * M) * 330) / 720); y += ((W - 2 * M) * 330) / 720 + 20;
    line('Educational tool, not investment advice. Options involve substantial risk. Prices may be delayed; verify with your broker before trading.', 10, false, [90, 90, 90]);
    const name = `SRK-Options-Radar_${a.symbol}_${s.id}_${new Date().toISOString().slice(0, 10)}.pdf`;
    if (data.isNative() && Capacitor.Plugins.Filesystem) {
      const b64 = doc.output('datauristring').split(',')[1];
      const r = await Capacitor.Plugins.Filesystem.writeFile({ path: name, data: b64, directory: 'CACHE' });
      await Capacitor.Plugins.Share.share({ title: name, url: r.uri, dialogTitle: 'Save or share the PDF' });
    } else doc.save(name);
  }

  // ---------- settings ----------
  function renderLotList() {
    const saved = store.get('lots', {});
    const syms = [...new Set([...Object.keys(data.INDICES), ...Object.keys(saved)])];
    $('lotList').innerHTML = syms.map((s) => `<label class="line">${s}<input type="number" min="1" data-lot="${s}" value="${lotSizeFor(s) || ''}" style="width:110px"></label>`).join('');
  }
  function setAuto() {
    clearInterval(S.timer);
    const sec = +store.get('auto', 0);
    if (sec > 0) S.timer = setInterval(() => { if (!document.hidden) load(); }, sec * 1000);
  }

  // ---------- wiring ----------
  function init() {
    const idx = Object.keys(data.INDICES), stocks = data.SCREENER.filter((s) => !idx.includes(s));
    const custom = store.get('custom', []);
    const fill = () => {
      $('symSel').innerHTML = `<optgroup label="Indices">${idx.map((s) => `<option>${s}</option>`).join('')}</optgroup><optgroup label="Stocks">${[...new Set([...stocks, ...custom])].map((s) => `<option>${s}</option>`).join('')}</optgroup>`;
      $('symSel').value = S.sym;
    };
    fill();
    $('lotSizeInput').value = lotSizeFor(S.sym) || '';
    $('lotsInput').value = store.get('nLots', 1);

    $('symSel').onchange = () => { S.sym = $('symSel').value; store.set('sym', S.sym); $('lotSizeInput').value = lotSizeFor(S.sym) || ''; S.expiry = null; load({ newSymbol: true }); };
    $('symInput').onchange = () => {
      const v = $('symInput').value.trim().toUpperCase().replace(/[^A-Z0-9&-]/g, '');
      if (!v) return;
      if (!idx.includes(v) && !stocks.includes(v) && !custom.includes(v)) { custom.push(v); store.set('custom', custom); fill(); }
      S.sym = v; store.set('sym', v); $('symSel').value = v; $('symInput').value = ''; $('lotSizeInput').value = lotSizeFor(v) || '';
      if (!lotSizeFor(v)) toast('Enter the lot size for ' + v + ' so rupee values are right');
      S.expiry = null; load({ newSymbol: true });
    };
    $('expSel').onchange = () => { S.expiry = $('expSel').value; load(); };
    const requant = () => { if (S.a) { S.strats = engine.rankStrategies(S.a, qty()); render(); } };
    $('lotsInput').onchange = () => { store.set('nLots', Math.max(1, parseInt($('lotsInput').value, 10) || 1)); requant(); };
    $('lotSizeInput').onchange = () => { const v = parseInt($('lotSizeInput').value, 10); if (v > 0) { const l = store.get('lots', {}); l[S.sym] = v; store.set('lots', l); } requant(); };
    $('refreshBtn').onclick = () => load();

    $('stratList').onclick = (e) => {
      const card = e.target.closest('.strat'); if (!card) return;
      const s = S.strats[+card.dataset.i];
      const act = e.target.dataset.act;
      if (act === 'paper') return paperTrade(s);
      if (act === 'pdf') return exportPdf(s).catch((err) => toast('PDF failed: ' + err.message));
      if (e.target.closest('.strat-head')) {
        card.classList.toggle('open');
        if (card.classList.contains('open')) charts.payoff(card.querySelector('canvas'), s.m, S.a);
      }
    };
    document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => {
      document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
      if (b.dataset.tab === 'chain' && S.a) renderChain(S.a);
      if (b.dataset.tab === 'positions') renderPositions();
      if (b.dataset.tab === 'settings') renderLotList();
      window.scrollTo(0, 0);
    }));
    $('scanBtn').onclick = scan;
    $('scanResults').onclick = (e) => {
      const r = e.target.closest('[data-sym]'); if (!r) return;
      S.sym = r.dataset.sym; store.set('sym', S.sym); fill(); $('lotSizeInput').value = lotSizeFor(S.sym) || ''; S.expiry = null;
      document.querySelector('.tabs button[data-tab=radar]').click(); load({ newSymbol: true });
    };
    $('posRefresh').onclick = updatePositions;
    $('posList').onclick = (e) => {
      const pos = store.get('positions', []);
      if (e.target.dataset.close) { const p = pos.find((x) => x.id === +e.target.dataset.close); if (p) { p.status = 'closed'; p.closed = new Date().toISOString(); } }
      else if (e.target.dataset.del) { if (!confirm('Delete this paper trade?')) return; pos.splice(pos.findIndex((x) => x.id === +e.target.dataset.del), 1); }
      else return;
      store.set('positions', pos); renderPositions();
    };
    $('modeSel').value = data.state.mode;
    $('modeSel').onchange = () => { data.state.mode = $('modeSel').value; store.set('mode', data.state.mode); S.expiries = []; load({ newSymbol: true }); };
    $('autoSel').value = String(store.get('auto', 0));
    $('autoSel').onchange = () => { store.set('auto', +$('autoSel').value); setAuto(); };
    $('alertsChk').checked = store.get('alerts', false);
    $('alertsChk').onchange = async () => {
      store.set('alerts', $('alertsChk').checked);
      if ($('alertsChk').checked) {
        try { if (data.isNative()) await Capacitor.Plugins.LocalNotifications.requestPermissions(); else if ('Notification' in window) await Notification.requestPermission(); } catch (e) { /* ignore */ }
        if (!+store.get('auto', 0)) toast('Turn on auto-refresh so alerts can fire');
      }
    };
    $('lotList').onchange = (e) => {
      const s = e.target.dataset.lot; if (!s) return;
      const v = parseInt(e.target.value, 10); const l = store.get('lots', {});
      if (v > 0) l[s] = v; else delete l[s];
      store.set('lots', l); if (s === S.sym) { $('lotSizeInput').value = lotSizeFor(s) || ''; requant(); }
    };
    $('transportInfo').textContent = data.isNative() ? 'Android app: fetches NSE directly from your phone.' : 'Windows / web dashboard: fetches NSE through the SRK Options Radar server on this computer. Opened as a plain web page with no server, it runs on demo data.';
    window.addEventListener('resize', () => { if ($('tab-chain').classList.contains('active') && S.a) charts.oi($('oiChart'), S.a); });
    setAuto();
    load({ newSymbol: true });
  }
  document.addEventListener('DOMContentLoaded', init);
})();
