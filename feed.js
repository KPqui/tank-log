/* Flowerphile feed.js (v54, pure): dose suggestions that learn from the grower's own feeds, and top-off learning.
   No DOM, no network. Window.Feed.

   Feed logs carry log.feed = {vol: litres in the bucket/res after the step, ml: {product: ml}, ecBefore?}.
   A calibration point = how much EC one ml per litre of the EC-carrying parts (all parts together, in the ratio used)
   added: k = (EC after − EC before) / (Σ ml of EC parts / vol).
     EC after  = the next log with an EC 1–36 h later (settled; no water change or feed in between), else this log's EC.
     EC before = feed.ecBefore, else the water's own EC on a water change (setup.waterEc, 0 for distilled/RO),
                 else the last EC logged in the 48 h before.
   Prior before any point: plant.doseRef {ml, ec, l, parts} (e.g. 1 ml each of 3 parts in 7.5 L ≈ +0.2) → k0,
   else a generic 0.5 with a wide range. Additives that don't carry EC (Cleanse, enzymes, silica…) keep their ml per litre.

   Top-offs: log.top_l = litres added. Rate = top_l / days since the last top-off or water change.
   Feed.drink gives the average per day for the plant's current phase (and overall), Feed.odd flags a rate that is
   50 % above or below the average of the earlier ones (an early signal: roots, heat, or a leak). */
