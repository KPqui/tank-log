/* Flowerphile · premix.js — working from a premix: nutrient water mixed once in a jug or canister, then poured from
   for several top-offs or waterings (pure functions, no network, no storage).
     Premix.batches(logs, p)          every premix with what is left: [{id, at, date, l, ml, ec, ph, poured, left, pours, open}]
     Premix.current(logs, p)          the newest premix with water left, or null
     Premix.share(b, litres)          the nutrients in `litres` of a premix: {name: ml}
     Premix.target(p, date)           the EC range the plan wants on that day (p.ecPlan [{from, ec}] wins over targets.ec)
     Premix.next(p, logs, o)          the next premix: {l, ec, items, extras, short, why, basis, lasts, perL} or null
     Premix.state(p, logs, o)         {cur, left, perDay, lastsDays, emptyOn, mixOn, next} for Today, the log form and the rules
   A log that mixes one carries log.mixed = {l, ml: {name: ml}, ec, ph}; a log that pours from it carries log.from = that
   log's id, the litres in top_l (water_l in soil), and a feed {ml, vol} counted from the premix's recipe, so the dose
   learning in feed.js sees it as any other feed. Nothing here needs a sensor: the more readings, the closer the numbers. */
(function(){
  const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100, r05 = x => Math.round(x * 2) / 2;
  const NO_EC = /cleanse|clean|silic|enzym|zym|root|rhizo|bacter|ph ?(up|down)|h2o2|peroxide|molass/i;
  const mine = (logs, p) => logs.filter(l => l.run === p.id && l.at && !l.history).sort((a, b) => a.at < b.at ? -1 : 1);
  const poured = l => +l.pm_l > 0 ? +l.pm_l : +l.top_l > 0 ? +l.top_l : +l.water_l > 0 ? +l.water_l : 0;
  const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("sv"); };
  const hydro = p => (p.medium || "hydro") === "hydro";
  const tankVol = p => +((p.setup || {}).volume) || null;
  const wEc = p => +((p.setup || {}).waterEc) || 0;

  function batches(logs, p){
    const B = [];
    for (const l of mine(logs, p)){
      if (l.mixed && +l.mixed.l > 0) B.push({id: l.id, at: l.at, date: l.date, l: +l.mixed.l, ml: Object.assign({}, l.mixed.ml), ec: l.mixed.ec != null ? +l.mixed.ec : null, ph: l.mixed.ph != null ? +l.mixed.ph : null, ecEst: !!l.mixed.ecEst, poured: 0, pours: [], gone: !!l.mixed.gone});
      if (l.from){ const b = B.find(b => b.id === l.from); if (b){ const v = poured(l); b.poured += v; b.pours.push({at: l.at, l: v, wc: (l.actions || []).some(a => /water change/i.test(a))}); } }
      if (l.premixGone){ const b = B.find(b => b.id === l.premixGone); if (b) b.gone = true; }
    }
    for (const b of B){ b.poured = r1(b.poured); b.left = Math.max(0, r1(b.l - b.poured)); b.open = !b.gone && b.left >= 0.2; }
    return B;
  }
  const current = (logs, p) => { const o = batches(logs, p).filter(b => b.open); return o.length ? o[o.length - 1] : null; };
  const share = (b, litres) => { const f = Math.max(0, +litres || 0) / b.l, o = {}; for (const [n, v] of Object.entries(b.ml || {})) if (+v > 0) o[n] = r2(+v * f); return o; };

  /* the plan: p.ecPlan = [{from, ec: [lo, hi] tank, jug: premix EC, ml: {name: ml per jug}}] (rows from a premix plan or a
     review); p.premix = {l: litres per jug, jugs: jugs mixed at once}. Without a plan: the plant's EC target. */
  const rows = p => (p.ecPlan || []).filter(x => x && x.from && Array.isArray(x.ec)).sort((a, b) => a.from < b.from ? -1 : 1);
  const rowAt = (p, date) => { const r = rows(p).filter(x => x.from <= date); return r.length ? r[r.length - 1] : null; };
  const nextRow = (p, date) => rows(p).find(x => x.from >= date) || null;
  function target(p, date){ const r = rowAt(p, date); return r ? r.ec : (p.targets || {}).ec || null; }
  const size = (p, last) => { const c = p.premix || {}; return c.l ? +c.l * (+c.jugs || 1) : last ? last.l : 5; };
  // the tank's EC at a time: the newest reading at or before it (a "before" value counts, it is the tank before a pour)
  function ecAt(L, at){ let v = null; for (const l of L){ if (l.at > at) break; const b = (l.before || {}).ec ?? (l.feed || {}).ecBefore; if (l.ec != null) v = {at: l.at, ec: +l.ec}; else if (b != null) v = {at: l.at, ec: +b}; } return v; }
  function firstBefore(L, at){ const l = L.find(l => l.at >= at && ((l.before || {}).ec != null || (l.feed || {}).ecBefore != null)); return l ? {at: l.at, ec: +((l.before || {}).ec ?? l.feed.ecBefore)} : ecAt(L, at); }

  /* how much strength the plant takes out per litre it drinks ("perL", EC units), from the premixes it already drank:
     over one premix the tank went from Es to Ee while P litres at strength J went in, so per litre it took J − (Ee − Es)·V/P.
     Without a premix behind it: the tank's own rates from feed.js (eat / drink), else the target itself (a first guess). */
  function perLitre(p, logs, o){
    // a water change from the premix sets the tank (its after-value is the start); only top-offs count as drinking
    const V = tankVol(p), L = mine(logs, p), B = batches(logs, p).filter(b => b.ec != null && !b.ecEst && b.pours.filter(x => !x.wc).length >= 2);
    if (V && B.length){ const b = B[B.length - 1], wc = b.pours.filter(x => x.wc).pop(), tops = b.pours.filter(x => !x.wc && (!wc || x.at > wc.at)), P = tops.reduce((a, x) => a + x.l, 0);
      const s = wc ? ecAt(L, wc.at) : firstBefore(L, tops[0].at), e = ecAt(L, "9999");
      if (P >= 1.5 && s && e && e.at > s.at){ const v = b.ec - (e.ec - s.ec) * V / P; if (v > 0 && v < 4) return {v: r2(v), basis: "your last premix (" + b.date.slice(5) + ")"}; } }
    const t = o && o.trip; if (t && t.eat != null && t.perDay > 0){ const v = t.eat / t.perDay; if (v > 0 && v < 4) return {v: r2(v), basis: "how fast your tank eats and drinks"}; }
    const tg = target(p, (o && o.today) || new Date().toLocaleDateString("sv")); return tg ? {v: r2((tg[0] + tg[1]) / 2), basis: "a first guess (the target), not learned yet"} : null;
  }

  /* the next premix, mixed on `o.mixOn`. o = {today, mixOn, perDay, trip, suggest(from, to, vol)} (suggest = Feed.suggest) */
  function next(p, logs, o){
    o = o || {}; const T = o.today || new Date().toLocaleDateString("sv"), on = o.mixOn || T, B = batches(logs, p), last = B.filter(b => b.ec != null && !b.ecEst).pop() || B[B.length - 1] || null;
    const l = size(p, last), w = wEc(p), perDay = o.perDay || null, lasts = perDay ? r1(l / perDay) : null, row = rowAt(p, addDays(on, Math.min(3, Math.round((lasts || 4) / 2)))), tg = row ? row.ec : target(p, on); if (!tg) return null;
    const L = mine(logs, p), now = ecAt(L, "9999"), mid = (tg[0] + tg[1]) / 2, V = tankVol(p), jugL = +((p.premix || {}).l) || 5;
    const learned = B.some(b => b.ec != null && !b.ecEst && b.pours.filter(x => !x.wc).length >= 2), pl = hydro(p) && V && now && learned ? perLitre(p, logs, o) : null;
    let ec, why;
    if (pl && /premix/.test(pl.basis)){
      // step by step: the tank moves at most 0.2 toward the target over one premix, so a new target is reached over a few
      const step = Math.max(-0.2, Math.min(0.2, mid - now.ec)), E1 = now.ec + step; ec = pl.v + step * V / l;
      why = "Tank EC " + now.ec + " → aim " + r2(E1) + (Math.abs(mid - E1) > 0.05 ? " on the way to " + r2(mid) : "") + "; the plant takes ~" + pl.v + " per litre it drinks (" + pl.basis + ").";
    } else if (row && row.jug){ ec = +row.jug;
      const off = now ? (now.ec < tg[0] - 0.1 ? 0.2 : now.ec > tg[1] + 0.1 ? -0.2 : 0) : 0; ec += off;
      why = "From the plan for " + row.from.slice(5) + ": tank " + tg[0] + "–" + tg[1] + (off ? ", " + (off > 0 ? "+0.2 because the tank is low" : "−0.2 because the tank is high") + " (EC " + now.ec + ")" : "") + "."; }
    else { const k = hydro(p) ? +((p.premix || {}).ratio) || 1.35 : 1; ec = mid * k;
      why = hydro(p) ? "About " + k + " × the tank target " + tg[0] + "–" + tg[1] + " (a first guess; it is learned from where the tank settles)." : "Feed strength for the target " + tg[0] + "–" + tg[1] + "."; }
    // never jump: at most ±0.4 against the last premix, never below the water itself, never above 3
    if (last && last.ec != null) ec = Math.max(last.ec - 0.4, Math.min(last.ec + 0.4, ec));
    ec = r1(Math.max(w + 0.1, Math.min(3, ec)));
    // the recipe: your last premix scaled (strength-giving bottles by strength, the others per litre), else the plan's, else a first guess
    let items = [], extras = [], basis;
    const scale = (ml, from, perL) => { const f = (ec - w) / (from - w); for (const [n, v] of Object.entries(ml)) if (+v > 0) (NO_EC.test(n) ? extras : items).push({name: n, ml: r05(+v * perL * l * (NO_EC.test(n) ? 1 : f))}); };
    if (last && last.ec != null && last.ec - w > 0.05 && Object.keys(last.ml).length){ scale(last.ml, last.ec, 1 / last.l); basis = "your last premix, scaled"; }
    else if (row && row.ml && row.jug && row.jug - w > 0.05){ scale(row.ml, +row.jug, 1 / jugL); basis = "the premix plan"; }
    else if (o.suggest){ const s = o.suggest(w, ec, l); if (s){ items = s.items; extras = s.extras || []; basis = "your feeds so far"; } }
    items = items.filter(x => x.ml > 0); extras = extras.filter(x => x.ml > 0);
    const jugs = +((p.premix || {}).jugs) || 1, vol = jugs > 1 && l === jugL * jugs ? jugs + " × " + jugL + " L" : l + " L", per = jugs > 1 ? " (all jugs together)" : "";
    const list = items.map(x => x.name + " " + x.ml).join(" · ") + (items.length ? " ml" : "");
    const short = vol + (list ? " · " + list : "") + (extras.length ? " · " + extras.map(x => x.name + " " + x.ml + " ml").join(" · ") : "") + per + " → EC ~" + ec;
    return {l, vol, ec, items, extras, short, why, basis: basis || null, lasts, target: tg, row: row ? row.from : null};
  }

  /* the premix today: what is left, when it runs out, when to mix the next one (a day before) */
  function state(p, logs, o){
    o = o || {}; const T = o.today || new Date().toLocaleDateString("sv"), cur = current(logs, p), perDay = o.perDay || null;
    const planned = rows(p).length > 0; if (!cur && !batches(logs, p).length && !planned) return null;
    const lastsDays = cur && perDay ? r1(cur.left / perDay) : null, emptyOn = lastsDays != null ? addDays(T, Math.floor(lastsDays)) : null;
    // without a premix: the plan's next mixing day (or today); with one: a day before it runs out, or the plan's day if sooner
    const nr = nextRow(p, T), nrIn = nr && (!cur || nr.from > cur.date) ? nr.from : null;
    let mixOn = !cur ? (nrIn || T) : emptyOn ? (emptyOn <= addDays(T, 1) ? T : addDays(emptyOn, -1)) : nrIn;
    if (cur && nrIn && mixOn && nrIn < mixOn) mixOn = nrIn;
    const age = cur ? Math.round((Date.parse(T + "T12:00:00") - Date.parse(cur.date + "T12:00:00")) / 864e5) : null;
    return {cur, planned, left: cur ? cur.left : 0, perDay, lastsDays, emptyOn, mixOn, age, next: next(p, logs, Object.assign({}, o, {mixOn: mixOn || T}))};
  }
  window.Premix = {batches, current, share, target, rowAt, next, state, perLitre, NO_EC};
})();
