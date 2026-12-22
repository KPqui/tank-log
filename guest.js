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
      put("ph", t.ph || [5.8, 6.2], [5.4, 6.6]); put("ec", ec, ec && [Math.round((ec[0] - 0.15) * 100) / 100, c && +c.ecMax > ec[1] ? +c.ecMax : r1(ec[1] + 0.4)]); put("water", t.water || [18, 23], [null, 25]); }
    if (grow && (e.fields || []).includes("air")) put("air", t.air, [null, 30]);
    if (lit(p, e) && !(c && c.gap === 0)){ const g = Math.round(+(c && c.gap) || GAP); put("gap", [g, 200], [g, null]); if (t.ppfd) put("ppfd", [t.ppfd[0], t.ppfd[1] + 100], [null, t.ppfd[1] + 100]); }
    if (e.phase === "dry"){ put("air", t.air, null); put("rh", t.rh, [50, 65]); }
    if (e.phase === "cure") put("jar_rh", t.jar_rh, [55, 65]);
    return R;
  }
  const water = x => x === "mix" ? "the prepared water (plain water only if it runs out)" : x === "water" ? "plain water" : "the water the owner names";
  const pourText = c => (c.pour === "mix" ? "Shake the canister with the prepared water and use that first. Close it again; keep it out of the light. Only if it runs out: " + (c.clean ? "the canister labelled “" + c.clean + "”." : "plain water.") : c.pour === "water" ? "Only plain water, nothing else in it." : "Ask the owner which water to use.") + " " + (c.fill ? "Fill up to " + c.fill + ", never higher." : "Fill up to the usual mark, never higher.") + " Pour slowly.";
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
        return {id: p.id, label: c.label, fill: hydro ? c.fill || "" : "", clean: hydro && c.pour === "mix" ? c.clean || "" : "", now: e.now || null, trip: hydro && e.trip ? {perDay: e.trip.perDay, high: e.trip.high, lasts: e.trip.lasts} : null, water: hydro, ranges: R, moves: hydro ? e.moves || null : null, pour: hydro ? c.pour || null : null, ecDay, back: hydro && e.back && e.back.back / e.back.n >= 0.75 ? e.back : null,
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
      ec: low ? "it is lower than expected. Add nothing extra, and tell the owner today." : pl && pl.clean ? THIN(pl) + " Tell the owner too." : "it is stronger than expected. Add nothing, and tell the owner today.",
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
  /* ---- the guide: one visit explained once, in the owner's voice, then what is special here, then a table to fill in ----
     Facts about growing in water: knowledge/pages.json "dwc-root-health" (sources there). */
  /* too strong is the one thing a guest may put right: pure water instead of the mix, never above the mark */
  const THIN = p => "top up from the canister labelled “" + p.clean + "” instead of my mix, up to the mark. Already at the mark? Then at the next visit.";
  const every = p => p.trip ? Math.max(1, Math.floor(p.trip.lasts)) : null;
  /* a tank visit as steps [title, text]; the guest page shows the same */
  function visit(p, s, live){
    const mix = p.pour === "mix", mark = (p.fill ? "the " + p.fill + " mark" : "the usual mark") + ((p.now || {}).gauge != null ? " on the water gauge" : ""), st = [];
    st.push(["Listen for the bubbles", "The air pump should hum and the water should bubble. That is how the roots breathe, so this comes first."]);
    st.push(["Top up the water", (mix ? "Shake a canister of the water I mixed, then pour it in slowly" : "Pour in plain water, slowly,") + " up to " + mark + ", never above it." + (p.trip ? " After " + every(p) + (every(p) > 1 ? " days" : " day") + " that is usually about " + r1(p.trip.perDay * every(p)) + " L." : "") + " Already at the mark? Skip this." + (mix ? " If my mix runs out, use " + (p.clean ? "the canister labelled “" + p.clean + "”." : "the plain water I left you.") : "")]);
    st.push(["Look at the plant", "Leaves up and green, fresh growth at the tips: all good. Have a quick look between the leaves too."]);
    if (p.ranges.gap) st.push(["Check the lamp", "With the light on, measure from the lamp down to the tallest tip. It grows fast, so this changes. " + p.ranges.gap.ok[0] + " cm or more is fine. Less: raise the lamp a few cm if that is easy, otherwise tell me. Never lower it."]);
    st.push(["Measure", "Rinse the probe, hold it in the water until the number stands still, and " + (live ? "type it in below." : "note it in the table.")]);
    st.push(["Close up", "Lid and door shut" + (mix ? ", canister closed and out of the light" : "") + ". A photo from the side and one from above are the best report you can send me."]);
    return st;
  }
  /* everything that is not a tank visit (pots, jars, drying, the owner's own steps): each once, with its days */
  function others(s){
    const m = new Map(); for (const x of s.items){ const p = s.plants.find(p => p.id === x.plant); if (p && p.water && (/^fill-/.test(x.id) || x.title === "Measure and look" || x.title === "Fill up the water")) continue;
      const k = x.plant + "|" + x.title, o = m.get(k); if (o) o.dates.push(x.date); else m.set(k, {plant: x.plant, title: x.title, text: x.text, dates: [x.date]}); }
    const all = days(s.from, s.to).length; return [...m.values()].map(o => Object.assign(o, {when: o.dates.length >= all - 1 ? "every day" : o.dates.map(day).join(", ")})); }
  const PICTURE = p => '<svg viewBox="0 0 220 250" role="img" aria-label="The setup: lamp, plant, water mark, roots and bubbles"><g fill="none" stroke="#2b3a2e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M55 16h70v10H55z" fill="#f4d98b"/><path d="M62 32l-6 10M90 32v10M118 32l6 10" stroke="#d9a62e"/>' +
    '<path d="M90 158V84"/><path d="M90 88c-6-12-4-20 0-28 4 8 6 16 0 28zM90 104c-14-2-22-9-27-20 13 0 23 6 27 20zM90 104c14-2 22-9 27-20-13 0-23 6-27 20zM90 130c-17-1-28-8-34-21 16-1 29 6 34 21zM90 130c17-1 28-8 34-21-16-1-29 6-34 21z" fill="#a9c98d"/>' +
    '<path d="M42 158h96l-7 82H49z" fill="#fff"/><path d="M45 184h90l-5 56H49z" fill="#cfe3ee" stroke="none"/><path d="M42 158h96l-7 82H49zM36 158h108"/><path d="M44 184h92" stroke-dasharray="5 4" stroke="#2f6f96"/>' +
    '<path d="M84 160c-4 18 2 28-6 46M90 160c0 20 4 32 0 54M96 160c4 18-2 26 7 44" stroke="#c9b78a"/><g stroke="#2f6f96" fill="#fff"><circle cx="66" cy="226" r="4"/><circle cx="74" cy="213" r="3"/><circle cx="114" cy="224" r="4"/><circle cx="108" cy="208" r="3"/><circle cx="119" cy="204" r="2.5"/></g>' +
    (p.ranges.gap ? '<path d="M146 28v30M142 32l4-5 4 5M142 54l4 5 4-5"/>' : "") + '</g><g font-family="Georgia,serif" font-size="11" fill="#2b3a2e">' + (p.ranges.gap ? '<text x="154" y="41">' + p.ranges.gap.ok[0] + ' cm</text><text x="154" y="54">or more</text>' : "") + '<text x="148" y="187">' + esc(p.fill ? "fill to " + p.fill : "fill mark") + '</text><text x="142" y="208">roots</text><text x="140" y="230">bubbles</text></g></svg>';
  function html(s){
    const tanks = s.plants.filter(p => p.water), many = s.plants.length > 1, name = id => (s.plants.find(p => p.id === id) || {}).label || "", h2 = t => "<h2>" + esc(t) + "</h2>", tag = p => many ? " · " + p.label : "";
    const o = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>While I am away</title><style>' +
      '@page{size:A4;margin:10mm 12mm}*{box-sizing:border-box}body{font:15px/1.4 Georgia,"Times New Roman",serif;margin:0 auto;max-width:740px;padding:20px 16px;color:#22281f;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'h1{font-size:32px;line-height:1.1;margin:0 0 4px;color:#2f5233}h2{font-size:19px;margin:15px 0 5px;color:#2f5233}p{margin:6px 0}.sub{color:#5a6353}.box{border-radius:12px;padding:12px 16px;margin:12px 0;break-inside:avoid}.when{background:#eef4e6}.note{background:#fdf3d9}.ph{background:#e9f1f6}' +
      '.steps{list-style:none;margin:0;padding:0;counter-reset:n}.steps li{counter-increment:n;position:relative;padding:0 0 7px 40px;break-inside:avoid}.steps li:before{content:counter(n);position:absolute;left:0;top:1px;width:27px;height:27px;border-radius:50%;background:#2f5233;color:#fff;text-align:center;line-height:27px;font-size:15px}' +
      '.two{display:grid;grid-template-columns:1fr 190px;gap:20px;align-items:start}.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}.cols .box{margin:0}.good{background:#eef4e6}.bad{background:#fbe9e3}ul{margin:4px 0;padding-left:20px}li{margin:3px 0}table{border-collapse:collapse;width:100%;font-size:14px}th,td{border:1px solid #b9c2b0;padding:6px 8px;text-align:left;vertical-align:top}th{background:#eef4e6;font-weight:700}.log td{height:28px}.b{break-inside:avoid}h2{break-after:avoid}' +
      '@media(max-width:560px){.two,.cols{grid-template-columns:1fr}.two svg{max-width:220px}.wide{overflow-x:auto}}</style></head><body>'];
    o.push("<h1>While I am away</h1><p class=\"sub\">" + esc(day(s.from)) + " to " + esc(day(s.to)) + (s.contact ? " · reach me: <b>" + esc(s.contact) + "</b>" : "") + "</p>",
      "<p>Thank you for looking after " + (many ? "my plants" : "my plant") + "! You need no experience: a visit takes a few minutes, and most of the time everything is simply fine. <b>If you are unsure, do less and ask me.</b></p>");
    if (s.note) o.push('<div class="box note"><b>From me for this time:</b> ' + esc(s.note) + "</div>");
    for (const p of tanks){ const n = p.now || {}, fd = s.items.filter(x => x.plant === p.id && /^fill-|^Fill up the water$/.test(/^fill-/.test(x.id) ? x.id : x.title)).map(x => x.date), N = every(p);
      o.push('<div class="box when"><b>When to come' + esc(tag(p)) + ":</b> " + (N ? "at least every " + (N > 1 ? N + " days" : "day") + ", because it drinks about " + p.trip.perDay + " L a day." : "every day or two.") + (fd.length ? " Good days: <b>" + [...new Set(fd)].map(d => esc(day(d))).join(", ") + "</b>." : "") + (n.light ? " Come while the light is on (" + esc(n.light) + "); in the dark, please keep it closed." : "") + "</div>");
      o.push(h2("Every visit" + tag(p)), '<div class="two"><ol class="steps">' + visit(p, s).map(x => "<li><b>" + esc(x[0]) + ".</b> " + esc(x[1]) + "</li>").join("") + "</ol>" + PICTURE(p) + "</div>");
      o.push('<div class="b">' + h2("How this plant lives") + "<p>Its roots hang in a tank of water that already contains its food (“hydro”). So there is nothing to water, only the tank to keep topped up. It drinks and grows fast. Four things matter:</p><ul>" +
        "<li><b>Bubbles.</b> Without air in the water the roots suffocate. A silent pump is the one real emergency.</li><li><b>Water level.</b> The roots drink straight from the tank, so it must never run low.</li><li><b>Cool and dark.</b> Warm water carries less air, and light in the tank grows algae. So keep the lid on.</li><li><b>Nothing extra.</b> No plant food, no home remedies: a small amount changes this little tank a lot.</li></ul></div>"); }
    const oth = others(s); if (oth.length) o.push('<div class="b">' + h2(tanks.length ? "Also" : "What to do") + "<ul>" + oth.map(x => "<li><b>" + esc((many ? name(x.plant) + ": " : "") + x.title) + "</b> (" + esc(x.when) + "). " + esc(x.text) + "</li>").join("") + "</ul></div>");
    if (tanks.length) o.push('<div class="cols b" style="margin-top:18px"><div class="box good"><b>All is well</b><ul><li>steady bubbles</li><li>leaves up, green, new tips</li><li>water clear, or slightly tinted, no smell</li><li>roots, if you see them: white to cream and firm</li></ul></div><div class="box bad"><b>Please send me a photo</b><ul><li>pale, spotted or crispy leaves that are spreading</li><li>roots brown and slimy, or a swampy smell: add nothing</li><li>grey fuzz or brown mush anywhere: do not touch or shake it</li></ul></div></div>');
    for (const p of s.plants){ const R = p.ranges, k = Object.keys(R).filter(x => x !== "gap" && x !== "ppfd"); if (!k.length) continue; const last = p.now || {};
      const low = p.ecDay ? Object.values(p.ecDay).pop() : null, ok = x => x === "ec" && low != null ? "slowly falling, down to about " + low + " by the end; up to " + R.ec.far[1] : R[x].far ? (R[x].far[0] == null ? R[x].ok[0] : R[x].far[0]) + "–" + R[x].far[1] : R[x].ok.join("–");
      o.push('<div class="b">' + h2("What the numbers mean" + tag(p)) + "<table><tr><th></th><th>This is fine</th>" + (last.at ? "<th>When I left</th>" : "") + "</tr>" + k.map(x => "<tr><td><b>" + esc(NAME[x]) + "</b></td><td>" + esc(ok(x)) + "</td>" + (last.at ? "<td>" + esc(last[x] != null ? last[x] : "–") + "</td>" : "") + "</tr>").join("") +
        "</table><p>Inside these numbers there is nothing to do, even if they change from visit to visit. Outside: rinse the probe and measure once more, wrong readings are common. Still outside: tell me.</p>" + (p.clean && R.ec ? "<p><b>Strength (EC) above " + R.ec.far[1] + " twice?</b> This one you can fix: " + esc(THIN(p)) + " It is pure water; its own pH does not matter. (Measure the tank, not my canisters: the mix is stronger on purpose.)</p>" : "") + "</div>");
      if (p.ph){ const f = R.ph.far, up = p.ph.up && !p.back, can = p.ph.down || up;
        o.push('<div class="box ph"><b>About pH' + esc(tag(p)) + "</b> <span>(how sour the water is): it wanders by itself" + (p.moves ? ", here about " + p.moves + " in a day" : "") + (p.back ? ", and a low number after topping up usually comes back within a day" : "") + ". Correcting it too eagerly does more harm than a number that is a little off." + (can ? "" : " <b>So please never correct it, just tell me.</b>") + "</span>");
        if (can) o.push("<p>Only if it is below " + f[0] + " or above " + f[1] + " <b>twice in a row</b>:</p><ol><li>" + [p.ph.down ? "above " + f[1] + ": <b>" + p.ph.down + " ml pH Down</b>" : "above " + f[1] + ": add nothing, tell me", up ? "below " + f[0] + ": <b>" + p.ph.up + " ml pH Up</b>" : "below " + f[0] + ": add nothing and tell me"].join("; ") + ". Stir it into a glass with about ten times as much plain water, pour it in slowly, stir gently.</li><li>Wait " + p.ph.wait + " minutes and measure. Back between " + f.join(" and ") + "? Stop, even if it is not in the middle.</li><li>At most " + p.ph.max + (p.ph.max === 1 ? " dose" : " doses") + " a day, and never both bottles on one day. Then stop and tell me.</li></ol><p><b>Careful:</b> " + esc(SAFE) + "</p>");
        o.push("</div>"); } }
    o.push('<div class="b">' + h2("If something is wrong") + "<ul>" + cards(s).filter(c => c[0] !== "other" && !(tanks.length && /^(smell|mould)$/.test(c[0]))).map(c => "<li><b>" + esc(c[1]) + ".</b> " + esc(c[2].replace(/the owner/g, "me")) + "</li>").join("") + "</ul></div>");
    const cols = [...new Set(s.plants.flatMap(p => Object.keys(p.ranges)).filter(k => k !== "ppfd"))], short = {water: "Water °C", ec: "EC", gap: "Lamp gap cm", air: "Air °C", rh: "Humidity %", jar_rh: "Jar %"}, n = Math.max(4, Math.min(10, Math.ceil(days(s.from, s.to).length / Math.min(...s.plants.map(p => every(p) || 1))) + 2));
    if (cols.length) o.push('<div class="b">' + h2("Your visits") + '<div class="wide"><table class="log"><tr><th>Date</th>' + (many ? "<th>Which</th>" : "") + (tanks.length ? "<th>Litres added</th>" : "") + cols.map(k => "<th>" + esc(short[k] || NAME[k]) + "</th>").join("") + "<th>Anything you noticed</th></tr>" + ("<tr>" + "<td></td>".repeat(cols.length + 2 + (many ? 1 : 0) + (tanks.length ? 1 : 0)) + "</tr>").repeat(n) + "</table></div></div>");
    o.push("</body></html>"); return o.join("\n");
  }

  /* the second pass before anything goes to a guest: read the finished sheet against the setup and the last readings.
     → a list of plain sentences for the owner; empty = nothing found. It catches contradictions, not taste. */
  function proof(s){
    const W = [], text = html(s).replace(/<style>[\s\S]*?<\/style>/, "").replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<(td|th|li|p|h1|h2|div|tr)\b/g, "\n<$1").replace(/<[^>]+>/g, ""), all = days(s.from, s.to);
    if (!s.contact) W.push("There is no way to reach you on it.");
    if (/\b(undefined|null|NaN)\b/.test(text)) W.push("A value is missing somewhere in the text.");
    const seen = new Set(); for (const x of text.split(/[\n.]/).map(x => x.trim()).filter(x => x.length > 40)){ if (seen.has(x)){ W.push("This is on it twice: “" + x.slice(0, 70) + "…”"); break; } seen.add(x); }
    for (const p of s.plants){ const own = s.items.filter(x => x.plant === p.id), say = own.map(x => x.title + ". " + x.text).concat(s.plants.length === 1 ? s.note : []).join(" "), n = p.now || {}, R = p.ranges;
      if (p.water && /\b(lift the pot|heavy pot|light pot|(water|moist|wet|dry|damp) (the )?soil|soil (is|feels|gets|stays) )/i.test(say)) W.push(p.label + " grows in water, but a step talks about soil or lifting the pot.");
      if (!p.water && /\b(air pump|bubbles|top up the tank)\b/i.test(say)) W.push(p.label + " has no water tank, but a step talks about one.");
      if (R.gap && n.gap != null && n.gap < R.gap.ok[0]) W.push("The lamp was " + n.gap + " cm from the tallest tip at your last log, but the sheet says " + R.gap.ok[0] + " cm or more. Raise it and log the new height.");
      for (const k of ["ph", "ec", "water"]) if (R[k] && n[k] != null && R[k].far && ((R[k].far[0] != null && n[k] < R[k].far[0]) || (R[k].far[1] != null && n[k] > R[k].far[1]))) W.push(NAME[k] + " was " + n[k] + " at your last log, outside what the sheet calls fine.");
      if (n.at && Date.parse(s.from + "T12:00:00") - Date.parse(n.at) > 2 * 864e5) W.push("Your last readings for " + p.label + " are more than 2 days older than your first day away.");
      if (p.water && p.trip){ const f = own.filter(x => /^fill-/.test(x.id) || x.title === "Fill up the water").map(x => all.indexOf(x.date)).concat(0, all.length - 1).sort((a, b) => a - b), most = Math.max(...f.slice(1).map((x, i) => x - f[i])); if (most > Math.max(1, Math.floor(p.trip.lasts))) W.push(p.label + " would wait " + most + " days for water, but a full tank lasts about " + p.trip.lasts + "."); } }
    return W;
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
  window.Guest = {proof, visit, others, NOW, LAMP, missing, advise, on, options, build, phMoves, phDose, verdict, phStep, dosed, doseSteps, SAFE, cards, html, days, day, fileName, parseName, toLog, rangeText, NAME, LIMIT, WAIT, MAX};
})();