(function(){
  const NO_EC = /cleanse|clean|silic|enzym|zym|root|rhizo|bacter|ph ?(up|down)|h2o2|peroxide|molass/i;
  const hours = (a, b) => (new Date(b) - new Date(a)) / 36e5;
  const r05 = x => Math.max(0, Math.round(x * 2) / 2), r2 = x => Math.round(x * 100) / 100;
  const isWC = l => (l.actions || []).includes("Water change");
  const isFeed = l => !!(l.feed && l.feed.ml) || (l.actions || []).includes("Fed");
  const ecParts = ml => Object.entries(ml || {}).filter(([n, v]) => +v > 0 && !NO_EC.test(n));
  const mine = (logs, p) => (logs || []).filter(l => l.run === p.id).sort((a, b) => a.at < b.at ? -1 : 1);

  function points(logs, p){
    const L = mine(logs, p), out = [];
    L.forEach((l, i) => {
      const f0 = l.feed; if (!f0 || !f0.ml) return;
      const f = f0.vol ? f0 : Object.assign({}, f0, {vol: p.setup && +p.setup.volume}); if (!f.vol) return;   // v73: no litres typed → the tank's volume
      const sum = ecParts(f.ml).reduce((s, [, v]) => s + +v, 0); if (!sum) return;
      // v73 (KP Dec 18): the values logged with the mix are the "after", taken minutes after mixing; a later log is only
      // the fallback (it already includes drinking and drift, which Feed.settle learns separately)
      let after = l.ec != null ? +l.ec : null;
      if (after == null) for (let j = i + 1; j < L.length; j++){ const n = L[j], h = hours(l.at, n.at); if (h > 36) break; if (isWC(n) || isFeed(n)) break; if (n.ec != null){ after = +n.ec; break; } }
      let before = f.ecBefore != null ? +f.ecBefore : null;
      if (before == null && isWC(l)) before = +((p.setup && p.setup.waterEc) || 0);
      if (before == null) for (let j = i - 1; j >= 0; j--){ const n = L[j]; if (hours(n.at, l.at) > 48) break; if (n.ec != null){ before = +n.ec; break; } }
      if (after == null || before == null) return;
      const k = (after - before) / (sum / f.vol);
      if (k > 0.05 && k < 3) out.push({at: l.at, k, vol: f.vol, from: before, to: after});
    });
    return out;
  }
  function prior(p){
    const r = p.doseRef; if (!r || !r.ml || !r.l) return {k: 0.5, basis: "generic", spread: 0.4};
    const parts = String(r.parts || "").split(/,| and /).filter(s => s.trim()).length || 3;
    return {k: r.ec / (r.ml * parts / r.l), basis: "label", spread: 0.3};
  }
  function lastFeed(logs, p){ const L = mine(logs, p).filter(l => l.feed && l.feed.ml); return L.length ? L[L.length - 1].feed : null; }
  /* v70: a nutrient line's stage parts follow the plant's phase: "Grow A" becomes "Bloom A" from the flip (and back for a
     re-veg), so the log form, Today and the AI all name the same bottles. Lines with other words (Vega/Flores, Veg/Bloom,
     Grow/Flower/Bloom) are covered; anything else keeps its name. */
  const STAGE = [[/\bgrow\b/i, "Bloom", /\bbloom\b/i, "Grow"], [/\bvega\b/i, "Flores", /\bflores\b/i, "Vega"], [/\bveg\b/i, "Bloom", null, null]];
  function stageName(n, phase){
    for (const [g, b, bl, gr] of STAGE){
      if (phase === "bloom" && g.test(n)) return n.replace(g, m => m[0] === m[0].toLowerCase() ? b.toLowerCase() : b);
      if (phase === "grow" && bl && bl.test(n)) return n.replace(bl, m => m[0] === m[0].toLowerCase() ? gr.toLowerCase() : gr); }
    return n;
  }
  const phaseOfP = p => p.phase || (p.flip && p.flip <= new Date().toISOString().slice(0, 10) ? "bloom" : "grow");
  function ratio(p, logs){
    const f = lastFeed(logs, p), ph = phaseOfP(p);
    if (f){ const e = ecParts(f.ml), s = e.reduce((a, [, v]) => a + +v, 0);
      return {parts: e.map(([n, v]) => [stageName(n, ph), +v / s]), extras: Object.entries(f.ml).filter(([n, v]) => +v > 0 && NO_EC.test(n)).map(([n, v]) => [stageName(n, ph), +v / f.vol])}; }
    const names = p.doseRef && p.doseRef.parts ? String(p.doseRef.parts).split(/,| and /).map(s => s.trim()).filter(Boolean) : ["CalMag", "Part A", "Part B"];
    return {parts: names.map(n => [stageName(n, ph), 1 / names.length]), extras: []};
  }
  /* {from, to, vol} → {items:[{name, ml}], extras, basis, n, range:[lo,hi], text} or null */
  function suggest(p, logs, o){
    const vol = +o.vol || (p.setup && +p.setup.volume) || (lastFeed(logs, p) || {}).vol || (p.doseRef && p.doseRef.l);   // v71: the tank's full volume (setup) wins; a logged mix volume can be a one-off
    if (!vol || o.to == null || o.from == null || o.to <= o.from + 0.02) return null;
    const pts = points(logs, p).slice(-5), pr = prior(p);
    let k, lo, hi, basis;
    if (pts.length){ const ks = pts.map(x => x.k); k = ks.reduce((a, b) => a + b, 0) / ks.length; basis = "yours";
      const sp = pts.length >= 2 ? Math.max(0.1, (Math.max(...ks) - Math.min(...ks)) / 2 / k) : 0.2; lo = k * (1 - sp); hi = k * (1 + sp); }
    else { k = pr.k; basis = pr.basis; lo = k * (1 - pr.spread); hi = k * (1 + pr.spread); }
    const totalPerL = (o.to - o.from) / k, R = ratio(p, logs);
    const items = R.parts.map(([n, f]) => ({name: n, ml: r05(totalPerL * vol * f)})).filter(x => x.ml > 0);
    const extras = o.water ? R.extras.map(([n, perL]) => ({name: n, ml: r05(perL * vol)})).filter(x => x.ml > 0) : [];
    const used = items.reduce((s, x) => s + x.ml, 0) / vol, range = [r2(o.from + used * lo), r2(o.from + used * hi)];
    const same = items.length > 1 && items.every(x => x.ml === items[0].ml);
    const list = same ? items[0].ml + " ml each of " + items.map(x => x.name).join(", ") : items.map(x => x.ml + " ml " + x.name).join(", ");
    const why = basis === "yours" ? "from your " + pts.length + " measured feed" + (pts.length > 1 ? "s" : "") : basis === "label" ? "from your dose note, not measured yet" : "a first guess, not measured yet";
    const text = "About " + list + (extras.length ? " (+ " + extras.map(x => x.ml + " ml " + x.name).join(", ") + " as last time)" : "") + " in " + vol + " L → EC ≈ " + range[0] + "–" + range[1] + " (" + why + "). Add half, stir, measure, then the rest.";
    const short = list + (extras.length ? " + " + extras.map(x => x.ml + " ml " + x.name).join(", ") : "") + " → EC ~" + r2((range[0] + range[1]) / 2);
    return {items, extras, basis, n: pts.length, range, vol, text, short};
  }

  /* top-offs: litres per day by phase */
  function drinkPoints(logs, p, phaseAt){
    const L = mine(logs, p), out = []; let last = null;
    for (const l of L){
      if (l.top_l != null && last){ const d = Math.max(0.25, hours(last, l.at) / 24); out.push({at: l.at, perDay: +l.top_l / d, phase: phaseAt ? phaseAt(l.date) : null}); }
      if (l.top_l != null || isWC(l)) last = l.at;
    }
    // v65: a water gauge (custom field) with a known litres-per-mark also measures the stretch since the last fill:
    // the newest reading at least 12 h after it gives a point before the next top-off happens
    const gr = gaugeRate(logs, p, "gauge"), fill = L.filter(l => l.top_l != null || isWC(l)).pop();
    if (gr && fill && fill.gauge != null){ const g = L.filter(l => l.at > fill.at && l.gauge != null).pop();
      if (g && hours(fill.at, g.at) >= 12 && +fill.gauge > +g.gauge) out.push({at: g.at, perDay: (fill.gauge - g.gauge) * gr.lPer / (hours(fill.at, g.at) / 24), phase: phaseAt ? phaseAt(g.date) : null, gauge: true}); }
    return out;
  }
  function drink(logs, p, phaseAt, phase){
    const pts = drinkPoints(logs, p, phaseAt), same = pts.filter(x => !phase || x.phase === phase).slice(-6), use = same.length >= 2 ? same : pts.slice(-6);
    if (!use.length) return null;
    const avg = use.reduce((s, x) => s + x.perDay, 0) / use.length, last = mine(logs, p).filter(l => l.top_l != null || isWC(l)).pop();
    return {perDay: r2(avg), n: use.length, phaseOnly: use === same, since: last ? last.at : null, gauge: use.some(x => x.gauge)};
  }
  function expectTop(logs, p, phaseAt, phase, nowIso){
    const d = drink(logs, p, phaseAt, phase); if (!d || !d.since) return null;
    const days = Math.max(0, hours(d.since, nowIso) / 24);
    return {l: Math.round(d.perDay * days * 10) / 10, perDay: d.perDay, n: d.n, days: Math.round(days * 10) / 10,
      text: "Expect about " + (Math.round(d.perDay * days * 10) / 10) + " L (" + d.perDay + " L/day, average of " + d.n + " top-off" + (d.n > 1 ? "s" : "") + (d.phaseOnly ? " in this stage" : "") + ")."};
  }
  function odd(logs, p, entry, phaseAt){
    if (entry.top_l == null) return null;
    const pts = drinkPoints(logs.concat([entry]), p, phaseAt); if (pts.length < 4) return null;
    const cur = pts[pts.length - 1].perDay, prev = pts.slice(-6, -1), avg = prev.reduce((s, x) => s + x.perDay, 0) / prev.length;
    if (cur > avg * 1.5) return "drinking more than usual (" + r2(cur) + " vs " + r2(avg) + " L/day)";
    if (cur < avg * 0.5) return "drinking less than usual (" + r2(cur) + " vs " + r2(avg) + " L/day)";
    return null;
  }
  /* v56 pH Up/Down: log.phfix = {vol, up?: ml, down?: ml, phBefore}. pH after = the next log 15 min–12 h later
     (nothing else changed in between), else this log's pH. k = pH change per ml/L, per direction. */
  function phPoints(logs, p){
    const L = mine(logs, p), out = [];
    L.forEach((l, i) => {
      const f = l.phfix; if (!f || !f.vol || f.phBefore == null) return;
      const ml = +(f.up || 0) || +(f.down || 0), dir = +(f.up || 0) ? 1 : -1; if (!ml) return;
      let after = l.ph != null ? +l.ph : null;   // v73: logged with the fix = the after (minutes later)
      if (after == null) for (let j = i + 1; j < L.length; j++){ const n = L[j], h = hours(l.at, n.at); if (h > 12) break; if (isWC(n) || isFeed(n) || n.phfix) break; if (n.ph != null){ after = +n.ph; break; } }
      if (after == null) return;
      const k = dir * (after - f.phBefore) / (ml / f.vol);
      if (k > 0.05 && k < 20) out.push({at: l.at, dir, k});
    });
    return out;
  }
  /* v63: what the nutrients do to pH: feeds with pH before (log.before.ph or feed.phBefore) and pH after (this log or the
     next within 2 h, no pH Up/Down in this log) → pH change per ml/L of all nutrient parts. */
  function nutPh(logs, p){
    const L = mine(logs, p), out = [];
    L.forEach((l, i) => { const f = l.feed; if (!f || !f.ml || !f.vol || l.phfix) return;
      const b = (l.before && l.before.ph != null) ? +l.before.ph : f.phBefore != null ? +f.phBefore : null; if (b == null) return;
      const ml = Object.values(f.ml).reduce((s, x) => s + (+x || 0), 0); if (!ml) return;
      let after = l.ph != null ? +l.ph : null;
      if (after == null) for (let j = i + 1; j < L.length; j++){ const n = L[j]; if (hours(l.at, n.at) > 2 || n.phfix || isFeed(n) || isWC(n)) break; if (n.ph != null){ after = +n.ph; break; } }
      if (after != null) out.push((after - b) / (ml / f.vol)); });
    return out.length ? {k: Math.round(out.reduce((s, x) => s + x, 0) / out.length * 100) / 100, n: out.length} : null;
  }
  /* v73 how the water settles after a mix (feed, top-off, water change, pH fix): the values logged with the mix vs the
     next log without a change in between, 20 min to 30 h later. Gives pH and EC drift per hour in the first hours
     (early) and per day after (late), so the app knows what "right after" readings will turn into in THIS setup. */
  function settle(logs, p){
    const L = mine(logs, p), early = {ph: [], ec: []}, late = {ph: [], ec: []};
    L.forEach((l, i) => { if (!(isFeed(l) || isWC(l) || l.phfix || +l.top_l > 0)) return;
      for (let j = i + 1; j < L.length; j++){ const n = L[j], h = hours(l.at, n.at); if (h > 30) break; if (isFeed(n) || isWC(n) || n.phfix || +n.top_l > 0) break; if (h < 1 / 3) continue;
        for (const k of ["ph", "ec"]) if (l[k] != null && n[k] != null) (h <= 6 ? early : late)[k].push((n[k] - l[k]) / (h <= 6 ? h : h / 24));
        if (n.ph != null || n.ec != null) break; } });
    const avg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 100) / 100 : null;
    const r = {phHour: avg(early.ph), ecHour: avg(early.ec), phDay: avg(late.ph), ecDay: avg(late.ec), n: early.ph.length + late.ph.length};
    return r.n >= 2 ? r : null;
  }
  /* v64: values the grower keeps writing into notes become field suggestions. Candidates are general (any setup):
     a water-level gauge (hydro/Autopot/reservoir), pot weight (soil), runoff (coco/soil), fan %, humidifier %, moisture.
     noteFields → [{key, label, short, unit, d, before, n, hint}] for candidates mentioned with a number in ≥ 2 notes in 14 days. */
  const WORDN = {one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, half: 0.5};
  const NOTE_FIELDS = [
    {key: "gauge", label: "Water gauge (marks)", short: "Gauge", unit: "", d: 1, before: true, re: /\b(gauge|water ?level|level (indicator|gauge)|float|drops? icon|icons?)\b|\blevel\b[^.]{0,30}\bdrops?\b/i, hint: "Before and after each top-off: the app learns how many litres one mark is, and when the water runs low."},
    {key: "pot_kg", label: "Pot weight kg", short: "Pot", unit: " kg", d: 1, before: true, re: /\b(pot weigh(s|t|ed)?|weigh(s|ed)? the pot|pot (is|at) \d)/i, hint: "Before and after watering: the app learns how fast the pot dries."},
    {key: "runoff_ec", label: "Runoff EC", short: "Runoff EC", unit: "", d: 1, re: /\brun-?off\b[^.]{0,20}\bec\b|\bec\b[^.]{0,12}\brun-?off/i, hint: "Runoff EC shows salt build-up in the medium."},
    {key: "fan_pct", label: "Fan %", short: "Fan", unit: " %", d: 0, re: /\bfan\b[^.]{0,20}\d+\s*%/i, hint: "Fan settings next to the climate tiles show what each change did."},
    {key: "hum_pct", label: "Humidifier %", short: "Humidifier", unit: " %", d: 0, re: /\bhumidifier\b[^.]{0,25}\d+\s*%/i, hint: "Humidifier settings next to the RH tile show what each change did."}];
  // numbers in a stretch of text: digits, "4/6", number words, "almost the fifth" (−0.2), "just past/over" (+0.2), "between 2 and 3" (2.5)
  function numIn(t){
    const bt = /between (?:the )?(?:drops? |marks? |icons? )?(\w+) and (?:the )?(\w+)/i.exec(t); if (bt){ const a = val(bt[1]), b = val(bt[2]); if (a != null && b != null) return (a + b) / 2; }
    const m = /(almost|nearly|just under|just below|just past|just over|about|around|~)?\s*(?:the |at |at the |drop |mark |icon )*(\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|first|second|third|fourth|fifth|sixth|seventh|eighth)(?:st|nd|rd|th)?\b/i.exec(t);
    if (!m) return null; let v = val(m[2]); if (v == null) return null;
    if (/almost|nearly|just under|just below/i.test(m[1] || "")) v -= 0.2; if (/just past|just over/i.test(m[1] || "")) v += 0.2;
    return Math.round(v * 10) / 10;
  }
  function val(x){ x = String(x).toLowerCase().replace(",", "."); return WORDN[x] != null ? WORDN[x] : isFinite(+x) ? +x : null; }
  /* a gauge-like note → {before, after}: the text around "before" and after "after"; one number alone = after */
  function parseNote(note, key){
    const c = NOTE_FIELDS.find(x => x.key === key); if (!c || !note || !c.re.test(note)) return null;
    const t = note.replace(/\d+[.,]?\d*\s*(l|ml|litres?|liters?)\b/gi, " ");      // litres added are not gauge readings
    // clause by clause (". ; ,"): a clause with "before" gives the before reading, one with "after" the after reading
    let before = null, after = null, plain = null;
    for (const cl of t.split(/[.;,]\s|[.;,]$/)){ const n = numIn(cl); if (n == null) continue;
      if (/\bbefore\b/i.test(cl)) before = before ?? n; else if (/\bafter\b|\bto (just |about )?(past|the)\b/i.test(cl)) after = after ?? n; else if (c.re.test(cl)) plain = plain ?? n; }
    if (before == null && after == null){ if (plain == null) return null;   // a lone reading next to litres added = the before
      if (/\d\s*(l|litres?|liters?)\b/i.test(note)) before = plain; else after = plain; }
    if (before == null && after == null) return null;
    return {before, after};
  }
  function noteFields(logs, p, T){
    const have = new Set([...((p.ui && p.ui.custom) || []).map(c => c.key), ...Object.keys(p.fieldNo || {})]);
    const L = mine(logs, p).filter(l => l.note && l.date && (!T || (Date.parse(T) - Date.parse(l.date)) <= 14 * 864e5));
    return NOTE_FIELDS.filter(c => !have.has(c.key)).map(c => Object.assign({}, c, {n: L.filter(l => parseNote(l.note, c.key)).length})).filter(c => c.n >= 2).map(c => { const o = Object.assign({}, c); delete o.re; return o; });
  }
  /* litres per gauge mark from top-offs with a before and after reading (median; ≥ 2 points) */
  function gaugeRate(logs, p, key){
    key = key || "gauge"; const pts = [];
    for (const l of mine(logs, p)){ const b = l.before && l.before[key], a = l[key]; if (b == null || a == null || !(+l.top_l > 0) || a - b < 0.3) continue; pts.push(+l.top_l / (a - b)); }
    if (pts.length < 2) return null; pts.sort((x, y) => x - y); return {lPer: Math.round(pts[pts.length >> 1] * 100) / 100, n: pts.length};
  }
  function phSuggest(p, logs, o){
    const vol = +o.vol || (p.setup && +p.setup.volume) || (lastFeed(logs, p) || {}).vol || (p.doseRef && p.doseRef.l);
    if (!vol || o.from == null || o.to == null || Math.abs(o.to - o.from) < 0.05) return null;
    const dir = o.to > o.from ? 1 : -1, pts = phPoints(logs, p).filter(x => x.dir === dir).slice(-5);
    const k = pts.length ? pts.reduce((a, x) => a + x.k, 0) / pts.length : 2;   // first guess: 1 ml per 4 L moves ~0.5
    const ml = Math.abs(o.to - o.from) / k * vol, r = ml < 2 ? Math.max(0.1, Math.round(ml * 10) / 10) : Math.round(ml * 2) / 2;
    const name = dir > 0 ? "pH Up" : "pH Down";
    return {ml: r, dir, n: pts.length, text: "About " + r + " ml " + name + " in " + vol + " L to go from " + o.from + " to ~" + o.to + " (" + (pts.length ? "from your " + pts.length + " measured correction" + (pts.length > 1 ? "s" : "") : "a first guess, not measured yet") + "). Add half, stir, wait 10–15 min, measure, then the rest."};
  }
  /* v57 soil watering rhythm: days between waterings (actions Watered / Reservoir refilled), per phase when there are
     ≥ 2 in this phase; with logged pot weights (pot_kg, weighed BEFORE watering) also the weight it usually gets watered at
     and the dry-back per day, so the next watering is predicted from the latest weight. Works with feel only, too. */
  const WAT = /^(Watered|Reservoir refilled)$/;
  function rhythm(logs, p, phaseAt, phase){
    const W = mine(logs, p).filter(l => (l.actions || []).some(a => WAT.test(a)));
    if (W.length < 2) return null;
    const iv = []; for (let i = 1; i < W.length; i++) iv.push({d: hours(W[i - 1].at, W[i].at) / 24, phase: phaseAt ? phaseAt(String(W[i].date || W[i].at).slice(0, 10)) : null});
    const same = iv.filter(x => !phase || x.phase === phase).slice(-4), use = same.length >= 2 ? same : iv.slice(-4);
    const every = use.reduce((s, x) => s + x.d, 0) / use.length, last = W[W.length - 1];
    const out = {every: Math.round(every * 10) / 10, n: use.length, phaseOnly: use === same, last: last.at};
    const wAt = W.map(l => l.pot_kg).filter(x => x != null).slice(-4);
    if (wAt.length >= 2){
      out.waterAt = Math.round(wAt.reduce((a, b) => a + +b, 0) / wAt.length * 10) / 10;
      const L = mine(logs, p).filter(l => l.pot_kg != null && l.at > last.at);   // weights since the last watering
      if (L.length){ const lw = L[L.length - 1], rate = L.length >= 2 ? (+L[0].pot_kg - +lw.pot_kg) / Math.max(0.25, hours(L[0].at, lw.at) / 24) : null;
        out.latest = +lw.pot_kg; out.latestAt = lw.at; if (rate && rate > 0) out.rate = Math.round(rate * 100) / 100; }
    }
    return out;
  }
  function nextWater(logs, p, phaseAt, phase){
    const r = rhythm(logs, p, phaseAt, phase); if (!r) return null;
    let at = new Date(new Date(r.last).getTime() + r.every * 864e5), how = "every ~" + r.every + " days (last " + r.n + " waterings" + (r.phaseOnly ? " in this stage" : "") + ")";
    if (r.waterAt && r.latest != null && r.rate){ const t = new Date(new Date(r.latestAt).getTime() + Math.max(0, (r.latest - r.waterAt) / r.rate) * 864e5);
      if (t < at) at = t; how += "; by weight: you water at ~" + r.waterAt + " kg, it loses ~" + r.rate + " kg/day"; }
    return {date: at.toISOString().slice(0, 10), how, r};
  }
  function oddWater(logs, p, entry, phaseAt, phase){
    if (!(entry.actions || []).some(a => WAT.test(a))) return null;
    const r = rhythm(logs, p, phaseAt, phase); if (!r || r.n < 3) return null;
    const d = hours(r.last, entry.at) / 24;
    if (d < r.every * 0.6) return "watered sooner than usual (" + d.toFixed(1) + " vs ~" + r.every + " days): heat, a bigger plant, or a small pot?";
    if (d > r.every * 1.6) return "watered later than usual (" + d.toFixed(1) + " vs ~" + r.every + " days)";
    return null;
  }
  const api = {settle, stageName, points, prior, suggest, drink, expectTop, odd, ecParts, phPoints, phSuggest, nutPh, noteFields, parseNote, gaugeRate, rhythm, nextWater, oddWater};
  if (typeof window !== "undefined") window.Feed = api;
  if (typeof module !== "undefined") module.exports = api;
})();
