/* Flowerphile · guest.js — what a guest sees while the owner is away (pure functions, no network, no storage).
   The app (Settings → Away) and the guest page (guest.html) share it, so the page, the print sheet and the import agree.
     Guest.options(plants, tasks, cfg, env)  the steps the owner can hand over, in plain words, ready to edit
     Guest.build(plants, tasks, cfg, env)    the sheet: {from, to, contact, note, plants: [...], items: [{id, plant, date, title, text}]}
     Guest.verdict(key, v, range)            {level: "fine" | "near" | "far", text}: says clearly when a reading is right
     Guest.phStep(state, v, plant)           the guided pH correction, one decision per reading
     Guest.html(sheet)                       the print version
     Guest.toLog(name, body, ctx)            one guest entry → one new log row (or null); never an edit
   Numbers come from rules.js/feed.js and the owner's settings: far-off limits, 15 min wait ("wait 10–15 minutes"),
   half the amount first, then the rest (= 2 doses unless the owner sets fewer or more).
   Handling: pH products burn skin and eyes, never mix Up and Down (Growth Technology, Handling Hazardous Liquids);
   gloves and glasses (Future Harvest pH Up data sheet). Daily pH checks: Oklahoma State Extension, HLA-6722. */
(function(){
  const WAIT = 15, MAX = 2;
  const NAME = {ph: "pH", ec: "Strength (EC)", water: "Water temperature °C", air: "Air temperature °C", rh: "Humidity %", jar_rh: "Humidity in the jar %", gap: "Lamp to the tallest tip, cm", ppfd: "Light (PPFD) at the tallest tip, optional"};
  const LIMIT = {ph: [3, 10], ec: [0, 5], water: [5, 40], air: [0, 50], rh: [5, 100], jar_rh: [5, 100], gap: [1, 200], ppfd: [0, 2500]};   // outside = a typing or meter error
  const NEVER = ["feed", "ph", "light", "stress", "shelf", "topdress", "checkin"];     // water, measure, report: nothing else is handed over
  const kind = t => (t.mix || []).includes("topoff") ? "topoff" : (t.mix || []).includes("water") ? "water" : window.Rules.kindOf(t);
  const r1 = x => Math.round(x * 10) / 10;

  /* env(p) = {phase, targets, fields} from the app */
  /* v81 a plant under a lamp: the guest checks the gap to the tallest tip (the stretch can close it fast); PPFD only with a meter or app */
  const GAP = 25, lit = (p, e) => ["grow", "bloom"].includes(e.phase) && (((p.setup || {}).where === "indoor") || !!(p.setup || {}).light);
  function ranges(p, e, c){
    const t = e.targets || {}, hydro = (p.medium || "hydro") === "hydro", grow = ["grow", "bloom"].includes(e.phase), R = {};
    const put = (k, ok, far) => { if (ok) R[k] = {ok, far}; };
    if (grow && hydro){ const ec = t.ec;
      put("ph", t.ph || [5.8, 6.2], [5.4, 6.6]); put("ec", ec, ec && [Math.round((ec[0] - 0.15) * 100) / 100, r1(ec[1] + 0.4)]); put("water", t.water || [18, 23], [null, 25]); }
    if (grow && (e.fields || []).includes("air")) put("air", t.air, [null, 30]);
    if (lit(p, e) && !(c && c.gap === 0)){ const g = Math.round(+(c && c.gap) || GAP); put("gap", [g, 200], [g, null]); if (t.ppfd) put("ppfd", [t.ppfd[0], t.ppfd[1] + 100], [null, t.ppfd[1] + 100]); }
    if (e.phase === "dry"){ put("air", t.air, null); put("rh", t.rh, [50, 65]); }
    if (e.phase === "cure") put("jar_rh", t.jar_rh, [55, 65]);
    return R;
  }
  const water = x => x === "mix" ? "the prepared water (plain water only if it runs out)" : x === "water" ? "plain water" : "the water the owner names";
  const pourText = c => (c.pour === "mix" ? "Shake the canister with the prepared water and use that first. Close it again; keep it out of the light. Only if it runs out: plain water." : c.pour === "water" ? "Only plain water, nothing else in it." : "Ask the owner which water to use.") + " " + (c.fill ? "Fill up to " + c.fill + ", never higher." : "Fill up to the usual mark, never higher.") + " Pour slowly.";
  function plain(t, p, c){
    const k = kind(t), hydro = (p.medium || "hydro") === "hydro", fill = c.fill ? " If the water is lower than " + c.fill + ", fill it up to there with " + water(c.pour) + ", never higher." : "";
    if (/^(check|remeasure)-/.test(t.gen || "") || k === "remeasure" || /^check:/i.test(t.title)) return hydro
      ? ["Measure and look", "Measure and note the numbers. Then look at the plant: upright and green is good." + fill]
      : ["Lift the pot and look", "Light pot: water slowly with plain water until a little runs out at the bottom. Heavy pot: wait. Too much water does more harm than too little. Upright and green is good."];
    if (/^dry-check-/.test(t.gen || "")) return ["Check the drying room", "Read the temperature and humidity and note them. Leave everything hanging as it is."];
    if (k === "burp") return ["Open the jars", "Open every jar for about 10 minutes, then close it again. If there is a humidity display in the jar, read it before you open it."];
    if (k === "topoff") return ["Fill up the water", pourText(c)];
    if (k === "water") return ["Lift the pot", "Light pot: water slowly with plain water until a little runs out at the bottom. Heavy pot: wait."];
    return [t.title, t.detail || "", true];   // the owner's own words may be private or not meant for a guest: off until ticked
  }
  const inTime = (t, cfg) => t.status === "open" && t.due && t.due <= cfg.to;
  const pcfg = (cfg, p, i) => Object.assign({on: true, label: "Plant " + (i + 1), fill: "", max: MAX}, (cfg.plants || {})[p.id]);
  function rows(plants, tasks, cfg){
    const out = []; plants.forEach((p, i) => { const c = pcfg(cfg, p, i); if (!c.on) return;
      for (const t of tasks.filter(t => t.run === p.id && inTime(t, cfg)).sort((a, b) => a.due < b.due ? -1 : 1)){ const k = kind(t); if (NEVER.includes(k)) continue;
        const [title, text, own0] = plain(t, p, c), key = p.id + "|" + title, own = (cfg.items || {})[key] || {};
        out.push({key, id: t.id, plant: p.id, label: c.label, date: t.due < cfg.from ? cfg.from : t.due, on: own.on != null ? own.on : !own0, title: own.title || title, text: own.text != null ? own.text : text}); } });
    return out;
  }
  function options(plants, tasks, cfg){ const m = new Map();
    for (const r of rows(plants, tasks, cfg)){ const o = m.get(r.key); if (o) o.dates.push(r.date); else m.set(r.key, Object.assign({}, r, {dates: [r.date]})); } return [...m.values()]; }
  function build(plants, tasks, cfg, env){
    const on = plants.map((p, i) => [p, pcfg(cfg, p, i)]).filter(x => x[1].on);
    const seen = new Set(), fills = [], all = rows(plants, tasks, cfg).filter(r => r.on);
    // a tank that runs low in time gets its fill-up days, whether or not the plan has a step for it (from its own drinking)
    for (const [p, c] of on){ const e0 = env(p), t = e0.trip; if (!t) continue; const step = Math.max(1, Math.floor(t.lasts)), n0 = e0.now || {};
      // v81 the first fill comes when the tank the owner left runs low, not on the first day
      let off = 0; if (n0.at && n0.gauge != null && n0.full){ const left = Math.floor(t.lasts * Math.min(1, n0.gauge / n0.full)), gone = Math.round((Date.parse(cfg.from + "T12:00:00") - Date.parse(new Date(n0.at).toLocaleDateString("sv") + "T12:00:00")) / 864e5); off = Math.max(0, left - gone); }
      for (const [i, d] of days(cfg.from, cfg.to).entries()) if (i >= off && (i - off) % step === 0 && d < cfg.to && !all.some(r => r.plant === p.id && r.date === d && r.title === "Fill up the water")) fills.push({id: "fill-" + d, key: p.id + "|Fill up the water", plant: p.id, date: d, title: "Fill up the water", text: pourText(c) + " About " + Math.round(t.perDay * step * 10) / 10 + " L" + (i > off ? "" : " or less") + " is normal."}); }
    const items = fills.concat(all).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).filter(r => { const k = r.key + r.date; return !seen.has(k) && seen.add(k); }).map(({id, plant, date, title, text}) => ({id, plant, date, title, text}));
    return {v: 1, from: cfg.from, to: cfg.to, contact: cfg.contact || "", note: cfg.note || "", items,
      plants: on.map(([p, c]) => { const e = env(p), R = ranges(p, e, c), hydro = !!R.ph;
        // strength is expected to fall while nobody feeds: the lowest normal value for each day, so a faster fall still shows
        let ecDay = null; if (e.trip && R.ec && c.pour){ const mix = c.pour === "mix" ? +c.mixEc || 0 : 0; ecDay = {}; days(cfg.from, cfg.to).forEach((d, i) => { ecDay[d] = Math.min(R.ec.far[0], e.trip.ec(i, mix)[0]); }); }
        return {id: p.id, label: c.label, now: e.now || null, trip: hydro && e.trip ? {perDay: e.trip.perDay, high: e.trip.high, lasts: e.trip.lasts} : null, water: hydro, ranges: R, moves: hydro ? e.moves || null : null, pour: hydro ? c.pour || null : null, ecDay, back: hydro && e.back && e.back.back / e.back.n >= 0.75 ? e.back : null,
          ph: hydro ? {down: +c.down || 0, up: +c.up || 0, max: Math.max(1, Math.min(4, Math.round(+c.max || MAX))), wait: WAIT} : null}; })};
  }

  /* what still has to be decided before anything goes to a guest: which water, for every water tank */
  function missing(plants, cfg, env){
    for (const [i, p] of plants.entries()){ const c = pcfg(cfg, p, i); if (!c.on || !ranges(p, env(p), c).ph) continue;
      if (c.pour !== "water" && c.pour !== "mix") return {plant: p, text: "choose what the guest pours: plain water or water you mixed before."};
      if (c.pour === "mix" && !(+c.mixEc > 0)) return {plant: p, text: "enter the EC of the water you mixed."}; } return null; }
  /* the water to recommend from the tank's own data: plain only if the strength stays in the normal zone until the end */
  const advise = (trip, n, ec) => { if (!trip || !ec) return null; const w = trip.ec(n, 0); return {pour: w[0] >= ec[0] - 0.15 ? "water" : "mix", litres: Math.ceil(trip.high * n), water: w}; };
  /* the ranges for one day */
  const on = (pl, d) => pl.ecDay && pl.ecDay[d] != null && pl.ranges.ec ? Object.assign({}, pl.ranges, {ec: {ok: pl.ranges.ec.ok, far: [pl.ecDay[d], pl.ranges.ec.far[1]]}}) : pl.ranges;

  /* how much this plant's pH usually moves in a day by itself (median; at least 3 pairs, nothing added in between) */
  function phMoves(logs, run){
    const L = logs.filter(l => l.run === run && l.at).sort((a, b) => a.at < b.at ? -1 : 1), d = []; let last = null;
    for (const l of L){ const touched = l.phfix || l.feed || +l.top_l > 0 || (l.actions || []).some(a => /ph adjusted|fed|topped off|water change/i.test(a));
      if (touched) last = null;
      else if (l.ph != null){ if (last){ const h = (Date.parse(l.at) - Date.parse(last.at)) / 36e5; if (h >= 6 && h <= 48) d.push(Math.abs(l.ph - last.ph) / h * 24); } last = l; } }
    if (d.length < 3) return null; d.sort((a, b) => a - b); return Math.max(0.1, r1(d[d.length >> 1]));
  }
  /* the suggested dose: half of what brings the water from the far-off limit to the middle of the range */
  function phDose(p, logs, dir, targets){
    const ok = (targets || {}).ph || [5.8, 6.2], s = window.Feed.phSuggest(p, logs, {from: dir > 0 ? 5.4 : 6.6, to: r1((ok[0] + ok[1]) / 2)});
    return s && {ml: Math.max(0.1, Math.floor(s.ml * 5) / 10), full: s.ml, measured: s.n};
  }

  const drift = pl => "pH moves up and down by itself, that is normal" + (pl && pl.moves ? ": here usually about " + pl.moves + " in a day" : "") + ".";
  function verdict(k, v, R, pl){
    const [lo, hi] = R.ok, far = R.far || [null, null], side = v < lo ? -1 : v > hi ? 1 : 0, low = side < 0;
    if (!side) return {level: "fine", text: "Fine. " + v + " is right where it should be. Nothing to do."};
    const isFar = (far[0] != null && v < far[0]) || (far[1] != null && v > far[1]);
    if (!isFar) return {level: "near", text: {
      ph: "Fine. " + v + " is not in the middle, but it is still in the safe zone (" + far.join("–") + "). " + drift(pl) + " Please add nothing.",
      ec: low ? "Fine. It slowly falls because the plant is eating; that is expected. Please add nothing extra." : "Fine. A bit strong is okay. Please add nothing.",
      water: low ? "Okay. A bit cool is no hurry. The owner will see it." : "Okay for now, a bit warm. Keep the lid shut and measure again tomorrow.",
      jar_rh: low ? "Okay, a bit dry. Keep the jars closed." : "A bit moist. Leave the jars open 20–30 minutes today."}[k] || "Okay. A little " + (low ? "low" : "high") + ", no hurry. The owner will see it."};
    return {level: "far", text: "Please measure once more to be sure. If it stays at about " + v + ": " + ({
      ec: low ? "it is lower than expected. Add nothing extra, and tell the owner today." : "it is stronger than expected. Add nothing, and tell the owner today.",
      water: "the water is too warm. Keep the lid shut, check that the air pump is bubbling, and contact the owner today.",
      gap: "the plant is close to the lamp. Raise the lamp a few cm if that is easy and safe, otherwise contact the owner today. Never lower it.",
      ppfd: "the light is strong for this plant. Raise the lamp a few cm if that is easy, and tell the owner. Phone apps are rough, so no hurry.",
      air: "it is too warm in there. Check that the fan is running and contact the owner today.",
      rh: low ? "it is too dry in there. Tell the owner today." : "it is too damp in there. Contact the owner today.",
      jar_rh: low ? "keep the jars closed and tell the owner." : "open the jars and contact the owner today."}[k] || "contact the owner today.")};
  }

  /* state for one plant and one day: {dir, doses, far, stop}. do: fine | again | dose | stop */
  const OWNER = "Please add nothing more today and contact the owner. One day like this is not a disaster.";
  function phStep(st, v, pl){
    st = Object.assign({dir: 0, doses: 0, far: 0, stop: false}, st);
    const far = pl.ranges.ph.far, vd = verdict("ph", v, pl.ranges.ph, pl), dir = v > far[1] ? -1 : v < far[0] ? 1 : 0;
    if (!dir) return {st: Object.assign(st, {far: 0}), do: "fine", text: st.doses ? "Well done. " + v + " is back in the safe zone. Stop here, even if it is not in the middle; it settles by itself." : vd.text};
    const stop = why => ({st: Object.assign(st, {stop: true}), do: "stop", text: why + " " + OWNER});
    if (st.stop) return stop("pH " + v + " is still outside the safe zone.");
    if (st.dir && dir !== st.dir) return stop("pH " + v + " has gone past the other side. Never correct in both directions on one day.");
    if (!st.far && !st.doses) return {st: Object.assign(st, {far: 1}), do: "again", text: "pH " + v + " is outside the safe zone (" + far.join("–") + "). Wrong readings are common, so measure once more first: rinse the probe with clean water, stir the water in the tank, wait until the number stands still."};
    // low pH that tends to come back by itself is still reported, every time; it only never gets pH Up from a guest
    if (dir > 0 && pl.back) return stop("Twice too low. After filling up this often comes back by itself here (" + pl.back.back + " of " + pl.back.n + " times), so no pH Up.");
    const ml = dir < 0 ? pl.ph.down : pl.ph.up; if (!ml) return stop("Twice outside the safe zone: this one is for the owner.");
    if (st.doses >= pl.ph.max) return stop("That was the most for one day (" + pl.ph.max + ").");
    return {st, do: "dose", dir, ml, bottle: dir < 0 ? "pH Down" : "pH Up", n: st.doses + 1, text: "Still outside. One small dose, then wait."};
  }
  const dosed = (st, dir) => Object.assign({}, st, {dir, doses: (st.doses || 0) + 1});
  const SAFE = "pH Up and pH Down burn skin and eyes. Wear gloves and glasses. Never mix the two. In the eyes or on the skin: rinse at once with plenty of water, look at the label, and for eyes get medical help.";
  const doseSteps = (bottle, ml, wait) => ["Put on gloves and glasses.", "Take the bottle “" + bottle + "”. Measure exactly " + ml + " ml, not more.", "Stir it into a glass with about ten times as much plain water.", "Pour it slowly into the tank and stir gently.", "Wait " + wait + " minutes, then measure again."];

  /* what to do when something looks wrong; nothing here needs knowledge or a product */
  function cards(sheet){ const wet = sheet.plants.some(p => p.water), jars = sheet.plants.some(p => p.ranges.jar_rh), C = [];
    C.push(["droop", "It hangs down", (wet ? "Is the air pump bubbling? Is there enough water? If it is low, fill it up. " : "Lift the pot. Light: water it. Heavy: do not water. ") + "Then tell the owner and send a photo."]);
    C.push(["mould", "Grey fuzz or brown mush", "Do not touch or shake it. Take a photo and contact the owner today." + (jars ? " Leave that jar open." : "")]);
    if (wet) C.push(["smell", "Bad smell or slime", "Add nothing. Check that the air pump is bubbling. Contact the owner today."], ["pump", "Pump silent or no power", "Check the plug and the fuse. If it does not run again, contact the owner at once: the roots need the bubbles."]);
    else C.push(["power", "No power", "Check the plug and the fuse. If it stays off, contact the owner."]);
    C.push(["leak", "Water on the floor", "Your safety first: do not touch wet plugs or cables; switch off at the fuse. Then wipe up and contact the owner at once."]);
    C.push(["other", "Something else", "Not sure? Leave it as it is, take a photo and ask the owner."]); return C; }

  const LAMP = p => "Each visit, with the lamp on: measure with a ruler or tape from the lamp down to the tallest tip. " + p.ranges.gap.ok[0] + " cm or more: fine. Less: raise the lamp a few cm if that is easy and safe, otherwise contact the owner. Never lower it. Pale, yellow or bleached tops also mean: raise it a little and tell the owner." + (p.ranges.ppfd ? " Light strength is optional: only with a light meter or a phone light-meter app, held at the tallest tip facing the lamp. About " + p.ranges.ppfd.ok.join("–") + " is fine; clearly more: raise the lamp a little." : "");
  /* the plant when the owner left, and what to expect: so the guest knows what normal looks like */
  function NOW(p){ const n = p.now || {}, a = [];
    if (n.at){ const v = [n.ph != null ? "pH " + n.ph : "", n.ec != null ? "EC " + n.ec : "", n.water != null ? "water " + n.water + " °C" : "", n.gauge != null ? "level " + n.gauge + (n.full ? " of " + n.full : "") : "", n.gap != null ? "lamp " + n.gap + " cm above the tallest tip" : ""].filter(Boolean);
      if (v.length) a.push("Last check by the owner (" + new Date(n.at).toLocaleString("en-GB", {weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}) + "): " + v.join(", ") + "."); }
    if (p.trip) a.push("It drinks about " + p.trip.perDay + " L a day (up to " + p.trip.high + "). Full lasts about " + p.trip.lasts + " days, so fill up at least every " + Math.max(1, Math.floor(p.trip.lasts)) + " day" + (p.trip.lasts >= 2 ? "s" : "") + ".");
    if (n.light) a.push("The light is on " + n.light + ". Open it only then; in the dark, keep it closed.");
    return a.join(" "); }
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const day = d => new Date(d + "T12:00:00").toLocaleDateString("en-GB", {weekday: "short", day: "numeric", month: "short"});
  const days = (a, b) => { const out = []; for (const d = new Date(a + "T12:00:00"); out.length < 60; d.setDate(d.getDate() + 1)){ const s = d.toLocaleDateString("sv"); if (s > b) break; out.push(s); } return out; };
  function rangeText(k, R){ if (k === "gap") return R.ok[0] + " cm or more is fine"; if (k === "ppfd") return "about " + R.ok.join("–") + " is fine. Only if you have a light meter or a phone light-meter app; otherwise skip it"; return R.ok.join("–") + (R.far ? " is ideal; " + (R.far[0] == null ? "up to " + R.far[1] : R.far.join("–")) + " is still fine" : " is ideal"); }
  function html(s){
    const many = s.plants.length > 1, lab = id => many ? (s.plants.find(p => p.id === id) || {}).label + ": " : "";
    const o = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Care sheet</title><style>body{font:15px/1.4 Georgia,serif;margin:16px auto;max-width:720px;padding:0 12px;color:#111;background:#fff}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:18px 0 4px;border-bottom:1px solid #111}p{margin:4px 0}ul,ol{margin:4px 0;padding-left:22px}.d{border:1px solid #888;border-radius:6px;padding:6px 10px;margin:8px 0;break-inside:avoid}.b{break-inside:avoid}.l{display:inline-block;margin:6px 14px 0 0}.l i{display:inline-block;width:70px;border-bottom:1px solid #111}</style></head><body>'];
    o.push("<h1>Care sheet</h1><p>" + esc(day(s.from)) + " to " + esc(day(s.to)) + (s.contact ? " · <b>Owner: " + esc(s.contact) + "</b>" : "") + "</p>", s.note ? "<p>" + esc(s.note) + "</p>" : "", "<p>Water, measure, report. Please never add anything else, no plant food. When in doubt, do less and ask.</p>");
    for (const p of s.plants){ const t = NOW(p); if (t) o.push("<p>" + (many ? "<b>" + esc(p.label) + ".</b> " : "") + esc(t) + "</p>"); }
    o.push("<h2>Day by day</h2>");
    for (const d of days(s.from, s.to)){ const it = s.items.filter(x => x.date === d);
      o.push('<div class="d"><b>' + esc(day(d)) + "</b>" + (it.length ? it.map(x => "<p>☐ <b>" + esc(lab(x.plant) + x.title) + "</b> " + esc(x.text) + "</p>").join("") : "<p>Nothing to do.</p>"));
      for (const p of s.plants){ const k = Object.keys(p.ranges); if (k.length && it.some(x => x.plant === p.id)) o.push("<p>" + (many ? esc(p.label) + ": " : "") + k.map(x => '<span class="l">' + esc(NAME[x]) + " <i>&nbsp;</i></span>").join("") + "</p>"); }
      o.push("</div>"); }
    for (const p of s.plants){ const k = Object.keys(p.ranges); if (!k.length) continue;
      o.push('<div class="b"><h2>Are the numbers right?' + (many ? " " + esc(p.label) : "") + "</h2><ul>" + k.map(x => "<li><b>" + esc(NAME[x]) + "</b>: " + esc(rangeText(x, p.ranges[x])) + "</li>").join("") + "</ul>" + (p.ecDay ? "<p>The strength slowly falls, that is expected. Lowest that is still normal: " + esc(Object.entries(p.ecDay).map(([d, v]) => day(d) + " " + v).join(", ")) + ".</p>" : "") + "<p>Inside these numbers: all is well, nothing to do. Outside: measure again. Still outside: tell the owner.</p></div>");
      if (p.ranges.gap) o.push('<div class="b"><h2>Lamp' + (many ? " " + esc(p.label) : "") + "</h2><p>" + esc(LAMP(p)) + "</p></div>");
      if (p.ph){ const f = p.ranges.ph.far, can = p.ph.down || (p.ph.up && !p.back);
        o.push('<div class="b"><h2>pH' + (many ? " " + esc(p.label) : "") + "</h2><p><b>From " + f[0] + " to " + f[1] + ": this is fine, do nothing.</b> " + esc(drift(p)) + " Too much correcting does more harm than a number that is a little off.</p>");
        if (can) o.push("<p>Only below " + f[0] + " or above " + f[1] + ":</p><ol><li>Rinse the probe with clean water, stir the tank, measure again. Fine now? Stop.</li>" +
          "<li>Still outside: " + [p.ph.down ? "above " + f[1] + " take <b>" + p.ph.down + " ml pH Down</b>" : "above " + f[1] + " contact the owner", p.ph.up && !p.back ? "below " + f[0] + " take <b>" + p.ph.up + " ml pH Up</b>" : "below " + f[0] + " add nothing and contact the owner" + (p.back ? " (after filling up it often comes back by itself)" : "")].join("; ") + ". Stir it into a glass with about ten times as much plain water, pour it slowly into the tank, stir gently.</li>" +
          "<li>Wait " + p.ph.wait + " minutes. Measure. Back between " + f.join(" and ") + "? Stop, even if it is not in the middle.</li><li>Still outside: at most " + p.ph.max + (p.ph.max === 1 ? " dose" : " doses") + " a day in total. Never use Up and Down on the same day. Then stop and contact the owner.</li></ol><p><b>Careful:</b> " + esc(SAFE) + "</p>");
        else o.push("<p>Outside, twice in a row: add nothing and contact the owner.</p>");
        o.push("</div>"); } }
    o.push('<div class="b"><h2>Something is wrong</h2>' + cards(s).map(c => "<p><b>" + esc(c[1]) + ":</b> " + esc(c[2]) + "</p>").join("") + "</div></body></html>");
    return o.join("\n");
  }

  /* ---- guest entries: one small file each, the kind and time in its name ---- */
  const FILE = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(visit|tick|undo|read|note|help|down|up)-[a-z0-9]{6}\.json$/;
  const fileName = (kind, now) => new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z-" + kind + "-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("") + ".json";
  function parseName(n){ const m = FILE.exec(n); if (!m) return null; const at = m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":" + m[6] + ".000Z"; return Number.isFinite(Date.parse(at)) ? {at, kind: m[7]} : null; }
  const txt = (s, n) => typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "";
  /* ctx = {sheet, tasks (the owner's)}. Everything in `b` may be made up by whoever holds the link: only known plants, numbers in a sane range, short text. */
  function toLog(name, b, ctx){
    const f = parseName(name), pl = b && ctx.sheet.plants.find(p => p.id === b.plant); if (!f || !pl || f.kind === "visit") return null;
    const l = {id: "guest-" + name.replace(/\.json$/, ""), run: pl.id, at: f.at, date: new Date(f.at).toLocaleDateString("sv"), source: "guest", actions: [], note: "", photos: [], files: []};
    if (f.kind === "read"){ let n = 0; const extra = []; for (const k of Object.keys(pl.ranges)){ const v = (b.values || {})[k]; if (typeof v === "number" && v >= LIMIT[k][0] && v <= LIMIT[k][1]){ if (k === "gap") extra.push("Lamp to tallest tip: " + v + " cm."); else if (k === "ppfd") extra.push("PPFD at the tip (guest, rough): " + v + "."); else l[k] = v; n++; } } l.note = extra.join(" "); if (!n) return null; l.ack = "Measured by your guest"; return l; }
    if (f.kind === "down" || f.kind === "up"){ const ml = pl.ph && pl.ph[f.kind]; if (!ml) return null;
      l.actions = ["pH adjusted"]; l.phfix = {vol: ctx.vol ? ctx.vol(pl.id) : null, phBefore: typeof b.before === "number" && b.before >= 3 && b.before <= 10 ? b.before : null, [f.kind]: ml}; l.ack = "Your guest added " + ml + " ml pH " + (f.kind === "up" ? "Up" : "Down"); return l; }
    if (f.kind === "tick" || f.kind === "undo"){ const t = /^fill-\d{4}-\d\d-\d\d$/.test(b.id) ? {title: "Fill up the water", kind: "topoff", run: pl.id} : ctx.tasks.find(t => t.id === b.id && t.run === pl.id); if (!t) return null; const k = kind(t);
      if (f.kind === "undo"){ l.ack = "Your guest took back: " + t.title; return l; }
      l.actions = k === "topoff" ? ["Topped off"] : k === "water" ? ["Watered"] : k === "burp" ? ["Burped"] : []; l.ack = "Done by your guest: " + t.title;
      if (/^check\b/i.test(t.title)) l.note = "Looked at by the guest."; return l; }
    const card = f.kind === "help" ? cards(ctx.sheet).find(c => c[0] === b.card) : null, s = txt(b.text, 500); if (!s && !card) return null;
    l.note = (card ? "Guest needs help: " + card[1] + ". " : "Guest: ") + s; if (f.kind === "help") l.help = true; return l;
  }
  window.Guest = {NOW, LAMP, missing, advise, on, options, build, phMoves, phDose, verdict, phStep, dosed, doseSteps, SAFE, cards, html, days, day, fileName, parseName, toLog, rangeText, NAME, LIMIT, WAIT, MAX};
})();
