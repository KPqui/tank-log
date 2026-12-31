/* Flowerphile · rules.js — the app's own small brain (tier 0)
   Two jobs, both pure functions (no network, no DOM), so they run instantly on the phone and can be tested:
   1. plan(p, ctx)        keeps a rolling plan of the next days for every plant from germination until the cure
                          is finished, from phase templates. Never duplicates (each generated task has a `gen` key).
   2. afterLog(p, log, ctx) reacts the moment a log is saved (and again on the next sync for the newest log):
                          values outside the target range add a task or pull an existing step forward right away,
                          urgent ones a step for today that says what to do (no AI needed). Returns {tasks, moves, why};
                          a move is {id, due, why} for a task that already exists.
   3. focus(day)          the part of the process the review questions this week (water, feed, light, climate,
                          training), the same for the app and the nightly review.
   A review (Claude) can add judgment on top (photos, free text, timing); nothing here waits for one. */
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
    const want = (gen, due, title, detail, trigger, extra) => { if (due >= T && diff(T, due) <= HORIZON && !has(ctx, p, gen)) out.push(task(p, gen, due, title, detail, trigger, extra)); };
    flipCheck(p, ctx, want); humidityStep(p, ctx, want); phaseStep(p, ctx, want);
    if (ph === "germ"){
      for (let k = 0; k <= HORIZON; k++) want("germ-check-" + add(T, k), add(T, k), "Check the seed", "Moist, not wet. Look for the tail; plant it once it's 0.5–1 cm.", "Daily until it sprouts");
    }
    if (ph === "grow" || ph === "bloom"){
      // a check every 3 days (every day on bloom days 15–49), counted from the last one, open or done
      const flip = p.flip || start, near = ctx.tasks.concat(out).filter(t => t.run === p.id && t.due && /^check\b/i.test(t.title) && (t.status === "open" || (t.auto !== "skipped" && /^check:/i.test(t.title))));
      for (let k = 0; k <= HORIZON; k++){ const d = add(T, k), bd = ph === "bloom" && flip ? diff(flip, d) + 1 : 0, gap = bd >= 15 && bd <= 49 ? 1 : 3;
        if (!near.concat(out).some(t => /^check\b/i.test(t.title) && Math.abs(diff(d, t.due)) < (/^check:/i.test(t.title) ? gap : Math.min(gap, 2))))
          want("check-" + d, d, (ctx.check || {}).title || "Check: values and a photo", (ctx.check || {}).detail || "Log pH, EC and water temperature and take a photo.", "Every 3 days" + (ph === "bloom" ? " (daily on bloom days 15–49)" : "")); }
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

  /* v65 flip check (photoperiod plants only; autos flower by themselves). Indoors the check sits on the planned flip day:
     trained/flat plants are judged by how much of the floor the canopy covers (~70–80 %, tops even; top-down photo),
     SCROG by the net (~70 % of the squares hold a top); upright plants by height. Height is always the ceiling.
     Outdoors photoperiods flip with the day length: a "watch for pistils" check once days fall under ~14.5 h. */
  const TRAINED_STEPS = ["topping", "manifold", "fim", "supercrop", "training"];
  function shapeOf(p, ctx){
    const s = p.setup || {}, L = (ctx.logs || []).filter(l => l.run === p.id);
    if (/scrog|net/i.test(s.training || "") || s.scrog || L.some(l => /\bscrog\b|\bnet\b/i.test(l.note || ""))) return "scrog";
    if (s.stretch === "train" || s.stretch === "both" || /lst|manifold|top|mainlin/i.test(s.training || "") ||
        L.some(l => (l.step && TRAINED_STEPS.includes(l.step.id)) || (l.actions || []).includes("Trained"))) return "flat";
    return "tall";
  }
  function dayLength(lat, s){                      // hours of daylight (simple solar declination model; good to ~10 min)
    const d = D(s), n = Math.round((d - new Date(d.getFullYear(), 0, 0)) / 864e5), decl = 23.44 * Math.sin(2 * Math.PI * (284 + n) / 365) * Math.PI / 180;
    const x = -Math.tan(lat * Math.PI / 180) * Math.tan(decl); return x <= -1 ? 24 : x >= 1 ? 0 : 2 * Math.acos(x) * 180 / Math.PI / 15;
  }
  function flipCheck(p, ctx, want){
    const T = ctx.today; if (ctx.phase !== "grow" || p.kind === "auto" || (p.setup || {}).seed === "auto" || p.flip) return;
    const openFlip = (ctx.tasks || []).some(t => t.run === p.id && t.status === "open" && /flip|12\s*\/\s*12|pistils/i.test(t.title));
    if (openFlip) return;
    if ((p.where || "indoor") === "outdoor"){
      const lat = p.lat != null ? +p.lat : 51, now = dayLength(lat, T); if (D(T).getMonth() < 5 || now >= 14.5) return;
      const hm = h => Math.floor(h) + " h " + String(Math.round((h % 1) * 60)).padStart(2, "0");
      want("flip-out-" + T.slice(0, 7), T, "Watch for first pistils", "Outdoors the plant flips by itself when the nights get longer: days are ~" + hm(now) + " now. Look for white hairs at the top nodes every few days; once you see them, move it to bloom in Plan → The run.", "Day length under ~14.5 h", {kind: "check", howto: "flip"});
      return; }
    const d = p.flipEst ? (p.flipEst < T ? T : p.flipEst) : null; if (!d) return;
    const s = p.setup || {}, shape = shapeOf(p, ctx), cm = s.flipAt, lid = (p.medium || "hydro") === "hydro" ? "lid" : "pot rim", floor = s.floor ? " (" + s.floor + " cm)" : "";
    const ceil = cm ? " Height is only the ceiling: flip anyway once the tops are about " + cm + " cm above the " + lid + ", the stretch needs the rest." : "";
    const t = shape === "scrog" ? ["Flip check: is the net ~70 % filled?", "Flip when about 70 % of the net's squares hold a top; the stretch fills the rest. Take a top-down photo to judge it." + ceil]
      : shape === "flat" ? ["Flip check: is the floor covered?", "Flip when the canopy covers about 70–80 % of the floor" + floor + " and the tops sit at an even height. Take a top-down photo to judge it." + ceil]
      : ["Flip check: height", (cm ? "Flip at about " + cm + " cm above the " + lid + ": the stretch (×1.5–2) fills the room up to the lamp." : "Flip when the plant has about half its final height: it stretches ×1.5–2 in the first days of bloom.") + " A side photo with something for scale helps."];
    want("flip-check", d, t[0], t[1], "Planned flip ~" + p.flipEst.slice(5), {kind: "check", howto: "flip"});
  }

  /* v65 humidity per phase: growers with a humidifier (setup.humidifier, or one named in their logs) get a step to set it
     at each phase change. Veg 60–65 %, bloom 50–55 %, late bloom (day 35+) 45–50 %, drying 55–62 %. */
  function rhBand(p, ph, d){
    const flip = p.flip || p.flipEst;
    if (ph === "grow" && flip && d >= flip && p.kind !== "auto") ph = "bloom";
    if (ph === "grow") return ["veg", 60, 65];
    if (ph === "bloom"){ const bd = flip ? diff(flip, d) : 0; return bd >= 35 ? ["late", 45, 50] : ["bloom", 50, 55]; }
    if (ph === "dry") return ["dry", 55, 62];
    return null;
  }
  function hasHumidifier(p, ctx){
    if ((p.setup || {}).humidifier) return true;
    return (ctx.logs || []).some(l => l.run === p.id && ((l.climate || []).includes("humidifier") || /\bhumidifier\b(?! (?:on order|ordered|to buy))/i.test(l.note || "")) && diff(l.date, ctx.today) <= 30);
  }
  function humidityStep(p, ctx, want){
    const T = ctx.today, ph = ctx.phase; if (!["grow", "bloom", "dry"].includes(ph) || !hasHumidifier(p, ctx)) return;
    let prev = rhBand(p, ph, add(T, -3));
    for (let k = -2; k <= HORIZON; k++){ const d = add(T, k), b = rhBand(p, ph, d); if (!b) return;
      if (prev && b[0] !== prev[0]){ const w = (p.setup || {}).water, clean = w === "distilled" || w === "ro";
        want("hum-" + b[0], d < T ? T : d, "Set the humidifier to ~" + b[1] + "–" + b[2] + " %",
          {veg: "Vegetative growth likes it moist.", bloom: "Bloom: a bit drier keeps the buds safe from mould.", late: "Late bloom: drier still; dense buds rot first.", dry: "Drying: slow and even, so the buds keep their smell."}[b[0]] +
          " With a controller, set its target; without, run it a little less each day and watch the RH tile." +
          (ph !== "dry" ? " In a small space with strong exhaust, humidify the air the intake pulls in rather than the box itself." : "") +
          (clean ? " Ultrasonic is fine with your distilled/RO water." : " With tap or filtered water use an evaporative (wick) unit: ultrasonic leaves white dust. A cheap DIY: a wick in a water tray with a small fan."),
          "Phase change", {kind: "check"}); return; }
      prev = b; }
  }

  /* v70 a new phase is a moment to look at everything at once (Dec 8: the flip changed nothing else in the plan).
     In the first 3 days of veg or bloom: one step "Bloom started: what changes", its glance lines (t.lines) one per area
     that changes in THIS setup: nutrients (the line's stage parts swap, Grow → Bloom), extra bottles on the grower's
     shelf for this phase (profile.shelf [{name, phase, from: phase day, note}] → each also gets its own start step),
     EC, light, humidity, stretch, and the grower's own plan notes that mention this phase. Medium and place decide the
     wording; nothing in it is for one grower only. */
  function phaseStep(p, ctx, want){
    const T = ctx.today, ph = ctx.phase, st = ctx.phaseStart; if (!["grow", "bloom"].includes(ph) || !st) return;
    const d0 = diff(st, T); if (d0 < 0) return; const fresh = d0 <= 3;   // the summary only in the first days; shelf steps all phase long
    const med = p.medium || "hydro", wet = med === "hydro" || med === "coco", indoor = (p.where || "indoor") === "indoor", auto = p.kind === "auto";
    const F = typeof window !== "undefined" ? window.Feed : null, lines = [], more = [];
    const lf = (ctx.logs || []).filter(l => l.run === p.id && l.feed && l.feed.ml).sort((a, b) => a.at < b.at ? 1 : -1)[0];
    const names = lf ? Object.keys(lf.feed.ml).filter(n => +lf.feed.ml[n] > 0) : [];
    const swap = F && F.stageName ? names.filter(n => F.stageName(n, ph) !== n) : [];
    const shelf = ((ctx.profile || {}).shelf || []).filter(x => x && x.name && x.phase === ph && !names.includes(x.name));
    if (ph === "bloom"){
      if (swap.length) lines.push("Nutrients: " + swap.map(n => F.stageName(n, ph)).join(", ") + " instead of " + swap.join(", ") + " from the next feed.");
      else if (med === "living-soil") lines.push("Feed: switch to your bloom top-dress (more phosphorus and potassium, less nitrogen).");
      else lines.push("Nutrients: the bloom part of your line from the next feed.");
      if (shelf.length) lines.push("Later in bloom: " + shelf.map(x => x.name + (x.from ? " from day " + x.from : "")).join(", ") + ". Each gets its own step.");
      if (wet) more.push("EC: the stretch eats more. Feeds go up in small steps while she holds the range.");
      if (indoor && !auto) more.push("Light: 12 h on, 12 h off, no light leaks. Brightness keeps rising in small steps.");
      const b = rhBand(p, ph, T); if (b) more.push("Humidity: aim for ~" + b[1] + "–" + b[2] + " % now. Drier keeps the buds safe.");
      more.push("Stretch: she grows ~1.5–2× in the next 14–21 days. Keep the lamp distance and log the height every few days.");
      more.push("No Grow parts in bloom: most lines switch completely at the flip. Extra bottles that carry EC (PK, boosters) mean less of the main parts for the same EC.");
    } else {
      if (wet) lines.push("Nutrients: start at a quarter to half of the label dose; raise in small steps while the leaves stay green.");
      else if (med === "living-soil") lines.push("Feed: the soil feeds her for now; water only.");
      if (indoor && !auto) lines.push("Light: 18 h on, 6 h off. Brightness rises in small steps.");
      const b = rhBand(p, ph, T); if (b) lines.push("Humidity: ~" + b[1] + "–" + b[2] + " % suits veg.");
      if (shelf.length) lines.push("For veg: " + shelf.map(x => x.name + (x.from ? " from day " + x.from : "")).join(", ") + ".");
    }
    // the grower's notes that say what happens from/in this phase ("from about the flip, fresh mixes 50/50 …"); the sentence about this phase at a glance
    const kw = ph === "bloom" ? /\b(from|after|in|during|once)\b[^.]{0,25}\b(the )?(flip|bloom|flower)/i : /\b(from|after|in|during)\b[^.]{0,25}\b(veg|seedling)/i;
    for (const f of (p.flags || []).filter(f => kw.test(f.text || "") && !/^(new|camera|photo)/.test(f.k || "")).slice(0, 2)){
      const one = (String(f.text).match(/[^.!?]+(?:\.\d[^.!?]*)*[.!?]?/g) || [f.text]).map(x => x.trim()).find(x => kw.test(x)) || f.text; lines.push("Your note: " + one); if (one !== f.text) more.push(f.text); }
    const due = st < T ? T : st, name = ph === "bloom" ? "Bloom" : "Veg";
    // at a glance only what the grower does differently (bottles, their own notes); the rest behind +
    if (fresh) want("phase-" + ph + "-" + st, due, name + " started: what changes", lines.join(" ") + (more.length ? " " + more.join(" ") : ""), "Phase change (" + name.toLowerCase() + " day " + (d0 + 1) + ")", {kind: "check", lines});
    // one start step per day for the shelf bottles that begin that day ("Start Terp Booster and PK")
    const byDay = {}; for (const x of shelf) if (x.from) (byDay[x.from] = byDay[x.from] || []).push(x);
    for (const [day, xs] of Object.entries(byDay)){ const nm = xs.map(x => x.name), list = nm.length > 1 ? nm.slice(0, -1).join(", ") + " and " + nm[nm.length - 1] : nm[0];
      want("shelf-" + ph + "-" + day + "-" + st, add(st, +day - 1), "Start " + list,
        xs.map(x => x.note).filter(Boolean).join(" ") + (xs.some(x => x.note) ? " " : "") + "From " + name.toLowerCase() + " day " + day + ", in every feed after that." +
        (wet ? " " + (nm.length > 1 ? "They carry" : "It carries") + " EC: add after CalMag, measure, then the main parts only to close the gap to the target." : ""),
        name + " day " + day + " (your shelf)", {kind: "shelf", products: nm}); }
  }

  /* v65 a done step moves the target it reaches: a ramp feed → targets.ec = its aim; a light step → targets.ppfd around its level */
  function targetFor(t, p){
    if (!t) return null; const k = kindOf(t), tg = (p && p.targets) || {};
    if (k === "feed" && Array.isArray(t.aim) && t.aim.length === 2) return {ec: t.aim};
    if (k === "light"){ const a = +t.aim || +((/~?(\d{3})\s*PPFD/i.exec(t.title || "") || [])[1] || 0); if (!a) return null;
      const cur = tg.ppfd; if (cur && cur[1] >= a - 20) return null; return {ppfd: [a - 50, a + 50]}; }
    return null;
  }

  /* v65 conditions on tasks (reviews, chats, AIs and the app write them): {key, op, value, hours?}
     op: "<" "<=" ">" ">=" "in" "out" (value = [lo, hi] for in/out). until = done once it holds (for `hours` if given);
     when = only needed while it holds (closes once a newer reading shows it doesn't). key = any logged value (ph, ec,
     water, gauge, custom fields…) or air/rh/jar_rh, which also read the sensor summaries (24 h min/max) and live readings. */
  const OPS = {"<": (v, x) => v < x, "<=": (v, x) => v <= x, ">": (v, x) => v > x, ">=": (v, x) => v >= x,
    in: (v, x) => v >= x[0] && v <= x[1], out: (v, x) => v < x[0] || v > x[1]};
  const SNS = {air: ["temp", "tmin", "tmax"], rh: ["rh", "hmin", "hmax"], jar_rh: ["rh", "hmin", "hmax"]};
  function condPoints(p, ctx, key, extra){
    const L = (ctx.logs || []).filter(l => l.run === p.id && l.at && (!extra || l.id !== extra.id)).concat(extra && extra.at ? [extra] : []), pts = [];
    for (const l of L){ if (l[key] != null && isFinite(+l[key])) pts.push({t: Date.parse(l.at), v: +l[key]});
      const s = l.sensor, m = SNS[key]; if (m && s && s[m[0]] != null && key !== "jar_rh") pts.push({t: Date.parse(s.at || l.at), v: +s[m[0]], lo: s[m[1]], hi: s[m[2]], span: 24}); }
    const lv = key === "jar_rh" ? ctx.jar : ctx.live, m = SNS[key];
    if (m && lv && lv.at && lv[m[0]] != null) pts.push({t: Date.parse(lv.at), v: +lv[m[0]], lo: lv[m[1]], hi: lv[m[2]], span: lv[m[1]] != null ? 24 : 0});
    return pts.sort((a, b) => b.t - a.t);
  }
  function holds(c, p, ctx, extra){
    const f = c && OPS[c.op]; if (!f || !c.key) return null;
    const pts = condPoints(p, ctx, c.key, extra); if (!pts.length) return null;
    const n = pts[0], ok = v => v == null || f(+v, c.value);
    if (!c.hours) return {ok: f(n.v, c.value), v: n.v, t: n.t};
    // the newest sensor summary covers the whole stretch by itself (24 h min/max); otherwise every reading in the stretch counts
    if (n.span >= c.hours && n.lo != null){ const all = ok(n.v) && ok(n.lo) && ok(n.hi); return {ok: all, no: !all, v: n.v, t: n.t}; }
    const from = n.t - c.hours * 36e5, win = pts.filter(x => x.t >= from);
    const all = win.every(x => ok(x.v));
    const covered = win.length >= 2 && win[win.length - 1].t <= n.t - c.hours * 18e5;
    return {ok: all && covered, no: !all, v: n.v, t: n.t};
  }
  const UNITS = {water: " °C", air: " °C", rh: " %", jar_rh: " %"};
  function condText(c){ const nm = NAMES[c.key] || c.key, u = UNITS[c.key] || "", op = {"<": "<", "<=": "≤", ">": ">", ">=": "≥"}[c.op];
    return (op ? nm + " " + op + " " + c.value + u : nm + (c.op === "in" ? " in " : " outside ") + c.value.join("–") + u) + (c.hours ? " for " + c.hours + " h" : ""); }
  const madeOn = t => (t.pin && t.pin.at) || (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id || "") || [])[1] || null;
  function condCloses(p, ctx, extra){
    const out = [];
    for (const t of (ctx.tasks || []).filter(t => t.run === p.id && t.status === "open" && (t.until || t.when))){
      if (t.until){ const h = holds(t.until, p, ctx, extra);
        if (h && h.ok){ out.push({id: t.id, at: new Date(h.t).toISOString(), done: true, why: "\"" + t.title + "\" closed by your log: " + condText(t.until) + " (now " + h.v + (UNITS[t.until.key] || "") + ")."}); continue; } }
      if (t.when){ const h = holds(t.when, p, ctx, extra), m = madeOn(t);
        if (h && !h.ok && (!t.when.hours || h.no) && (!m || new Date(h.t).toISOString().slice(0, 10) >= m))
          out.push({id: t.id, at: new Date(h.t).toISOString(), skipped: true, why: "\"" + t.title + "\" not needed any more: " + (NAMES[t.when.key] || t.when.key) + " " + h.v + (UNITS[t.when.key] || "") + " (needed while " + condText(t.when) + ")."}); }
    }
    return out;
  }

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
      if (ctx.premix && (ctx.premix.cur || ctx.premix.planned)){ why.push(reason.replace(/\.$/, "") + "; the next premix carries it (" + (ctx.premix.next ? "EC ~" + ctx.premix.next.ec : "stronger") + ")"); return; }   // v95
      if (feed){ if (!feed.due || feed.due > when){ moves.push({id: feed.id, due: when, why: reason + " \"" + feed.title + "\" moved to " + (when === T ? "today" : "tomorrow") + "."}); why.push(reason); } }
      else if (!openSoon(ctx, p, FEED, 2)){
        const aim = Math.round(hi * 10) / 10;
        out.push(task(p, "feed-" + T, when, "Feed to EC " + aim.toFixed(1), "EC " + ec + " is below " + lo + "–" + hi + ". " + dose(ec, aim) + " Skip if leaf tips are burnt" + (warm ? "; cool the water first" : "") + ".", "EC below target", {kind: "feed"}));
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
    if ((ec > hi + 0.4 || (ec > hi + 0.2 && (prevHigh || rising))) && !openSoon(ctx, p, /plain water/i, 1)){
      out.push(task(p, "ec-high-" + T, T, "Top off with plain water", "EC " + ec + " is above " + lo + "–" + hi + ". Top off with plain water, no nutrients (tank full: take some out first). Measure again tomorrow.", "After your log", {kind: "topoff"})); why.push("EC " + ec + " high"); }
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
  // a review's or an AI's date stops binding the app when nobody has confirmed it for 3 days; the grower's own always binds
  const stalePin = (t, T) => { const by = (t.pin && t.pin.by) || t.src, d = pinAt(t) || madeOn(t); return by !== "you" && !!d && diff(d.slice(0, 10), T) > 3; };
  const pinAt = t => (t.pin && t.pin.at) || t.moved || null;
  const restOf = (p, T) => { const r = p && p.rest; return r && r.until && r.until >= T && (!r.from || r.from <= T) ? r : null; };
  function paused(r, k){
    if (!r || !k) return false; const pz = r.pause || ["feed", "light", "stress"];
    return (k === "feed" || k === "topdress") ? pz.includes("feed") : k === "light" ? pz.includes("light") : k === "stress" ? pz.includes("stress") : false;
  }
  const TWIN = {feed: 7, light: 7, ph: 7, cool: 7, topoff: 7, topdress: 7, remeasure: 0};
  /* v68 the day's steps make sense together. MERGE: two actions due the same day that touch the same water become one step
     (hydro: top-off + feed = top off with nutrients; soil/coco: water + feed = water with nutrients). SUPERSEDE: a "wait and see"
     step goes when an action on the same value is due that day or earlier (mixing resets pH: measure after mixing instead).
     Add pairs here; maintain applies them to open steps, guard to new ones. */
  const MERGE = [["feed", "topoff"], ["feed", "water"]];
  const SUPERSEDE = {remeasure: ["feed", "topoff", "ph", "water"], ph: ["feed"]};   // v70: a pH fix joins the day's feed as "pH last"
  const SUPER_WHY = {remeasure: "today's feed or top-off changes the pH anyway; measure it after mixing instead.", ph: "pH goes last in today's feed (the feed step shows the pH Down)."};
  function mixTask(p, T, f, o){
    const k = kindOf(o), L = (/~?\s*([\d.,]+)\s*L\b/.exec(o.title || "") || [])[1];
    const sent = re => (re.exec(f.detail || "") || [""])[0];   // whole sentences (decimals like 7.5 don't end one)
    const dose = sent(/About .*?\)\.(?=\s|$)/) || sent(/About .*?\.(?=\s|$)/);
    const doseT = dose.replace(/ in ([\d.,]+) L →/, " for the whole $1 L tank →");
    const title = k === "topoff" ? "Top off" + (L ? " ~" + L + " L" : "") + " with nutrients" : "Water with nutrients";
    const detail = sent(/EC [\d.]+ is .*?\.(?=\s|$)/) + " " + (doseT ? doseT + " " : "") +
      (k === "topoff" ? "Stir the nutrients into the top-off water, then pour it in" + (/gauge/i.test(o.detail || o.title) ? " and note the gauge before and after" : "") + ". " : "Mix the nutrients into the watering can. ") +
      "Measure EC and pH after mixing: that is also today's pH check.";
    return task(p, "mix-" + T, T, title, detail.trim(), "Feed and " + (k === "topoff" ? "top-off" : "watering") + " due the same day", Object.assign({kind: "feed", mix: ["feed", k]}, Array.isArray(f.aim) ? {aim: f.aim} : {}));
  }
  /* v75 a hands-off step (a top-off test, a trip) once ticked holds the hand steps on the water until its `until` day */
  function holdOf(p, ctx){ const T = ctx.today;
    return (ctx.tasks || []).find(t => t.run === p.id && t.status === "done" && t.until && t.until >= T && t.doneAt && t.doneAt.slice(0, 10) <= T && (t.pause || HANDS_OFF.test(t.title || ""))) || null; }
  const HOLD_KINDS = ["feed", "topoff", "ph", "remeasure"];
  function guard(p, r, ctx){
    if (!r) return r; const T = ctx.today, rest = restOf(p, T), held = [], hold = holdOf(p, ctx);
    const gone = new Set((r.close || []).map(c => c.id));   // steps this result closes don't count as twins (v68 merges)
    const open = (ctx.tasks || []).filter(t => t.run === p.id && t.status === "open" && !gone.has(t.id));
    const tasks = [];
    for (const t of r.tasks || []){ const k = kindOf(t); if (k && !t.kind && TWIN[k] != null) t.kind = k;
      if (t.urgent){ tasks.push(t); continue; }
      if (hold && HOLD_KINDS.includes(k)){ held.push("\"" + t.title + "\" held: " + lc(hold.title) + " until " + hold.until.slice(5)); continue; }
      if (paused(rest, k)){ held.push("\"" + t.title + "\" held: resting until " + rest.until.slice(5) + (rest.reason ? " (" + rest.reason + ")" : "")); continue; }
      if (TWIN[k] != null && open.concat(tasks).some(o => o.id !== t.id && (kindOf(o) === k || (o.mix || []).includes(k)) && (!o.due || !t.due || Math.abs(diff(o.due, t.due)) <= TWIN[k]))){ held.push("\"" + t.title + "\" skipped: one is already planned"); continue; }
      // v68: a "wait and see" step loses to an action on the same value due the same day or earlier
      const acts = SUPERSEDE[k]; if (acts && t.due && open.concat(tasks).some(o => o.id !== t.id && acts.includes(kindOf(o)) && o.due && o.due <= t.due)){ held.push("\"" + t.title + "\" skipped: " + SUPER_WHY[k]); continue; }
      tasks.push(t); }
    const moves = [];
    for (const m of r.moves || []){ const t = open.find(x => x.id === m.id); if (!t) continue;
      if (pinned(t) && !m.rest && !stalePin(t, T)){ held.push("\"" + t.title + "\" keeps its date (" + (t.due || "").slice(5) + ", set by " + ((t.pin && t.pin.by) || t.src || "the plan") + ")"); continue; }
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
    const replaced = [];
    /* an urgent step for today: what to do now, in the step itself. One open per topic (re); it replaces the app's ordinary
       step on the same topic. perLog: a new bad reading after a done step asks again (day averages and peaks don't). */
    const urgent = (key, re, title, detail, extra, perLog) => {
      const open = ctx.tasks.filter(t => t.run === p.id && t.status === "open" && re.test(t.title)); if (open.some(t => t.urgent)) return;
      const gen = "urgent-" + key + "-" + T + (perLog && log.id && !/^bridge-/.test(log.id) ? "-" + log.id : ""); if (has(ctx, p, gen)) return;
      open.filter(t => t.src === "app" && !pinned(t)).forEach(t => replaced.push({id: t.id, skipped: true, why: "\"" + t.title + "\" replaced by \"" + title + "\"."}));
      out.push(task(p, gen, T, title, detail, "Urgent, from your readings", Object.assign({urgent: true}, extra))); why.push(lc(title)); };
    const sn = log.sensor || {};
    if (ph === "cure" || ph === "done"){
      const rh = log.jar_rh;
      if (rh != null){
        const prev = ctx.logs.filter(l => l.run === p.id && l.id !== log.id && l.jar_rh != null).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
        if (rh >= 65 && prev && prev.jar_rh >= 65) urgent("jar", /burp longer/i, "Burp longer: jars open for a few hours", "Jar RH has stayed at 65 % or more (" + prev.jar_rh + " → " + rh + " %, aim 58–63). Mould can start there. Take the humidity pack out and leave the jars open a few hours, then close them and read again once it has settled. Smell and look: ammonia or sour means still too wet; grey fuzz or brown mush = take that bud out and bin it.", {when: {key: "jar_rh", op: ">", value: 63}}, true);
        else if (rh > 63 && !openSoon(ctx, p, /burp longer/i, 1)){ out.push(task(p, "cure-moist-" + T, T, "Burp longer", "Jar RH is " + rh + " %, above 58–63 %. Leave the jars open 20–30 minutes today.", "After your log", {when: {key: "jar_rh", op: ">", value: 63}})); why.push("jar RH " + rh + " %"); }
        const js = slope(series(ctx, p, "jar_rh", log, 96));
        if (rh <= 63 && rh >= 61 && js != null && js >= 0.5 && !openSoon(ctx, p, /burp longer/i, 1)){ out.push(task(p, "cure-rising-" + T, T, "Burp longer", "Jar RH is climbing ~" + js.toFixed(1) + " %/day (now " + rh + " %). Leave the jars open 20–30 minutes.", "Jar RH trend")); why.push("jar RH rising"); }
        if (rh < 55 && !openSoon(ctx, p, /humidity pack/i, 3)){ out.push(task(p, "cure-dry-" + T, T, "Add a humidity pack", "Jar RH is " + rh + " %, below 58 %. Add a 62 % pack and keep the jars closed.", "After your log")); why.push("jar RH " + rh + " %"); }
      }
    }
    const dryRh = sn.havg != null ? sn.havg : log.rh;   // the sensor's day average, or a value typed in
    if (ph === "dry" && dryRh != null){
      if (dryRh > 65) urgent("dry", /drying humidity/i, "Lower the drying humidity", "The drying space " + (sn.havg != null ? "averaged " + dryRh + " % RH over the last day" : "is at " + dryRh + " % RH") + " (aim 55–62). Mould risk. Get the moist air out: vent or exhaust up, or a dehumidifier, until it reads under 62. Hang the buds so they don't touch. Open the densest bud: grey fuzz or brown mush inside = cut it out with a margin and bin it.", {howto: "budrot", until: {key: "rh", op: "<=", value: 62, hours: 24}});
      else if (dryRh < 50 && !openSoon(ctx, p, /slow the dry/i, 2)){ out.push(task(p, "dry-fast-" + T, T, "Slow the dry", "RH " + (sn.havg != null ? "averaged " : "is ") + dryRh + " %, below 55 %. Raise the humidity or close the vent a bit, or the buds dry too fast.", "After your log", {until: {key: "rh", op: ">=", value: 55, hours: 24}})); why.push("dry RH " + dryRh + " %"); }
    }
    if (ph === "grow" || ph === "bloom"){
      const tg = p.targets || {}, hydro = (p.medium || "hydro") === "hydro";
      // roots and warm water: knowledge/pages.json "dwc-root-health" (sources there)
      if (hydro && log.water != null && log.water > 25) urgent("water", /cool the water/i, "Cool the water now", "Water at " + log.water + " °C (aim 18–23). Warm water holds less oxygen, and root rot gets much more likely. Fresh ice packs in the water bath or the tray, lid shut, air pump running nonstop. Look at the roots: white and firm is fine; brown, soft or slimy = change the water too and gently trim the dead ones. Cool first, feed after. Measure again in a few hours.", {kind: "cool", when: {key: "water", op: ">", value: 23}}, true);
      else if (hydro && log.water != null && log.water > 23.5 && warmTwice(p, log, ctx) && !openSoon(ctx, p, /cool the water/i, 1)){
        out.push(task(p, "water-warm-" + T, T, "Cool the water", "Water at " + log.water + " °C, above 23. Fresh ice packs in the water bath or the tray, lid shut, check again in a few hours.", "After your log", {kind: "cool", when: {key: "water", op: ">", value: 23}})); why.push("water " + log.water + " °C"); }
      // far off = 0.4 beyond the medium's range (hydro and coco 5.8–6.2, soil 6.2–6.8)
      const soil = !hydro && p.medium !== "coco", phT = tg.ph || (soil ? [6.2, 6.8] : [5.8, 6.2]), far = soil ? [5.8, 7.2] : [5.4, 6.6];
      const phFar = log.ph != null && (log.ph < far[0] || log.ph > far[1]);
      if (hydro && log.ph != null && (tg.ph || phFar)) phReact(p, log, ctx, phT, out, why, phFar ? urgent : null);
      else if (phFar) urgent("ph", /ph of the water/i, "Fix the pH of the water you give", "pH " + log.ph + " is far outside " + phT[0] + "–" + phT[1] + ". Measure once more with a rinsed, calibrated meter. Bring the next can to " + phT[0] + "–" + phT[1] + " before it goes in: a few drops of pH " + (log.ph > phT[1] ? "Down" : "Up") + ", stir, wait 10–15 minutes, measure again.", {kind: "ph", howto: "ph", when: {key: "ph", op: "out", value: phT}}, true);
      const peak = Math.max(sn.tmax != null ? sn.tmax : -99, log.air != null ? log.air : -99);
      if (peak > 30) urgent("air", /cool the space|shade the plant/i, (p.where || "indoor") === "outdoor" ? "Shade the plant and check its water" : "Cool the space now", "Air reached " + peak + " °C. " + ((p.where || "indoor") === "outdoor" ? "Shade the pot, water in the morning if it feels light, and check it again at mid-afternoon."
        : "Move the hot air out (exhaust and fan up), and dim the lamp or raise it a little until it stays under 30.") + (hydro ? " Measure the water too, it warms with the air." : " Lift the pot: it dries faster in the heat.") + " Pale or curling tops mean too much light and heat.", {kind: "air", until: {key: "air", op: "<=", value: 30, hours: 24}});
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
      const G = (ctx.logs || []).filter(l => l.run === p.id && l.gauge != null).map(l => +l.gauge), top = +((p.setup || {}).gaugeFull) || Math.max(6, ...G);
      if (+log.gauge <= top * 0.5 && !openSoon(ctx, p, /plain water|top off|top-?off/i, 1)){
        const gr = window.Feed && window.Feed.gaugeRate ? window.Feed.gaugeRate(ctx.logs || [], p, "gauge") : null, need = gr ? Math.round((top - log.gauge) * gr.lPer * 10) / 10 : null;
        out.push(task(p, "topoff-" + T, T, "Top off" + (need ? " ~" + need + " L" : "") + " (gauge at " + log.gauge + ")", "The water is at " + log.gauge + " of " + top + " marks. Top off with your top-off water" + (need ? " (about " + need + " L, 1 mark ≈ " + gr.lPer + " L)" : "") + " and note the gauge before and after.", "Water gauge low", {kind: "topoff"}));
        why.push("water low (gauge " + log.gauge + ")"); } }
    /* v71 a problem check that comes back by itself (task.again = {if: regex text, add: {title, detail}, check: days}):
       a log on or after the check's day whose note matches `if` (and doesn't say "no …"/"gone"/"clean") adds the fix
       for today and the same check again in `check` days. Used for mould/pests/algae; any review or chat can set it. */
    for (const t of (ctx.tasks || []).filter(t => t.run === p.id && t.again && t.again.if && t.due && (log.date || T) >= t.due && (t.status === "open" || (t.doneAt || "").slice(0, 10) >= add(log.date || T, -1)))){
      let re; try { re = new RegExp(t.again.if, "i"); } catch(e){ continue; }
      const n = String(log.note || ""), hit = n.split(/[.!?\n]+/).some(x => re.test(x) && !/\b(no|none|not|gone|clean|without)\b/i.test(x)); if (!hit) continue;
      const g = "again-" + (t.gen || t.id) + "-" + (log.date || T);
      if (t.again.add && !has(ctx, p, g)) out.push(task(p, g, T, t.again.add.title, t.again.add.detail || "", "Came back (" + (log.date || T).slice(5) + ")", {urgent: true}));
      const d = add(log.date || T, t.again.check || 2), g2 = "again-check-" + (t.gen || t.id) + "-" + d;
      if (!has(ctx, p, g2)) out.push(task(p, g2, d, t.title, t.detail || "", "Recheck after the fix", {again: t.again}));
      why.push(lc(t.title) + ": came back"); }
    // v65: tasks with a condition (when/until) re-checked against this log; every task made here remembers the log
    const close = condCloses(p, ctx, log); replaced.forEach(c => { if (!close.some(x => x.id === c.id)) close.push(c); });
    if (log.id && !/^bridge-/.test(log.id)) out.forEach(t => { t.from = log.id; });
    return guard(p, {tasks: out, moves, why, close}, ctx);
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
  function phReact(p, log, ctx, tg, out, why, urgent){   // urgent = afterLog's, given when the reading is far off
    const T = ctx.today, acts = log.actions || [];
    const again = reason => urgent("ph-again", /re-?measure ph/i, "Re-measure pH in an hour", "pH " + log.ph + " is far outside " + tg[0] + "–" + tg[1] + ", " + reason + ". Let it mix and settle, then measure again before adding more.", {kind: "remeasure", after: log.at || null}, true);
    if (acts.includes("pH adjusted") || log.phfix){ if (urgent) again("and you just corrected it"); return; }
    const lr = phLearn(p, ctx, tg), ph = +log.ph, lo = tg[0], hi = tg[1], side = ph < lo ? -1 : ph > hi ? 1 : 0;
    const prev = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.ph != null && (l.at || "") < (log.at || "~")).sort((a, b) => (b.at || "").localeCompare(a.at || ""))[0];
    const sameSide = prev && Date.parse(log.at || 0) - Date.parse(prev.at || 0) <= 24 * 36e5 && !(prev.actions || []).includes("pH adjusted") && !prev.phfix && (side < 0 ? prev.ph < lo : prev.ph > hi);
    // the trend only counts readings since the last correction, feed or water change (a slope across pH Down means nothing)
    const reset = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.at && l.at < (log.at || "~") && ((l.actions || []).some(a => /ph adjusted|water change|fed|topped off/i.test(a)) || l.phfix)).map(l => Date.parse(l.at)).sort((a, b) => a - b).pop() || 0;
    const ps = slope(series(ctx, p, "ph", log, 48).filter(x => x.t > reset)), away = ps != null && Math.abs(ps) >= 0.15 && Math.sign(ps) === side;
    const mid = Math.round((lo + hi) / 2 * 10) / 10, water = lr.unbuf ? "unbuffered (distilled/RO) water" : "your water";
    const doseFor = () => { const f = ctx.phDose ? ctx.phDose(ph, mid) : (window.Feed && window.Feed.phSuggest ? window.Feed.phSuggest(p, ctx.logs || [], {from: ph, to: mid}) : null);
      const t = f ? (f.text || f) : "A few drops at a time, stir, wait 10–15 minutes, measure again.";
      return lr.unbuf ? t + " In unbuffered water dilute pH Up/Down about 1:10 in distilled or RO water first and start with half: it overshoots easily." : t; };
    // an overshoot: within 6 h of a correction, on the far side of it (pH Down → too low), settles by itself
    const fix = (ctx.logs || []).filter(l => l.run === p.id && l.id !== log.id && l.at && l.at <= (log.at || "~") && Date.parse(log.at || 0) - Date.parse(l.at) <= 6 * 36e5 && ((l.actions || []).includes("pH adjusted") || l.phfix)).pop();
    const fixDir = fix && fix.phfix ? (+(fix.phfix.up || 0) ? 1 : -1) : fix && fix.ph != null && prev && prev.ph != null ? 0 : 0;
    const overshoot = !!fix && side && (fixDir ? fixDir === side : true);
    /* v80: low within 12 h of a mix, in a tank where that came back by itself before: time first, no pH Up. Far off stays
       urgent and is measured again soon; after those 12 h the normal steps apply, so a low pH is never waved through for days. */
    const isMix = l => !!(l.feed || +l.top_l > 0 || (l.actions || []).some(a => /fed|topped off|water change/i.test(a)));
    const mixed = side < 0 && (isMix(log) || (ctx.logs || []).some(l => l.run === p.id && l.at && l.at < (log.at || "~") && isMix(l) && Date.parse(log.at || 0) - Date.parse(l.at) <= 12 * 36e5));
    const bk = mixed && window.Feed && window.Feed.phBack ? window.Feed.phBack(ctx.logs || [], p, lo) : null;
    if (bk && bk.back / bk.n >= 0.75){ const seen = "In this tank a low pH after a mix came back by itself " + bk.back + " of " + bk.n + " times within a day, by about +" + bk.rise;
      if (urgent){ again("soon after a mix. " + seen); return; }
      if (!openSoon(ctx, p, /re-?measure ph/i, 1)) out.push(task(p, "remeasure-" + T, T, "Re-measure pH tonight", "pH " + ph + " soon after a mix. " + seen + ". Add nothing now; measure again tonight or tomorrow morning.", "Low after a mix", {kind: "remeasure", after: log.at || null})); why.push("pH " + ph + ": usually comes back by itself"); return; }
    if (side && urgent && !overshoot){
      urgent("ph", /adjust ph/i, "Adjust pH now", "pH " + ph + " is far outside " + lo + "–" + hi + ". Measure once more with a rinsed, calibrated meter. If it's still off, aim for ~" + mid + " in steps: half the amount first, stir, wait 10–15 minutes, measure, then the rest. " + doseFor(), {kind: "ph", when: {key: "ph", op: "out", value: [lo, hi]}}, true); return; }
    if (side && urgent){ again("right after a correction: probably an overshoot"); return; }
    if (side){
      const d = side < 0 ? lo - ph : ph - hi, confirmed = (sameSide || away) && !overshoot;
      if ((d <= lr.band || (overshoot && d <= 0.6)) && !(confirmed && d > 0.15)){
        if (!openSoon(ctx, p, /re-?measure ph|adjust ph/i, 1)){
          out.push(task(p, "remeasure-" + T, T, "Re-measure pH tonight", (overshoot ? "pH " + ph + " right after your correction: an overshoot that usually settles within a few hours. " : "pH " + ph + " is just " + (side < 0 ? "under" : "over") + " " + lo + "–" + hi + ". ") + "In " + water + " pH swings and usually drifts back by itself" + (lr.n ? " (yours came back " + lr.back + " of " + lr.n + " times)" : "") + ". Measure again tonight before adding anything.", "Small pH swing", {kind: "remeasure", after: log.at || null}));
          why.push("pH " + ph + ": will likely drift back"); }
        return; }
      if (!openSoon(ctx, p, /adjust ph/i, 1)){
        out.push(task(p, "ph-" + T, T, "Adjust pH", "pH " + ph + " is outside " + lo + "–" + hi + (confirmed ? " and stayed there" : "") + ". Aim for ~" + mid + ". " + doseFor(), "After your log", {kind: "ph", when: {key: "ph", op: "out", value: [lo, hi]}})); why.push("pH " + ph); }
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
    const cl = ((r && r.close) || []).map(c => (ctx.tasks.find(x => x.id === c.id) || {}).title).filter(Boolean);
    if (cl.length) parts.push("closed by your log: " + cl.map(lc).join(", "));
    if (changed.length) parts.push(changed.join(", "));
    else if (!cl.length){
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
  const ROUTINE = /^(check|dry-check|germ-check|cure-burp)-\d{4}/;
  function maintain(p, ctx){
    const T = ctx.today, moves = [], close = [], tasks = [], open = ctx.tasks.filter(t => t.run === p.id && t.status === "open");
    const logs = ctx.logs.filter(l => l.run === p.id).sort((a, b) => (b.at || "").localeCompare(a.at || ""));
    const substantial = l => (l.photos || []).length || ["ph", "ec", "water", "jar_rh", "weight", "height", "res_ec", "water_l", "res_l"].some(k => l[k] != null);
    // checks done by logs (v66: only a log on or after the due day; the evening before shapes the check, see app checkHint).
    // A check after a step (not "Check: …") is about the plant: it needs a photo or a note, values alone don't do it.
    // Routine checks keep their wording in step with the grower's setup (ctx.check: e.g. no "sensor file" once readings come in by themselves).
    const edits = [];
    for (const t of open.filter(t => /^check\b/i.test(t.title) && t.due && t.due <= T)){
      const look = !/^check:/i.test(t.title) && !/^dry-check-/.test(t.gen || "");
      const l = logs.find(l => (look ? (l.photos || []).length || (l.note || "").trim() : substantial(l)) && l.date >= t.due && l.date <= T);
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done by your log (" + l.date.slice(5) + ")."});
      else if (t.gen && !ROUTINE.test(t.gen) && t.due < add(T, -1) && open.some(x => x !== t && /^check\b/i.test(x.title) && x.due && x.due >= T)) close.push({id: t.id, skipped: true, why: "Skipped check from " + t.due.slice(5) + " closed; a newer one is planned."});
    }
    // a daily or routine step nobody ticked gives way to the newer one, so they never pile up; a "Burped" log does the burp
    for (const t of open.filter(t => ROUTINE.test(t.gen || "") && t.due && t.due <= T && !close.some(c => c.id === t.id))){ const fam = ROUTINE.exec(t.gen)[1];
      const l = fam === "cure-burp" && logs.find(l => l.date >= t.due && l.date <= T && (l.actions || []).includes("Burped"));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done by your log (" + l.date.slice(5) + ")."});
      else if (t.due < T && open.some(x => x !== t && (ROUTINE.exec(x.gen || "") || [])[1] === fam && x.due > t.due && x.due <= T)) close.push({id: t.id, skipped: true, why: "\"" + t.title + "\" from " + t.due.slice(5) + " closed; there is a newer one."}); }
    // the app's old "Check in with …" steps (before v78) close by themselves: urgent steps now say what to do
    for (const t of open.filter(t => /^checkin-/.test(t.gen || "") && t.due && t.due < add(T, -1))) close.push({id: t.id, skipped: true, why: "\"" + t.title + "\" from " + t.due.slice(5) + " closed; no answer needed."});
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
        // v72: a pH fix counts by the chip, the pH Up/Down box, or a note that says it ("added 8 drops of pH down")
        const chipped = chip && logs.find(l => l.date >= made && ((l.actions || []).includes(chip) || (k === "ph" && (l.phfix || /\bph\s*-?\s*(down|up|minus|plus)\b/i.test(window.Steps && Steps.doneText ? Steps.doneText(l.note) : (l.note || ""))))));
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
    for (const t of open.filter(t => kindOf(t) === "shelf" && (t.products || []).length)){
      const l = logs.find(l => l.at && l.date >= add(t.due, -1) && l.feed && l.feed.ml && t.products.every(n => Object.keys(l.feed.ml).some(k => k.toLowerCase() === n.toLowerCase() && +l.feed.ml[k] > 0)));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: in your feed (" + l.date.slice(5) + ")."}); }
    for (const t of open.filter(t => !Array.isArray(t.aim) && kindOf(t) === "feed" && (!pinned(t) || t.mix))){ const made = (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id) || [])[1] || t.due;
      const l = logs.find(l => l.at && l.date >= made && ((l.feed && l.feed.ml && Object.keys(l.feed.ml).length) || (l.actions || []).includes("Fed") || (t.mix && (+l.top_l > 0 || (l.actions || []).some(a => /topped off|watered/i.test(a))))));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: you " + (t.mix ? "logged it" : "fed") + " (" + l.date.slice(5) + ")."}); }
    // v64: a top-off step closes with the next top-off logged on or after its day
    for (const t of open.filter(t => kindOf(t) === "topoff" && !pinned(t))){ const made = (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id) || [])[1] || t.due;
      const l = logs.find(l => l.at && l.date >= made && (+l.top_l > 0 || (l.actions || []).includes("Topped off")));
      if (l) close.push({id: t.id, at: l.at, why: "\"" + t.title + "\" done: topped off (" + l.date.slice(5) + ")."}); }
    // v64: a PPFD log at or above an open light step's aim (or the PPFD in its title) closes it
    for (const t of open.filter(t => kindOf(t) === "light")){ const aim = t.aim || +((/~?(\d{3})\s*PPFD/i.exec(t.title) || [])[1] || 0); if (!aim) continue;
      const l = logs.find(l => l.ppfd != null && l.at && +l.ppfd >= aim - 20);
      if (l) close.push({id: t.id, at: l.at, done: true, why: "\"" + t.title + "\" done: you logged " + l.ppfd + " PPFD (" + l.date.slice(5) + ")."}); }
    // v63 twins: an app-made step closes when a pinned step of the same kind is open within ±7 days (the plan wins)
    for (const t of open.filter(t => !pinned(t) && !t.urgent && t.src === "app" && TWIN[kindOf(t)])){ const k = kindOf(t);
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
    /* v71 (Dec 15, plant-chat request 9): steps that know about each other.
       ABSORB: a reset (water change, flush, repot, re-amend) due today or logged in the last day takes over the small
       feed / top-off / pH / re-measure steps due the same or the next day: the fresh mix replaces them.
       UNSTACK: a light or feed-ramp step on the day of a big step moves a day, with a line saying why.
       ANSWERED: a "Check in with your AI" closes once the AI, the review or the plant chat answered after it was made. */
    { const RESET = /water change|\bflush\b|fresh (mix|water|tank)|\brepot|transplant|re-?amend/i, small = ["feed", "topoff", "ph", "remeasure"];
      const resetDays = open.filter(t => RESET.test(t.title) && t.due).map(t => t.due < T ? T : t.due)
        .concat(logs.filter(l => (l.actions || []).some(a => /water change|flush|transplant/i.test(a)) && diff(l.date, T) <= 1).map(l => l.date));
      for (const t of open.filter(t => small.includes(kindOf(t)) && !t.urgent && !t.mix && t.due && !(t.pin && t.pin.by === "you") && !(t.src === "chat" || (t.pin && t.pin.by === "chat"))))
        for (const d of resetDays) if (diff(d, t.due) >= 0 && diff(d, t.due) <= 1 && !close.some(c => c.id === t.id)){
          close.push({id: t.id, at: new Date().toISOString(), skipped: true, why: "\"" + t.title + "\" absorbed by the water change on " + d.slice(5) + ": the fresh mix replaces it."}); break; }
      const bigDays = new Set(open.filter(t => t.due && (t.size === "big" || kindOf(t) === "stress")).map(t => t.due < T ? T : t.due)
        .concat(logs.filter(l => l.date === T && (l.actions || []).some(a => /water change|transplant|trimmed|trained|bloom started/i.test(a))).map(l => l.date)));
      for (const t of open.filter(t => (kindOf(t) === "light" || Array.isArray(t.aim)) && t.due && !(t.pin && t.pin.by === "you"))){
        const d = (moves.find(m => m.id === t.id) || {}).due || t.due; if (!bigDays.has(d < T ? T : d)) continue;
        let nd = add(d < T ? T : d, 1); while (bigDays.has(nd)) nd = add(nd, 1);
        const m = moves.find(m => m.id === t.id), why = "\"" + t.title + "\" moved to " + nd.slice(5) + ": one big change a day.";
        if (m){ m.due = nd; m.why = why; } else moves.push({id: t.id, due: nd, why, rest: true}); }
      for (const t of open.filter(t => kindOf(t) === "checkin")){ const made = (/(\d{4}-\d{2}-\d{2})/.exec(t.gen || t.id) || [])[1] || t.due || T;
        const l = logs.find(l => l.date >= made && (l.source === "chat" || (l.replies || []).some(r => ["review", "ai", "chat"].includes(r.src) && (r.at || "").slice(0, 10) >= made)));
        if (l) close.push({id: t.id, at: new Date().toISOString(), skipped: true, why: "\"" + t.title + "\" closed: answered on " + l.date.slice(5) + "."}); } }
    { const hold = holdOf(p, ctx); if (hold) for (const t of open.filter(t => HOLD_KINDS.includes(kindOf(t)) && !t.urgent && !pinned(t) && !close.some(c => c.id === t.id)))
        close.push({id: t.id, at: new Date().toISOString(), skipped: true, why: "\"" + t.title + "\" held: " + lc(hold.title) + " runs until " + hold.until.slice(5) + "."}); }
    /* v95 premix: the nutrients come with every pour, so the app's own feed steps give way; one step says when to mix the
       next premix (a day before the current one runs out) and what goes in, moving step by step toward the plan's EC */
    { const pm = ctx.premix; if (pm && (ctx.phase === "grow" || ctx.phase === "bloom")){
      if (pm.cur || pm.planned) for (const t of open.filter(t => kindOf(t) === "feed" && t.kind !== "shelf" && t.kind !== "premix" && !pinned(t) && !close.some(c => c.id === t.id)))
        close.push({id: t.id, skipped: true, at: new Date().toISOString(), why: "\"" + t.title + "\" not needed: " + (pm.cur ? "the nutrients come with every pour from the premix; " : "you work from premixes; ") + "the next premix carries the change" + (pm.next ? " (EC ~" + pm.next.ec + (pm.mixOn ? ", " + pm.mixOn.slice(5) : "") + ")" : "") + "."});
      const ex = open.filter(t => /^premix-next-/.test(t.gen || ""));
      for (const t of ex) if (pm.cur && pm.cur.id !== t.batch) close.push({id: t.id, at: pm.cur.at, why: "\"" + t.title + "\" done: you mixed a premix (" + pm.cur.date.slice(5) + ")."});
      const live = ex.filter(t => !(pm.cur && pm.cur.id !== t.batch)), n = pm.next;
      if (n && pm.mixOn){ const due = pm.mixOn < T ? T : pm.mixOn, title = "Mix the next premix: " + n.vol + ", EC ~" + n.ec, lines = [n.short.replace(/^[\d.]+ L · /, "").replace(/ → EC ~[\d.]+$/, ""), n.why],
          detail = (pm.cur ? "The premix has ~" + pm.left + " L left" + (pm.lastsDays != null ? ", about " + pm.lastsDays + " days" : "") + ". " : "The last premix is used up. ") + "Mix " + n.l + " L of your water with: " + n.short + ". Shake, measure EC and pH, and log it with \"Mixed a premix\". " + n.why;
        if (!live.length) tasks.push(task(p, "premix-next-" + T, due, title, detail, pm.cur ? "Premix runs low" : "Premix used up", {kind: "premix", lines, batch: pm.cur ? pm.cur.id : null}));
        else { const t = live[0]; if (!pinned(t) && (t.title !== title || t.detail !== detail || JSON.stringify(t.lines || []) !== JSON.stringify(lines))) edits.push({id: t.id, title, detail, lines});
          if (!pinned(t) && t.due !== due) moves.push({id: t.id, due, why: "the premix lasts " + (pm.lastsDays != null ? "about " + pm.lastsDays + " more days" : "until then") + "."}); } } } }
    // hydro EC ramp
    const hydro = (p.medium || "hydro") === "hydro", tg = (p.targets || {}).ec;
    if (hydro && tg && (ctx.phase === "grow" || ctx.phase === "bloom") && !open.some(t => kindOf(t) === "feed") && !(ctx.premix && (ctx.premix.cur || ctx.premix.planned))){
      const lastEc = logs.find(l => l.ec != null), lastW = logs.find(l => l.water != null);
      const burnt = logs.some(l => diff(l.date, T) <= 4 && /tip|burn|claw|crisp/i.test(l.note || ""));
      const fedAt = ctx.tasks.filter(t => t.run === p.id && t.status === "done" && FEED.test(t.title) && t.doneAt).map(t => t.doneAt.slice(0, 10)).sort().pop();
      const since = fedAt ? diff(fedAt, T) : (p.sprout ? diff(p.sprout, T) - 10 : 0);
      const ceil = ctx.phase === "bloom" ? 1.6 : 1.2;
      if (lastEc && diff(lastEc.date, T) <= 2 && lastEc.ec >= (tg[0] + tg[1]) / 2 - 0.02 && lastEc.ec <= tg[1] && (!lastW || lastW.water <= 23) && !burnt && since >= 4 && tg[1] < ceil){
        const aim = [Math.round((tg[0] + 0.2) * 10) / 10, Math.round(Math.min(ceil, tg[1] + 0.2) * 10) / 10];
        tasks.push(task(p, "ramp-" + T, add(T, 1), "Feed step to EC " + aim[0] + "–" + aim[1], "EC has held in " + tg[0] + "–" + tg[1] + " and the last step was " + since + " days ago. " + doseText(p, lastEc.ec, Math.round((aim[0] + aim[1]) / 2 * 100) / 100, ctx) + " Aim for the middle, not the top. Ticking it done moves the EC target to " + aim[0] + "–" + aim[1] + ".", "Leaf tips clean, water ≤ 23 °C", {aim, kind: "feed"}));
      }
    }
    // burps the jars don't need: steady (58–63 %) after cure day 5 → every 3 days; running dry → none
    if (ctx.phase === "cure" && ctx.phaseStart){ const js = jarState(p, ctx);
      if (js) for (const t of open.filter(t => /^cure-burp-\d{4}-\d{2}-\d{2}$/.test(t.gen || "") && t.due && t.due >= T)){
        const cd = diff(ctx.phaseStart, t.due); if (cd < 14 && !burpDay(cd, js))
          close.push({id: t.id, skipped: true, why: "Burp on " + t.due.slice(5) + " dropped: jars " + (js.dry ? "are drying out (" + Math.round(js.lo) + " %), keep them closed" : "steady at " + Math.round(js.lo) + "–" + Math.round(js.hi) + " %, every 3 days is enough") + " (" + js.src + ")."}); } }
    const ck = ctx.check || {}; if (ck.title)
      for (const t of open.filter(t => /^check-/.test(t.gen || "") && t.src === "app" && !pinned(t) && (t.title !== ck.title || (ck.detail && t.detail !== ck.detail)))) edits.push({id: t.id, title: ck.title, detail: ck.detail || t.detail});
    // v68 the day's steps together: merge same-day actions on the same water, drop wait-and-see steps an action overtakes
    { const now = new Date().toISOString(), live = () => open.filter(t => !close.some(c => c.id === t.id));
      for (const [a, b] of MERGE){ const due = t => t.due && t.due <= T && !t.mix, ta = live().find(t => kindOf(t) === a && due(t)), tb = live().find(t => kindOf(t) === b && due(t));
        if (!ta || !tb || ta.urgent || tb.urgent || tasks.some(t => t.mix)) continue;
        const m = mixTask(p, T, ta, tb); if (has(ctx, p, m.gen)) continue;
        const pn = ta.pin || tb.pin || (pinned(ta) || pinned(tb) ? {by: "plan", at: T} : null); if (pn) m.pin = pn;   // merging keeps the day, so a pin carries over
        tasks.push(m);
        for (const t of [ta, tb]) close.push({id: t.id, at: now, skipped: true, why: "\"" + t.title + "\" merged into \"" + m.title + "\": both were due today."}); }
      const acts = live().concat(tasks);
      for (const t of live().filter(t => SUPERSEDE[kindOf(t)] && !t.urgent && !pinned(t))){ const ks = SUPERSEDE[kindOf(t)];
        if (acts.some(o => o.id !== t.id && (ks.includes(kindOf(o)) || (o.mix || []).some(x => ks.includes(x))) && o.due && t.due && o.due <= t.due))
          close.push({id: t.id, at: now, skipped: true, why: "\"" + t.title + "\" dropped: " + SUPER_WHY[kindOf(t)]}); } }
    // v65 conditions (when/until) on any open task, review-made ones included
    for (const c of condCloses(p, ctx)) if (!close.some(x => x.id === c.id)) close.push(c);
    // v65 targets follow done steps: a light step done (ticked or reached by a PPFD log) moves targets.ppfd to its level
    // (ramp feeds already move targets.ec when ticked; a feed that reaches the aim does it here too)
    const targets = {};
    for (const t of (ctx.tasks || []).filter(t => t.run === p.id && (t.status === "done" ? t.auto !== "skipped" && t.doneAt && diff(t.doneAt.slice(0, 10), T) <= 14 : close.some(c => c.id === t.id && c.done))).sort((a, b) => (b.doneAt || "~").localeCompare(a.doneAt || "~"))){
      const g = targetFor(t, p); if (!g) continue; const k = Object.keys(g)[0]; if (k in targets) continue;
      if (k === "ec" && (tgs.ec || [])[0] >= g.ec[0]) continue; targets[k] = g[k]; }
    const seen = new Set(), uniq = close.filter(c => !seen.has(c.id) && seen.add(c.id));
    return guard(p, Object.assign({tasks, moves, close: uniq}, Object.keys(targets).length ? {targets} : {}, edits.length ? {edits} : {}), ctx);
  }
  /* v71 steps due together become one ordered session on Today (Dec 15): measure-what-is first, calibrate, clean,
     reset/refill/feed, pH, re-measure, light, the rest. why = one line per pair that explains the order. */
  const HANDS_OFF = /hands.?off|don'?t (feed|touch)|leave (it|her|him) alone/i;
  const RANK = [[HANDS_OFF, 8], [/^check:/i, 0], [/^mix the next premix/i, 3], [/^re-?check|^measure|re-?measure/i, 6], [/calibrat/i, 1], [/clean|mou?ld|spray|h2o2|peroxide|rinse|algae|slime/i, 2], [/water change|flush|fresh (mix|water)|repot|transplant|re-?amend/i, 3],
    [/feed|nutrient|top.?off|top up|water with|^water\b/i, 4], [/adjust ph|ph (up|down)/i, 5], [/re-?measure|recheck|measure/i, 6], [/light|ppfd|lamp/i, 7]];
  function rankOf(t){ for (const [re, r] of RANK) if (re.test(t.title || "")) return r; return /^check\b/i.test(t.title || "") ? 9 : 8; }
  function session(due){
    const act = (due || []).filter(t => t.status !== "done"); if (act.length < 2) return null;
    const order = act.slice().sort((a, b) => !!b.urgent - !!a.urgent || rankOf(a) - rankOf(b) || (a.order || 0) - (b.order || 0)), why = [], rk = order.map(rankOf);
    if (rk.includes(1) && rk.some(r => r >= 3 && r <= 6)) why.push("Calibrate first, so every reading after it can be trusted.");
    if (rk.includes(2) && (rk.some(r => r === 5 || r === 6) || order.some(t => /\bph\b/i.test(t.detail || "")))) why.push("Mould or dirt can move the pH too: clean before you judge it.");
    if (rk.includes(3) && rk.includes(7)) why.push("One big change a day: the light waits.");
    if (order.some(t => HANDS_OFF.test(t.title || "")) && rk.some(r => r >= 3 && r <= 6)) why.push("Do the feed and fixes first; the hands-off test starts after them.");
    return {order, why};
  }
  window.Rules = {session, rankOf, plan, afterLog, focus, isoWeek, ack, maintain, slope, guard, kindOf, pinned, restOf, mergeRest, phLearn, holds, condCloses, condText, targetFor, shapeOf, dayLength};
})();
