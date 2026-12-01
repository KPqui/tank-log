/* Flowerphile · rules.js — the app's own small brain (tier 0)
   Two jobs, both pure functions (no network, no DOM), so they run instantly on the phone and can be tested:
   1. plan(p, ctx)        keeps a rolling plan of the next days for every plant from germination until the cure
                          is finished, from phase templates. Never duplicates (each generated task has a `gen` key).
   2. afterLog(p, log, ctx) reacts the moment a log is saved (and again on the next sync for the newest log):
                          values outside the target range add a task or pull an existing step forward right away,
                          urgent ones a "Check in with Claude" for the next morning. Returns {tasks, moves, why};
                          a move is {id, due, why} for a task that already exists.
   3. focus(day)          the part of the process the review questions this week (water, feed, light, climate,
                          training), the same for the app and the nightly review.
   The nightly review (Claude) still adds judgment on top: photos, free text, feed steps, timing. */
(function(){
  const D = s => new Date(s + "T12:00:00");
  const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const add = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return ymd(d); };
  const diff = (a, b) => Math.round((D(b) - D(a)) / 864e5);
  const HORIZON = 7;                                        // days of plan kept ready ahead

  const has = (ctx, p, gen) => ctx.tasks.some(t => t.run === p.id && t.gen === gen);
  const openSoon = (ctx, p, re, days) => ctx.tasks.some(t => t.run === p.id && t.status === "open" && re.test(t.title) && (!t.due || diff(ctx.today, t.due) <= days));
  const task = (p, gen, due, title, detail, trigger, extra) => Object.assign({id:"g-" + gen.replace(/[^a-z0-9]+/gi, "-") + "-" + p.id, run:p.id, gen, due, title, detail, trigger, status:"open", src:"app"}, extra || {});

  /* jar state for the burp schedule: live jar sensors (ctx.jar = bridge summary) or, without them, logged jar RH of the last 2 days.
     steady = every jar 58–63 % (and the 24 h high ≤ 63); dry = a jar under 58 % and none above 60 %. */
  function jarState(p, ctx){
    const j = ctx.jar; let v = [];
    if (j && j.rh != null) v = [j.rh].concat((j.sensors || []).map(x => x.rh), j.hmax != null ? [j.hmax] : [], j.hmin != null ? [j.hmin] : []).filter(x => x != null);
    else v = (ctx.logs || []).filter(l => l.run === p.id && l.jar_rh != null && l.date >= add(ctx.today, -2)).map(l => +l.jar_rh);
    if (v.length < (j ? 1 : 2)) return null;
    const lo = Math.min(...v), hi = Math.max(...v);
    return {lo, hi, steady: lo >= 58 && hi <= 63, dry: lo < 58 && hi < 60, src: j ? "sensors" : "logs"};
  }
  /* cure days 1–14: daily for the first 5 days; after that every 3 days while the jars hold steady, none while they run dry */
  function burpDay(cd, js){
    if (cd < 0 || cd >= 14) return cd >= 14 && cd < 56 && (cd - 14) % 7 === 0;
    if (cd < 5 || !js) return true;
    if (js.dry) return false;
    return js.steady ? (cd - 5) % 3 === 0 : true;
  }

  /* --- 1. phase templates --- */
  function plan(p, ctx){
    const T = ctx.today, ph = ctx.phase, start = ctx.phaseStart, out = [];
    if (!ph) return out;
    const want = (gen, due, title, detail, trigger) => { if (due >= T && diff(T, due) <= HORIZON && !has(ctx, p, gen)) out.push(task(p, gen, due, title, detail, trigger)); };
    if (ph === "germ"){
      for (let k = 0; k <= HORIZON; k++) want("germ-check-" + add(T, k), add(T, k), "Check the seed", "Moist, not wet. Look for the tail; plant it once it's 0.5–1 cm.", "Daily until it sprouts");
    }
    if (ph === "grow" || ph === "bloom"){
      // a check every 3 days unless one is already planned (the nightly review adds its own)
      for (let k = 0; k <= HORIZON; k += 3){ const d = add(T, k);
        if (!ctx.tasks.some(t => t.run === p.id && t.status === "open" && /^check\b/i.test(t.title) && t.due && Math.abs(diff(d, t.due)) <= 1))
          want("check-" + d, d, (ctx.check || {}).title || "Check: values, photo, sensor file", (ctx.check || {}).detail || "Log pH, EC and water temperature, take a photo, add the sensor file.", "Every 3 days" + (ph === "bloom" ? " (daily on bloom days 15–49)" : "")); }
    }
    // v54 light ramp: small, early steps towards the stage's light goal instead of one jump (indoor only)
    if ((ph === "grow" || ph === "bloom") && (p.where || "indoor") === "indoor" && !ctx.noLight){
      const L = (ctx.logs || []).filter(l => l.run === p.id && l.ppfd != null).sort((a, b) => a.at < b.at ? 1 : -1);
      const openL = ctx.tasks.filter(t => t.run === p.id && t.status === "open" && kindOf(t) === "light");
      if (L.length && !openL.length){
        const cur = +L[0].ppfd, lastAt = L[0].date, g = d => lightGoal(p, ctx, d);
        let d = add(lastAt, 3); if (d <= T) d = add(T, 1);
        if (diff(T, d) <= HORIZON){ const goal = g(d), aim = Math.min(goal, cur + 50);
          if (goal - cur >= 30 && !ctx.hot){
            const end = lightGoalDay(p, ctx);
            want("light-" + d, d, "Light up to ~" + Math.round(aim / 10) * 10 + " PPFD",
              "A small step (+" + Math.round(aim - cur) + "): dim up or lower the lamp a little, then log the PPFD. Next day look at the top leaves: praying up is fine; tacoing, pale tips or bleaching = go back one step. Heading for ~" + goal + (end ? " by " + end.slice(5) : "") + ".",
              "Air within target; every ~3 days", {kind: "light", aim: Math.round(aim)}); } }
      }
    }
    if (ph === "dry" && start){
      for (let k = 0; k <= HORIZON; k++){ const d = add(T, k), day = diff(start, d);
        want("dry-check-" + d, d, "Check the drying", "Note the drying space's RH and temperature, weigh the same sample, bend a small stem.", "Daily while drying (day " + day + ")"); }
      const snap = add(start, 7); if (snap >= T) want("dry-snap", snap, "Snap test", "Small stems should snap, not bend. If they snap and the sample has lost ~72–75 %, it's time for jars.", "About 7 days in");
    }
    if ((ph === "cure" || ph === "done") && start){
      const cureDay = d => diff(start, d), js = ph === "cure" ? jarState(p, ctx) : null, r = js ? Math.round(js.lo) + "–" + Math.round(js.hi) + " %" : "";
      for (let k = 0; k <= HORIZON; k++){ const d = add(T, k), cd = cureDay(d);
        if (ph === "cure" && cd >= 0 && cd < 14 && burpDay(cd, js)) want("cure-burp-" + d, d, "Burp jars",
          cd >= 5 && js && js.steady ? "Jars are steady at " + r + ": a short open (2–3 minutes) for fresh air and a smell check is enough." : "Open every jar about 10 minutes (longer if a jar reads over 63 %). Note the jar RH.",
          cd >= 5 && js && js.steady ? "Every 3 days while the jars hold 58–63 % (cure day " + (cd + 1) + ")" : "Daily, cure days 1–14 (day " + (cd + 1) + ")");
        if (ph === "cure" && cd >= 14 && cd < 56 && (cd - 14) % 7 === 0) want("cure-burp-" + d, d, "Burp jars", "Open each jar for a few minutes, smell, note the jar RH.", "Every 7 days from cure day 15");
        if (cd >= 56 && (cd - 56) % 30 === 0) want("store-check-" + d, d, "Storage check", "Look, smell, check the jar RH (58–62 %). Swap a spent humidity pack.", "Monthly in storage");
      }
      if (ph === "cure"){ const rd = add(start, 28); if (rd <= add(T, HORIZON)) want("cure-ready", rd < T ? T : rd, "Ready check", "After 28 days: smell, taste a small bud, check that jar RH stays at 58–62 %. If it's good, weigh it and close the run in Plan.", "Cure day 28"); }
    }
    return guard(p, {tasks: out}, ctx).tasks;
  }

  /* light goals (PPFD at the canopy) by stage. Photo: veg 250 → 350 → 450, then up to 600 by the flip; bloom 650 → 750 → 800,
     no more raises in the last 14 days. Auto: 250 → 400 → 550 in veg, 650–700 in bloom. targets.ppfd hi (if higher) wins. */
  function lightGoal(p, ctx, d){
    const auto = p.kind === "auto", sp = p.sprout || p.start, flip = p.flip || p.flipEst, ph = ctx.phase;
    let g;
    if (ph === "grow" || (flip && d < flip)){
      const age = sp ? diff(sp, d) : 30; g = age < 14 ? 250 : age < 28 ? 350 : auto ? 550 : 450;
      if (!auto && flip){ const left = diff(d, flip); if (left <= 14) g = Math.max(g, Math.round(600 - left * 10)); }
    } else {
      const bd = flip ? diff(flip, d) : 0; g = auto ? (bd < 14 ? 650 : 700) : bd < 7 ? 650 : bd < 14 ? 750 : 800;
      if (p.endEst && diff(d, p.endEst) <= 14) g = 0;
    }
    const t = (p.targets || {}).ppfd; if (t && t[1] > g && g) g = t[1];
    return g;
  }
  function lightGoalDay(p, ctx){ return ctx.phase === "grow" && p.kind !== "auto" ? (p.flip || p.flipEst || null) : null; }

  function doseText(p, from, to, ctx){
    if (ctx && ctx.dose){ const t = ctx.dose(from, to); if (t) return t; }
    const r = p.doseRef, vol = (p.setup && p.setup.volume) || (r && r.l);
    if (!r || !vol) return "Add a small amount of your nutrients (CalMag first if you use it, then the other parts one by one, stirring in between), aiming for about +" + Math.max(0.1, Math.round((to - from) * 10) / 10) + " EC.";
    const per = r.ec * r.l / vol, ml = Math.max(0.5, Math.round((to - from) / per * 2) / 2);
    return "Add about " + ml + " ml each of " + (r.parts || "your nutrient parts") + " (≈ +" + Math.round(per * 100) / 100 + " EC per ml each in " + vol + " L), stirring in between.";
  }

  /* --- trends: rate of change per day from the last logs (least squares), so frequent small logs sharpen the picture --- */
  function series(ctx, p, key, log, hours){
    const until = Date.parse(log.at || (ctx.today + "T12:00:00")), since = until - (hours || 72) * 36e5;
    const pts = ctx.logs.filter(l => l.run === p.id && l.id !== log.id && l[key] != null && Date.parse(l.at) >= since && Date.parse(l.at) <= until).map(l => ({t: Date.parse(l.at), v: +l[key]}));
    if (log[key] != null) pts.push({t: until, v: +log[key]});
    return pts.sort((a, b) => a.t - b.t);
  }
  function slope(pts){                                   // units per day; null without 3 points over ≥ 12 h
    if (pts.length < 3 || pts[pts.length - 1].t - pts[0].t < 12 * 36e5) return null;
    const n = pts.length, mx = pts.reduce((a, p) => a + p.t, 0) / n, my = pts.reduce((a, p) => a + p.v, 0) / n;
    let num = 0, den = 0; for (const p of pts){ num += (p.t - mx) * (p.v - my); den += (p.t - mx) ** 2; }
    return den ? num / den * 864e5 : null;
  }
  const wd = (s, T) => { const n = diff(T, s); return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : (n > 1 && n < 7) || (n < -1 && n > -7) ? D(s).toLocaleDateString("en-GB", {weekday: "short"}) : D(s).toLocaleDateString("en-GB", {day: "numeric", month: "short"}); };

  /* EC in hydro: a falling EC means the plant is eating faster than planned. Below the target range the next feed
     step moves to today (or one is added); a fast drop inside the range pulls it to tomorrow. Above the range by
     0.2+ the answer is plain water, never more nutrients. Gate: water not warm (feeding warm water stresses roots). */
  const FEED = /feed|nutrient|\bEC\b.*(to|→)/i;
  function ecReact(p, log, ctx, rng, out, moves, why){
    const T = ctx.today, tomorrow = add(T, 1), ec = log.ec, lo = rng[0], hi = rng[1];
    // a dose in ml only when the plant has its own reference (p.doseRef {ml, ec, l, parts}: "ml of each part raise EC by ec in l litres");
    // without one the step stays generic, because nutrient lines differ a lot
    const dose = (from, to) => doseText(p, from, to, ctx);
    const prev = ctx.logs.filter(l => l.run === p.id && l.id !== log.id && l.ec != null && (l.at || "") < (log.at || "~")).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
    const feed = ctx.tasks.filter(t => t.run === p.id && t.status === "open" && FEED.test(t.title) && !/plain water/i.test(t.title)).sort((a, b) => (a.due || "9").localeCompare(b.due || "9"))[0];
    const warm = log.water != null && log.water > 23.5;
    const pull = (when, reason) => {
      if (feed){ if (!feed.due || feed.due > when){ moves.push({id: feed.id, due: when, why: reason + " \"" + feed.title + "\" moved to " + (when === T ? "today" : "tomorrow") + "."}); why.push(reason); } }
      else if (!openSoon(ctx, p, FEED, 2)){
        const aim = Math.round(hi * 10) / 10;
        out.push(task(p, "feed-" + T, when, "Feed to EC " + aim.toFixed(1), "EC " + ec + " is below " + lo + "–" + hi + ". " + dose(ec, aim) + " Wait 15 minutes, measure. Skip if leaf tips are burnt" + (warm ? "; cool the water first" : "") + ".", "EC below target", {kind: "feed"}));
        why.push(reason);
      }
    };
    const sl = slope(series(ctx, p, "ec", log, 72));
    // v63: hysteresis (two readings below, or a falling trend) and no feed nags within 24 h of a feed (12 h when below and falling)
    const fedAt = lastFeedAt(p, ctx, log.at || (T + "T23:59")), fedH = fedAt ? (Date.parse(log.at || (T + "T12:00:00")) - Date.parse(fedAt)) / 36e5 : 999;
    const prevLow = prev && prev.ec < lo, falling = sl != null && sl < -0.02, clearlyLow = ec < lo - 0.15;
    // v64: a grower who feeds on a rhythm (≥ 3 feeds, every ≤ 2 days) gets no feed task while the next routine feed isn't overdue:
    // the dip between feeds is the plant eating, and the ack says when the routine feed is due instead
    const rh = feedRhythm(p, ctx, log.at || (T + "T23:59"));
    if (ec < lo && rh && fedH < rh * 1.5 && !clearlyLow){ why.push("EC " + ec + ": the plant ate; your next top-up + feed is due " + (fedH >= rh ? "now" : "in ~" + Math.max(1, Math.round(rh - fedH)) + " h") + " (you feed every ~" + Math.round(rh) + " h)"); return; }
    if (ec < lo && (prevLow || falling) && fedH >= (falling && clearlyLow ? 12 : 24)) pull(T, "EC fell to " + ec + ", below " + lo + "–" + hi + ": the plant is eating.");
    else if (ec < lo + 0.05 && sl != null && sl <= -0.08 && (ec - lo) / -sl <= 2 && fedH >= 24) pull(tomorrow, "EC falling ~" + Math.abs(sl).toFixed(2) + "/day; it reaches " + lo + " within 2 days.");
    else if (ec < lo && fedH < 24) why.push("EC " + ec + " a little low, " + Math.round(fedH) + " h after a feed: waiting");
    // v63: no "top up nutrients" while EC is in range (top-ups that just replace uptake never raise targets)
    const prevHigh = prev && prev.ec > hi, rising = sl != null && sl > 0.02;
    if (ec > hi + 0.2 && (prevHigh || rising) && !openSoon(ctx, p, /plain water/i, 1)){
      out.push(task(p, "ec-high-" + T, T, "Top off with plain water", "EC " + ec + " is above " + lo + "–" + hi + ". Top off with plain (distilled) water only, no nutrients, measure again tomorrow.", "After your log", {kind: "topoff"})); why.push("EC " + ec + " high"); }
  }

  /* --- v63 "plan beats rules": the plan wins over the rules, and the rules know what state the plant is in ---
     kindOf(t)      what a step is (feed, light, ph, cool, topoff, remeasure, topdress, stress, check, checkin, burp, water)
     pinned(t)      set by a review, chat, AI or the grower (or moved by one): the app never moves, re-dates or twins it
     restOf(p, T)   the active rest {from, until, reason, pause:[feed, light, stress], src} or null
     guard(p, r, ctx) filters any rules result {tasks, moves, close}: drops paused steps during a rest, twins of an open
                    step of the same kind within ±7 days, and moves of pinned steps. Urgent steps always pass. */
  const STRESS = /\btop(ped|ping)?\b(?!\s*(off|up))|defol|clear lower|water change|12\s*\/\s*12|manifold|transplant|\blst\b|bend|supercrop|\bfim\b/i;
  const KIND_RE = [["checkin", /check in with/i], ["check", /^check\b/i], ["remeasure", /re-?measure ph/i],
    ["feed", /feed step|^feed\b|top up nutrients|nutrients to|feed with the water|\bEC\b.*(to|→)/i], ["topoff", /plain water|^top off|top-?off/i],
    ["light", /light up|\bppfd\b|dim up|lower the lamp/i], ["ph", /adjust ph/i], ["cool", /cool the water/i], ["topdress", /top-?dress/i]];
  function kindOf(t){
    if (!t) return null; if (t.kind === "hold") return "feed"; if (t.kind) return t.kind; const s = t.title || "";
    for (const [k, re] of KIND_RE) if (re.test(s)) return k;
    if (t.size === "big" || STRESS.test(s)) return "stress";
    if (/^burp/i.test(s)) return "burp"; if (/^water\b|watering/i.test(s)) return "water";
    return null;
  }
  const PINNERS = ["review", "chat", "ai", "you"];
  const pinned = t => !!(t && (t.pin || PINNERS.includes(t.src) || (t.moved && !t.was)));
  const pinAt = t => (t.pin && t.pin.at) || t.moved || null;
  const restOf = (p, T) => { const r = p && p.rest; return r && r.until && r.until >= T && (!r.from || r.from <= T) ? r : null; };
  function paused(r, k){
    if (!r || !k) return false; const pz = r.pause || ["feed", "light", "stress"];
    return (k === "feed" || k === "topdress") ? pz.includes("feed") : k === "light" ? pz.includes("light") : k === "stress" ? pz.includes("stress") : false;
  }
  const TWIN = {feed: 7, light: 7, ph: 7, cool: 7, topoff: 7, topdress: 7, remeasure: 0};
  function guard(p, r, ctx){
    if (!r) return r; const T = ctx.today, rest = restOf(p, T), held = [];
    const open = (ctx.tasks || []).filter(t => t.run === p.id && t.status === "open");
    const tasks = [];
    for (const t of r.tasks || []){ const k = kindOf(t); if (k && !t.kind && TWIN[k] != null) t.kind = k;
      if (t.urgent){ tasks.push(t); continue; }
      if (paused(rest, k)){ held.push("\"" + t.title + "\" held: resting until " + rest.until.slice(5) + (rest.reason ? " (" + rest.reason + ")" : "")); continue; }
      if (TWIN[k] != null && open.concat(tasks).some(o => o.id !== t.id && kindOf(o) === k && (!o.due || !t.due || Math.abs(diff(o.due, t.due)) <= TWIN[k]))){ held.push("\"" + t.title + "\" skipped: one is already planned"); continue; }
      tasks.push(t); }
    const moves = [];
    for (const m of r.moves || []){ const t = open.find(x => x.id === m.id); if (!t) continue;
      if (pinned(t) && !m.rest){ held.push("\"" + t.title + "\" keeps its date (" + (t.due || "").slice(5) + ", set by " + ((t.pin && t.pin.by) || t.src || "the plan") + ")"); continue; }
      if (!m.rest && rest && paused(rest, kindOf(t)) && m.due <= rest.until) m.due = add(rest.until, 1);
      if (m.due !== t.due) moves.push(m); }
    return Object.assign({}, r, {tasks, moves, held: (r.held || []).concat(held)});
  }
  /* the rest a step gives (Steps.rest) only ever lengthens an existing one */
  function mergeRest(p, nr, T){ const cur = restOf(p, T); return !nr ? null : cur && cur.until >= nr.until ? null : nr; }
  /* pH in this plant's water: unbuffered (distilled/RO) swings and drifts back by itself. The band = how far outside the target
     a reading may go and still be treated as "comes back by itself": 0.3 unbuffered / 0.15 buffered by default, widened (max 0.6)
     by excursions that came back within 12 h without a correction. */
  function phLearn(p, ctx, tg){
    const w = (p.setup || {}).water, unbuf = w === "distilled" || w === "ro" || w === "rain";
    const L = (ctx.logs || []).filter(l => l.run === p.id && l.at && (l.ph != null || (l.actions || []).includes("pH adjusted") || l.phfix)).sort((a, b) => a.at.localeCompare(b.at));
    let n = 0, back = 0, far = 0;
    L.forEach((l, i) => { if (l.ph == null || (l.actions || []).includes("pH adjusted") || l.phfix) return;
      const d = l.ph < tg[0] ? tg[0] - l.ph : l.ph > tg[1] ? l.ph - tg[1] : 0; if (!d) return;
      // outcome within 12 h: back in range by itself, or a correction was needed; a feed/top-off in between = unknown
      for (let j = i + 1; j < L.length; j++){ const x = L[j]; if ((Date.parse(x.at) - Date.parse(l.at)) > 12 * 36e5) break;
        if ((x.actions || []).includes("pH adjusted") || x.phfix){ n++; break; }
        if ((x.actions || []).some(a => /water change|fed|topped off/i.test(a))) break;
        if (x.ph != null && x.ph >= tg[0] && x.ph <= tg[1]){ n++; back++; far = Math.max(far, d); break; } } });
    const base = unbuf ? 0.3 : 0.15;
    return {unbuf, n, back, band: Math.min(0.6, back >= 2 ? Math.max(base, Math.round(far * 100) / 100) : base)};
  }
  /* the grower's own feeding rhythm: median hours between feeds over the last 10 days (≥ 3 feeds, ≤ 48 h) or null */
  function feedRhythm(p, ctx, before){
    const ts = (ctx.logs || []).filter(l => l.run === p.id && l.at && l.at <= before && Date.parse(before) - Date.parse(l.at) <= 10 * 864e5 && ((l.feed && l.feed.ml && Object.keys(l.feed.ml).length) || (l.actions || []).includes("Fed"))).map(l => Date.parse(l.at)).sort((a, b) => a - b);
    if (ts.length < 3) return null; const gaps = ts.slice(1).map((t, i) => (t - ts[i]) / 36e5).filter(h => h > 4).sort((a, b) => a - b);
    if (gaps.length < 2) return null; const m = gaps[Math.floor(gaps.length / 2)]; return m <= 48 ? m : null;
  }
  function lastFeedAt(p, ctx, before){
    const ls = (ctx.logs || []).filter(l => l.run === p.id && l.at && l.at <= before && ((l.feed && (l.feed.ml || l.feed.vol)) || (l.actions || []).some(a => /^(fed|water change)$/i.test(a))));
    const ts = ls.map(l => l.at).concat((ctx.tasks || []).filter(t => t.run === p.id && t.status === "done" && t.auto !== "skipped" && kindOf(t) === "feed" && t.doneAt && t.doneAt <= before).map(t => t.doneAt));
    return ts.sort().pop() || null;
  }

  /* --- 3. weekly focus: one part of the process gets questioned each week --- */
  const FOCUS = [
    {k:"water", t:"Water", q:"Is the water source, temperature and change rhythm still right?"},
    {k:"feed", t:"Feed", q:"Does the EC curve match how fast the plant eats? Any tip burn or pale new growth?"},
    {k:"light", t:"Light", q:"PPFD at the canopy, lamp height, light hours: still right for this stage?"},
    {k:"climate", t:"Climate", q:"Air, RH and VPD day vs night: where does the space drift?"},
    {k:"training", t:"Training", q:"Is the shape still working? What needs tying, topping or clearing?"}
  ];
  function isoWeek(s){ const d = D(s); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7); const w1 = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - w1) / 864e5 - 3 + (w1.getDay() + 6) % 7) / 7); }
  function focus(day){ const w = isoWeek(day); return Object.assign({week: w}, FOCUS[w % FOCUS.length]); }

  /* --- 2. instant reactions to a new log --- */
  function afterLog(p, log, ctx){
    const out = [], moves = [], why = [], T = ctx.today, tomorrow = add(T, 1), ph = ctx.phase;
    const urgent = reason => { if (!ctx.tasks.some(t => t.run === p.id && t.status === "open" && /check in with (claude|your ai)/i.test(t.title))){
      out.push(task(p, "checkin-" + T, tomorrow, ctx.profile ? "Check in with your AI" : "Check in with Claude", reason, "Tomorrow morning", {urgent: true})); why.push("check-in added"); } };
    const sn = log.sensor || {};
    if (ph === "cure" || ph === "done"){
      const rh = log.jar_rh;
      if (rh != null){
        const prev = ctx.logs.filter(l => l.run === p.id && l.id !== log.id && l.jar_rh != null).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
        if (rh > 63 && !openSoon(ctx, p, /burp longer/i, 1)){ out.push(task(p, "cure-moist-" + T, T, "Burp longer", "Jar RH is " + rh + " %, above 58–63 %. Leave the jars open 20–30 minutes today.", "After your log")); why.push("jar RH " + rh + " %"); }
        if (rh >= 65 && prev && prev.jar_rh >= 65) urgent("Jar RH has stayed at 65 % or more (" + prev.jar_rh + " → " + rh + " %). Risk of mould; consider taking the humidity pack out or a few hours open.");
        const js = slope(series(ctx, p, "jar_rh", log, 96));
        if (rh <= 63 && rh >= 61 && js != null && js >= 0.5 && !openSoon(ctx, p, /burp longer/i, 1)){ out.push(task(p, "cure-rising-" + T, T, "Burp longer", "Jar RH is climbing ~" + js.toFixed(1) + " %/day (now " + rh + " %). Leave the jars open 20–30 minutes.", "Jar RH trend")); why.push("jar RH rising"); }
        if (rh < 55 && !openSoon(ctx, p, /humidity pack/i, 3)){ out.push(task(p, "cure-dry-" + T, T, "Add a humidity pack", "Jar RH is " + rh + " %, below 58 %. Add a 62 % pack and keep the jars closed.", "After your log")); why.push("jar RH " + rh + " %"); }
      }
    }
    if (ph === "dry" && sn.havg != null){
      if (sn.havg > 65) urgent("The drying space averaged " + sn.havg + " % RH over the last day (aim 55–62 %). Mould risk.");
      else if (sn.havg < 50 && !openSoon(ctx, p, /slow the dry/i, 2)){ out.push(task(p, "dry-fast-" + T, T, "Slow the dry", "RH averaged " + sn.havg + " %, below 55 %. Raise the humidity or close the vent a bit, or the buds dry too fast.", "After your log")); why.push("dry RH " + sn.havg + " %"); }
    }
    if (ph === "grow" || ph === "bloom"){
      const tg = p.targets || {}, hydro = (p.medium || "hydro") === "hydro";
      if (log.water != null && log.water > 25) urgent("Water at " + log.water + " °C (aim 18–23). Warm water holds less oxygen; root rot risk.");
      else if (hydro && log.water != null && log.water > 23.5 && warmTwice(p, log, ctx) && !openSoon(ctx, p, /cool the water/i, 1)){
        out.push(task(p, "water-warm-" + T, T, "Cool the water", "Water at " + log.water + " °C, above 23. Fresh ice packs in the water bath or the tray, lid shut, check again in a few hours.", "After your log", {kind: "cool"})); why.push("water " + log.water + " °C"); }
      if (log.ph != null && (log.ph < 5.4 || log.ph > 6.6)) urgent("pH " + log.ph + " is outside 5.4–6.6.");
      else if (hydro && log.ph != null && tg.ph) phReact(p, log, ctx, tg.ph, out, why);
      if (sn.tmax != null && sn.tmax > 30) urgent("Air peaked at " + sn.tmax + " °C in the last day.");
      if (hydro && log.ec != null && tg.ec) ecReact(p, log, ctx, tg.ec, out, moves, why);
      // water warming day over day
      if (hydro && log.water != null && log.water <= 23.5 && log.water >= 22){
        const ws = slope(series(ctx, p, "water", log, 72));
        if (ws != null && ws >= 0.5 && !openSoon(ctx, p, /cool the water/i, 2)){
          out.push(task(p, "water-trend-" + T, tomorrow, "Cool the water", "Water is warming ~" + ws.toFixed(1) + " °C/day (now " + log.water + " °C). Swap the ice packs or the tray before it passes 23.", "Water trend", {kind: "cool"})); why.push("water +" + ws.toFixed(1) + " °C/day"); }
      }
    }
    // v64: a water-level gauge (a field the grower added) at half or lower → top off today, with litres if learned
    if (log.gauge != null && (ph === "grow" || ph === "bloom")){
      const G = (ctx.logs || []).filter(l => l.run === p.id && l.gauge != null).map(l => +l.gauge), top = Math.max(6, ...G);
      if (+log.gauge <= top * 0.5 && !openSoon(ctx, p, /plain water|top off|top-?off/i, 1)){
        const gr = window.Feed && window.Feed.gaugeRate ? window.Feed.gaugeRate(ctx.logs || [], p, "gauge") : null, need = gr ? Math.round((top - log.gauge) * gr.lPer * 10) / 10 : null;
        out.push(task(p, "topoff-" + T, T, "Top off" + (need ? " ~" + need + " L" : "") + " (gauge at " + log.gauge + ")", "The water is at " + log.gauge + " of " + top + " marks. Top off with your top-off water" + (need ? " (about " + need + " L, 1 mark ≈ " + gr.lPer + " L)" : "") + " and note the gauge before and after.", "Water gauge low", {kind: "topoff"}));
        why.push("water low (gauge " + log.gauge + ")"); } }
    return guard(p, {tasks: out, moves, why}, ctx);
  }
  // a non-urgent "too warm" needs two warm readings or a warming trend (hysteresis)
  function warmTwice(p, log, ctx){
    const prev = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.water != null && (l.at || "") < (log.at || "~")).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
    const ws = slope(series(ctx, p, "water", log, 24));
    return (prev && prev.water > 23 && Date.parse(log.at || 0) - Date.parse(prev.at || 0) <= 24 * 36e5) || (ws != null && ws > 0.3);
  }
  /* v63 pH: small excursions in water that drifts back by itself get a soft "re-measure tonight"; a real excursion
     (beyond the learned band, or confirmed by a second reading or a trend) gets "Adjust pH" with a diluted dose.
     A log that already says "pH adjusted" never gets another adjust step. */
  function phReact(p, log, ctx, tg, out, why){
    const T = ctx.today, acts = log.actions || [];
    if (acts.includes("pH adjusted") || log.phfix) return;
    const lr = phLearn(p, ctx, tg), ph = +log.ph, lo = tg[0], hi = tg[1], side = ph < lo ? -1 : ph > hi ? 1 : 0;
    const prev = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.ph != null && (l.at || "") < (log.at || "~")).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
    const sameSide = prev && Date.parse(log.at || 0) - Date.parse(prev.at || 0) <= 24 * 36e5 && !(prev.actions || []).includes("pH adjusted") && !prev.phfix && (side < 0 ? prev.ph < lo : prev.ph > hi);
    // the trend only counts readings since the last correction, feed or water change (a slope across pH Down means nothing)
    const reset = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.at && l.at < (log.at || "~") && ((l.actions || []).some(a => /ph adjusted|water change|fed|topped off/i.test(a)) || l.phfix)).map(l => Date.parse(l.at)).sort((a, b) => a - b).pop() || 0;
    const ps = slope(series(ctx, p, "ph", log, 48).filter(x => x.t > reset)), away = ps != null && Math.abs(ps) >= 0.15 && Math.sign(ps) === side;
    const mid = Math.round((lo + hi) / 2 * 10) / 10, water = lr.unbuf ? "unbuffered (distilled/RO) water" : "your water";
    const doseFor = () => { const f = ctx.phDose ? ctx.phDose(ph, mid) : (window.Feed && window.Feed.phSuggest ? window.Feed.phSuggest(p, ctx.logs || [], {from: ph, to: mid}) : null);
      const t = f ? (f.text || f) : "A few drops at a time, stir, wait 10–15 minutes, measure again.";
      return lr.unbuf ? t + " In unbuffered water dilute pH Up/Down about 1:10 in distilled water first and start with half: it overshoots easily." : t; };
    // an overshoot: within 6 h of a correction, on the far side of it (pH Down → too low), settles by itself
    const fix = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.at && l.at <= (log.at || "~") && Date.parse(log.at || 0) - Date.parse(l.at) <= 6 * 36e5 && ((l.actions || []).includes("pH adjusted") || l.phfix)).pop();
    const fixDir = fix && fix.phfix ? (+(fix.phfix.up || 0) ? 1 : -1) : fix && fix.ph != null && prev && prev.ph != null ? 0 : 0;
    const overshoot = !!fix && side && (fixDir ? fixDir === side : true);
    if (side){
      const d = side < 0 ? lo - ph : ph - hi, confirmed = (sameSide || away) && !overshoot;
      if ((d <= lr.band || (overshoot && d <= 0.6)) && !(confirmed && d > 0.15)){
        if (!openSoon(ctx, p, /re-?measure ph|adjust ph/i, 1)){
          out.push(task(p, "remeasure-" + T, T, "Re-measure pH tonight", (overshoot ? "pH " + ph + " right after your correction: an overshoot that usually settles within a few hours. " : "pH " + ph + " is just " + (side < 0 ? "under" : "over") + " " + lo + "–" + hi + ". ") + "In " + water + " pH swings and usually drifts back by itself" + (lr.n ? " (yours came back " + lr.back + " of " + lr.n + " times)" : "") + ". Measure again tonight before adding anything.", "Small pH swing", {kind: "remeasure", after: log.at || null}));
          why.push("pH " + ph + ": will likely drift back"); }
        return; }
      if (!openSoon(ctx, p, /adjust ph/i, 1)){
        out.push(task(p, "ph-" + T, T, "Adjust pH", "pH " + ph + " is outside " + lo + "–" + hi + (confirmed ? " and stayed there" : "") + ". Aim for ~" + mid + ". " + doseFor(), "After your log", {kind: "ph"})); why.push("pH " + ph); }
      return;
    }
    // in range but drifting: projected beyond the band within a day → adjust tomorrow (softly: unbuffered water drifts by nature)
    if (lr.unbuf && lr.n >= 2 && lr.back * 2 >= lr.n) return;   // this water drifts and comes back: no drift nags
    if (ps != null && Math.abs(ps) >= 0.15 && (ph + ps < lo - lr.band || ph + ps > hi + lr.band) && !openSoon(ctx, p, /adjust ph/i, 2)){
      out.push(task(p, "ph-drift-" + T, add(T, 1), "Adjust pH", "pH is drifting " + (ps > 0 ? "up" : "down") + " ~" + Math.abs(ps).toFixed(2) + "/day (now " + ph + "). Measure first tomorrow; correct only if it's past " + (ps > 0 ? hi : lo) + ". " + doseFor(), "pH trend", {kind: "ph"})); why.push("pH drifting " + (ps > 0 ? "+" : "") + ps.toFixed(2) + "/day"); }
  }

  /* --- 4. the quiet acknowledgement after a log: what the app saw and what (if anything) it changed --- */
  const lc = s => s.charAt(0).toLowerCase() + s.slice(1);
  const NAMES = {ph: "pH", ec: "EC", water: "water", jar_rh: "jar RH", air: "air", rh: "RH", runoff_ec: "runoff EC", runoff_ph: "runoff pH", res_ec: "res. EC", res_ph: "res. pH"};
  const UNIT = {water: " °C", jar_rh: " %", air: " °C", rh: " %"};
  function ack(p, log, ctx, r){
    const T = ctx.today, tg = ctx.targets || p.targets || {}, bad = [], ok = [], trend = [];
    for (const k of Object.keys(NAMES)){
      const v = log[k]; if (v == null) continue;
      const rg = tg[k], name = NAMES[k];
      if (rg && v < rg[0]) bad.push(name + " " + v + (UNIT[k] || "") + " low (" + rg[0] + "–" + rg[1] + ")");
      else if (rg && v > rg[1]) bad.push(name + " " + v + (UNIT[k] || "") + " high (" + rg[0] + "–" + rg[1] + ")");
      else if (rg) ok.push(name);
      const sl = slope(series(ctx, p, k, log, 72)), thr = {ph: 0.1, ec: 0.05, water: 0.4, jar_rh: 0.5}[k];
      if (sl != null && thr && Math.abs(sl) >= thr) trend.push(name + " " + (sl > 0 ? "+" : "−") + Math.abs(sl).toFixed(k === "ph" || k === "ec" ? 2 : 1) + (UNIT[k] || "") + "/day");
      else {
        const prev = ctx.logs.filter(l => l.run === p.id && l.id !== log.id && l[k] != null && (l.at || "") < (log.at || "~")).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
        if (prev && prev[k] !== v && diff(prev.date, log.date || T) <= 2) trend.push(name + " " + (v > prev[k] ? "+" : "−") + Math.abs(Math.round((v - prev[k]) * 100) / 100) + " since " + (prev.date === (log.date || T) ? "earlier" : wd(prev.date, T).replace("today", "earlier")));
      }
    }
    const sn = log.sensor; const parts = [];
    if (bad.length) parts.push(bad.join(", "));
    if (ok.length) parts.push((ok.length > 2 ? "all in range" : ok.join(" and ") + " in range"));
    if (trend.length) parts.push(trend.slice(0, 2).join(", "));
    if (sn && sn.src === "bridge" && sn.temp != null) parts.push("air " + sn.temp + "° / " + Math.round(sn.rh) + " %");
    const changed = [];
    for (const m of (r && r.moves) || []){ const t = ctx.tasks.find(x => x.id === m.id); if (t) changed.push(lc(t.title) + " → " + wd(m.due, T)); }
    for (const t of (r && r.tasks) || []) changed.push("+ " + lc(t.title) + " " + wd(t.due, T));
    const rs = restOf(p, T); if (rs) parts.push("resting until " + wd(rs.until, T) + (rs.reason ? " · " + rs.reason : ""));
    if (changed.length) parts.push(changed.join(", "));
    else {
      const nx = ctx.tasks.filter(t => t.run === p.id && t.status === "open" && t.due && t.due >= T && !/^check\b/i.test(t.title)).sort((a, b) => a.due.localeCompare(b.due))[0];
      parts.push(nx ? "plan unchanged · next: " + lc(nx.title) + " " + wd(nx.due, T) : "plan unchanged");
    }
    return "Noted · " + parts.filter(Boolean).join(" · ");
  }

  /* --- 5. plan upkeep the nightly review used to do, now on every sync (moves, closes, ramp) ---
     - a check counts as done when a log with values or a photo arrived since the day before it was due
     - old app checks that were skipped close once a newer one is planned
     - overdue big tasks roll to the next weekend day or off day
     - never two stressors (big tasks, topping, defoliation, water change, flip, training) on one day per plant
     - hydro EC ramp: a feed step every ≥ 4 days while EC sits in range, water ≤ 23 °C and no notes about burnt tips */
  const suitable = (p, s) => { const d = D(s).getDay(); return d === 0 || d === 6 || (p.offDays || []).includes(s); };
  const nextSuitable = (p, s, avoid) => { let d = s; for (let i = 0; i < 21; i++){ if (suitable(p, d) && !(avoid || []).includes(d)) return d; d = add(d, 1); } return s; };
  function maintain(p, ctx){
    const T = ctx.today, moves = [], close = [], tasks = [], open = ctx.tasks.filter(t => t.run === p.id && t.status === "open");
    const logs = ctx.logs.filter(l => l.run === p.id).sort((a, b) => (b.at || "").localeCompare(a.at || ""));
    const substantial = l => (l.photos || []).length || ["ph", "ec", "water", "jar_rh", "weight", "height", "res_ec", "water_l", "res_l"].some(k => l[k] != null);
    // checks done by logs
    for (const t of open.filter(t => /^check\b/i.test(t.title) && t.due && t.due <= T)){
      const l = logs.find(l => substantial(l) && l.date >= add(t.due, -1) && l.date <= T);
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done by your log (" + l.date.slice(5) + ")."});
      else if (t.gen && t.due < add(T, -1) && open.some(x => x !== t && /^check\b/i.test(x.title) && x.due && x.due >= T)) close.push({id: t.id, skipped: true, why: "Skipped check from " + t.due.slice(5) + " closed; a newer one is planned."});
    }
    // v60: a fix-it step (Adjust pH, Cool the water) closes once a newer reading is back in range,
    // or a "pH adjusted" chip was logged after it came up. Newer = a later day, or later the same day than an out-of-range reading.
    const tgs = ctx.targets || p.targets || {};
    const FIX = [["ph", /^(ph|ph-drift)-(\d{4}-\d{2}-\d{2})$/, /adjust ph/i, "pH adjusted"], ["water", /^(water-warm|water-trend)-(\d{4}-\d{2}-\d{2})$/, /cool the water/i, null]];
    for (const [k, re, title, chip] of FIX){ const tg = tgs[k]; if (!tg) continue;
      for (const t of open.filter(t => title.test(t.title))){
        const m = re.exec(t.gen || "") || /(\d{4}-\d{2}-\d{2})/.exec(t.id) && [null, null, /(\d{4}-\d{2}-\d{2})/.exec(t.id)[1]]; const made = m ? m[2] : t.due; if (!made) continue;
        const newest = logs.find(l => l[k] != null);
        const lastOut = logs.find(l => l[k] != null && (l[k] < tg[0] || l[k] > tg[1]));
        const fixed = newest && newest[k] >= tg[0] && newest[k] <= tg[1] && newest.date >= made && (newest.date > made || (lastOut && newest.at > lastOut.at));
        const chipped = chip && logs.find(l => (l.actions || []).includes(chip) && l.date >= made);
        if (fixed || chipped){ const l = fixed ? newest : chipped;
          close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" closed: " + (fixed ? (k === "ph" ? "pH " : "water ") + newest[k] + " is back in range (" + l.date.slice(5) + ")." : "you logged \u201c" + chip + "\u201d (" + l.date.slice(5) + ").")}); }
      }
    }
    // v63: a re-measure closes with the next pH reading after it
    for (const t of open.filter(t => kindOf(t) === "remeasure")){ const l = logs.find(l => l.ph != null && l.at && (!t.after || l.at > t.after));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: pH " + l.ph + " (" + l.date.slice(5) + ")."}); else if (t.due && t.due < T) close.push({id: t.id, skipped: true, why: "\"" + t.title + "\" from " + t.due.slice(5) + " closed; no reading came."}); }
    // v63: a feed that reaches an open ramp step's aim closes it
    for (const t of open.filter(t => Array.isArray(t.aim) && kindOf(t) === "feed")){ const l = logs.find(l => l.ec != null && l.at && ((l.feed && (l.feed.ml || l.feed.vol)) || (l.actions || []).includes("Fed")));
      const made = (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id) || [])[1] || t.due;
      if (l && l.date >= made && l.ec >= t.aim[0] - 0.05) close.push({id: t.id, at: l.at, done: true, why: "\"" + t.title + "\" done: your feed reached EC " + l.ec + " (" + l.date.slice(5) + ")."}); }
    // v64: a plain feed task (no ramp aim) closes with the next feed logged on or after its day
    for (const t of open.filter(t => !Array.isArray(t.aim) && kindOf(t) === "feed" && !pinned(t))){ const made = (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id) || [])[1] || t.due;
      const l = logs.find(l => l.at && l.date >= made && ((l.feed && l.feed.ml && Object.keys(l.feed.ml).length) || (l.actions || []).includes("Fed")));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: you fed (" + l.date.slice(5) + ")."}); }
    // v64: a top-off step closes with the next top-off logged on or after its day
    for (const t of open.filter(t => kindOf(t) === "topoff" && !pinned(t))){ const made = (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id) || [])[1] || t.due;
      const l = logs.find(l => l.at && l.date >= made && (+l.top_l > 0 || (l.actions || []).includes("Topped off")));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: topped off (" + l.date.slice(5) + ")."}); }
    // v64: a PPFD log at or above an open light step's aim (or the PPFD in its title) closes it
    for (const t of open.filter(t => kindOf(t) === "light")){ const aim = t.aim || +((/~?(\d{3})\s*PPFD/i.exec(t.title) || [])[1] || 0); if (!aim) continue;
      const l = logs.find(l => l.ppfd != null && l.at && +l.ppfd >= aim - 20);
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: you logged " + l.ppfd + " PPFD (" + l.date.slice(5) + ")."}); }
    // v63 twins: an app-made step closes when a pinned step of the same kind is open within ±7 days (the plan wins)
    for (const t of open.filter(t => !pinned(t) && t.src === "app" && TWIN[kindOf(t)])){ const k = kindOf(t);
      const pin = open.find(o => o !== t && pinned(o) && kindOf(o) === k && o.due && t.due && Math.abs(diff(o.due, t.due)) <= TWIN[k]);
      if (pin) close.push({id: t.id, skipped: true, why: "\"" + t.title + "\" (" + (t.due || "").slice(5) + ") dropped: \"" + pin.title + "\" is planned for " + pin.due.slice(5) + "."}); }
    // v63 rest: paused steps due inside the rest move to the day after it (a pinned one only if the rest came after the pin)
    const rest = restOf(p, T);
    if (rest) for (const t of open.filter(t => t.due && t.due <= rest.until && paused(rest, kindOf(t)) && !t.urgent)){
      if (close.some(c => c.id === t.id) || (pinned(t) && !(rest.from && pinAt(t) && rest.from > pinAt(t)))) continue;
      const nd = add(rest.until, 1); if (t.due < nd) moves.push({id: t.id, due: nd, rest: true, why: "\"" + t.title + "\" moved to " + nd.slice(5) + ": resting until " + rest.until.slice(5) + (rest.reason ? " (" + rest.reason + ")" : "") + "."}); }
    // overdue big tasks roll to the next suitable day
    for (const t of open.filter(t => t.size === "big" && t.due && t.due < T)){ const d = nextSuitable(p, T); if (d !== t.due) moves.push({id: t.id, due: d, why: "\"" + t.title + "\" was overdue; moved to the next weekend/off day (" + d.slice(5) + ")."}); }
    // B5 day notes: a day the grower marked as away/busy gets no steps; each moves to the nearest free day (the day before first)
    const AWAY = /\b(away|not home|out of town|travel|trip|busy|no time|can'?t|cannot|off grid|weg|unterwegs)\b/i, notes = p.dayNotes || {};
    const blocked = s => !!(notes[s] && AWAY.test(notes[s]));
    for (const t of open.filter(t => t.due && t.due >= T && blocked(t.due) && !moves.some(m => m.id === t.id))){
      let nd = null; for (let i = 1; i < 8 && !nd; i++){ const b = add(t.due, -i), a = add(t.due, i); if (b >= T && !blocked(b)) nd = b; else if (!blocked(a)) nd = a; }
      if (nd) moves.push({id: t.id, due: nd, why: "\"" + t.title + "\" moved to " + nd.slice(5) + ": your note for " + t.due.slice(5) + " says \"" + String(notes[t.due]).slice(0, 40) + "\"."});
    }
    // one stressor per day
    const due = id => (moves.find(m => m.id === id) || {}).due || (open.find(t => t.id === id) || {}).due;
    const stress = open.filter(t => t.due && kindOf(t) === "stress").sort((a, b) => a.due.localeCompare(b.due) || (a.order || 99) - (b.order || 99));
    const taken = new Set();
    for (const t of stress){ let d = due(t.id); if (d < T) continue;
      if (taken.has(d)){ const nd = t.size === "big" ? nextSuitable(p, add(d, 1), [...taken]) : (() => { let x = add(d, 1); while (taken.has(x)) x = add(x, 1); return x; })();
        const m = moves.find(m => m.id === t.id); if (m){ m.due = nd; m.why = "\"" + t.title + "\" was overdue; moved to " + nd.slice(5) + " (next free weekend/off day, one stressful step per day)."; } else moves.push({id: t.id, due: nd, why: "\"" + t.title + "\" moved to " + nd.slice(5) + ": never two stressful steps on one day."}); d = nd; }
      taken.add(d); }
    // hydro EC ramp
    const hydro = (p.medium || "hydro") === "hydro", tg = (p.targets || {}).ec;
    if (hydro && tg && (ctx.phase === "grow" || ctx.phase === "bloom") && !open.some(t => kindOf(t) === "feed")){
      const lastEc = logs.find(l => l.ec != null), lastW = logs.find(l => l.water != null);
      const burnt = logs.some(l => diff(l.date, T) <= 4 && /tip|burn|claw|crisp/i.test(l.note || ""));
      const fedAt = ctx.tasks.filter(t => t.run === p.id && t.status === "done" && FEED.test(t.title) && t.doneAt).map(t => t.doneAt.slice(0, 10)).sort().pop();
      const since = fedAt ? diff(fedAt, T) : (p.sprout ? diff(p.sprout, T) - 10 : 0);
      const ceil = ctx.phase === "bloom" ? 1.6 : 1.2;
      if (lastEc && diff(lastEc.date, T) <= 2 && lastEc.ec >= (tg[0] + tg[1]) / 2 - 0.02 && lastEc.ec <= tg[1] && (!lastW || lastW.water <= 23) && !burnt && since >= 4 && tg[1] < ceil){
        const aim = [Math.round((tg[0] + 0.2) * 10) / 10, Math.round(Math.min(ceil, tg[1] + 0.2) * 10) / 10];
        tasks.push(task(p, "ramp-" + T, add(T, 1), "Feed step to EC " + aim[0] + "–" + aim[1], "EC has held in " + tg[0] + "–" + tg[1] + " and the last step was " + since + " days ago. " + doseText(p, lastEc.ec, Math.round((aim[0] + aim[1]) / 2 * 100) / 100, ctx) + " Aim for the middle, not the top. Measure after 15 minutes. Ticking it done moves the EC target to " + aim[0] + "–" + aim[1] + ".", "Leaf tips clean, water ≤ 23 °C", {aim, kind: "feed"}));
      }
    }
    // burps the jars don't need: steady (58–63 %) after cure day 5 → every 3 days; running dry → none
    if (ctx.phase === "cure" && ctx.phaseStart){ const js = jarState(p, ctx);
      if (js) for (const t of open.filter(t => /^cure-burp-\d{4}-\d{2}-\d{2}$/.test(t.gen || "") && t.due && t.due >= T)){
        const cd = diff(ctx.phaseStart, t.due); if (cd < 14 && !burpDay(cd, js))
          close.push({id: t.id, skipped: true, why: "Burp on " + t.due.slice(5) + " dropped: jars " + (js.dry ? "are drying out (" + Math.round(js.lo) + " %), keep them closed" : "steady at " + Math.round(js.lo) + "–" + Math.round(js.hi) + " %, every 3 days is enough") + " (" + js.src + ")."}); } }
    return guard(p, {tasks, moves, close}, ctx);
  }
  window.Rules = {plan, afterLog, focus, isoWeek, ack, maintain, slope, guard, kindOf, pinned, restOf, mergeRest, phLearn};
})();
