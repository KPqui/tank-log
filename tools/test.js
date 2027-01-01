/* Small checks for the app's own logic, no dependencies: node tools/test.js   (invented data only) */
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
global.window = global;
for (const f of ["ai", "feed", "rules", "branches", "steps", "outbox", "guest", "premix"]) vm.runInThisContext(fs.readFileSync(path.join(__dirname, "..", f + ".js"), "utf8"));
const T = "2030-05-20", day = n => { const d = new Date(T + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const plant = o => Object.assign({id: "p", kind: "photo", medium: "hydro", where: "indoor", sprout: day(-30), targets: {ph: [5.8, 6.2], ec: [0.8, 1.2], water: [18, 23]}, setup: {volume: 20}}, o);
const ctx = o => Object.assign({today: T, phase: "grow", phaseStart: day(-30), tasks: [], logs: []}, o);
const log = o => Object.assign({id: "l-1", run: "p", at: T + "T10:00:00Z", date: T, actions: []}, o);
const react = (l, p, c) => Rules.afterLog(p || plant(), log(l), ctx(c));
let n = 0; const test = (name, f) => { try { f(); n++; } catch(e){ console.error("FAIL " + name + "\n  " + e.message); process.exitCode = 1; } };
const urgent = (r, title, words) => { const t = r.tasks.find(t => t.urgent); assert(t, "no urgent step: " + JSON.stringify(r.tasks.map(t => t.title)));
  assert(title.test(t.title), t.title); assert(words.test(t.detail), t.detail); assert.equal(t.due, T); assert(!r.tasks.some(t => /claude|check in with/i.test(t.title))); return t; };

test("hot water says what to do today", () => urgent(react({water: 26}), /^Cool the water now/, /ice packs.*air pump.*roots/));
test("pH far too low / high", () => { urgent(react({ph: 5}), /^Adjust pH now/, /calibrated.*half the amount first.*pH Up/); urgent(react({ph: 7}), /^Adjust pH now/, /pH Down/); });
test("far-off pH that was just corrected is measured again, not dosed again", () => urgent(react({ph: 5, actions: ["pH adjusted"]}), /^Re-measure pH/, /before adding more/));
test("soil judges pH by its own range", () => { const p = plant({medium: "soil", targets: {ph: [6.2, 6.8]}});
  assert.equal(react({ph: 6.7}, p).tasks.length, 0); urgent(react({ph: 5.5}, p), /pH of the water/, /6\.2–6\.8/); });
test("hot air, from a sensor or typed in", () => { urgent(react({sensor: {tmax: 32, temp: 25}}), /^Cool the space/, /dim the lamp/); urgent(react({air: 32}), /^Cool the space/, /exhaust/);
  urgent(react({air: 33}, plant({where: "outdoor"})), /^Shade/, /water in the morning/); });
test("drying too humid, from a sensor or typed in", () => { const c = {phase: "dry", phaseStart: day(-3)}; for (const v of [{sensor: {havg: 70}}, {rh: 70}]) urgent(react(v, null, c), /drying humidity/, /grey fuzz/); });
test("urgent steps come first on Today", () => assert.equal(Rules.session([{title: "Check: values"}, {title: "Cool the water now", urgent: true}]).order[0].urgent, true));
test("jars too wet twice", () => urgent(react({jar_rh: 67}, null, {phase: "cure", phaseStart: day(-3), logs: [log({id: "l-0", at: day(-1) + "T10:00:00Z", date: day(-1), jar_rh: 66})]}), /^Burp longer/, /few hours.*ammonia/));
test("EC far above range acts on the first reading", () => assert(react({ec: 1.8}).tasks.some(t => /plain water/.test(t.title))));
test("every urgent case still speaks up next to an old open check-in", () => urgent(react({water: 26}, null, {tasks: [{id: "g-checkin-x", gen: "checkin-" + day(-9), run: "p", status: "open", due: day(-8), title: "Check in with Claude"}]}), /Cool/, /ice/));
test("a second bad reading after a ticked step asks again; the same log doesn't", () => { const a = urgent(react({water: 26}), /Cool/, /ice/), done = Object.assign({}, a, {status: "done"});
  assert(react({id: "l-2", water: 27}, null, {tasks: [done]}).tasks.length); assert(!react({water: 26}, null, {tasks: [done]}).tasks.length); });
test("an urgent pH step survives a feed due the same day, and closes when pH is back", () => { const t = urgent(react({ph: 5}), /Adjust/, /pH/), feed = {id: "f", run: "p", status: "open", due: T, title: "Feed to EC 1.2", kind: "feed", src: "app"};
  const bad = log({ph: 5}), m = logs => Rules.maintain(plant(), ctx({tasks: [t, feed], logs})).close.some(c => c.id === t.id);
  assert(!m([bad])); assert(m([log({id: "l-2", at: T + "T15:00:00Z", ph: 6}), bad])); });
test("old check-ins close by themselves", () => assert(Rules.maintain(plant(), ctx({tasks: [{id: "c", gen: "checkin-" + day(-3), run: "p", status: "open", due: day(-2), title: "Check in with Claude"}]})).close.length));
test("a review's feed date stops binding after 3 days, the grower's own doesn't", () => { const logs = [log({id: "l-0", at: day(-1) + "T10:00:00Z", date: day(-1), ec: 0.7})];
  const r = (by, ago) => react({ec: 0.6}, null, {logs, tasks: [{id: "f", run: "p", status: "open", due: day(5), title: "Feed step to EC 1.2", src: by, pin: {by, at: day(-ago)}}]}).moves.length;
  assert.equal(r("review", 1), 0); assert.equal(r("review", 5), 1); assert.equal(r("you", 5), 0); });
test("10 days with no review: steps every day they should come, none piling up", () => {
  const simulate = (phase, from, start, answer) => { const p = plant(phase === "bloom" ? {flip: start} : {}), tasks = [], logs = [], seen = [];
    for (let i = 0; i < 10; i++){ const t = day(from + i), c = () => ({today: t, phase, phaseStart: start, tasks, logs, check: Branch.check(p, null, false)});
      const run = () => { tasks.push(...Rules.plan(p, c())); for (const x of Rules.maintain(p, c()).close) Object.assign(tasks.find(y => y.id === x.id), {status: "done", auto: x.skipped ? "skipped" : "log"}); };
      run(); const due = tasks.filter(x => x.status === "open" && x.due <= t).map(x => x.title); seen.push(due);
      if (answer){ logs.unshift({id: "l" + i, run: "p", date: t, at: t + "T18:00:00Z", actions: [], ...answer}); run(); } }
    return seen; };
  const veg = simulate("grow", 0, day(-30), {ph: 6, water: 20}).map(d => d.filter(x => /^Check:/.test(x)).length);
  assert.deepEqual(veg, [1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  for (const [ph, re] of [["germ", /^Check the seed/], ["dry", /^Check the drying/], ["cure", /^Burp/], ["bloom", /^Check:/]])
    for (const ans of [null, {weight: 50, ph: 6}]) for (const d of simulate(ph, 0, day(-20 * (ph === "bloom")), ans)) assert.equal(d.filter(x => re.test(x)).length, 1, ph + ": " + d); });
test("outbox: changes made offline land on newer data, twice does no harm", () => {
  const base = [{id: "a", v: 1, w: 1}, {id: "b"}, {id: "c", status: "open"}], next = [{id: "a", v: 2}, {id: "c", status: "done"}, {id: "d", note: "new"}];
  const op = Outbox.diff(base, next), remote = [{id: "a", v: 1, w: 1, other: 5}, {id: "b"}, {id: "c", status: "open"}, {id: "z"}], once = Outbox.apply(remote, op);
  assert.deepEqual(once, [{id: "a", v: 2, other: 5}, {id: "c", status: "done"}, {id: "z"}, {id: "d", note: "new"}]); assert.deepEqual(Outbox.apply(once, op), once);
  assert.equal(Outbox.diff(base, base), null); assert.equal(Outbox.diff([], [{noid: 1}]), undefined);
  assert.deepEqual(Outbox.apply({x: 1, y: 2}, Outbox.diff({x: 1}, {x: 3})), {x: 3, y: 2}); assert.deepEqual(Outbox.apply(null, Outbox.diff(null, [{id: 1}])), [{id: 1}]); });
/* ---- guest ---- */
const cfg = {from: T, to: day(5), plants: {p: {down: 1, up: 1.5, pour: "water"}}}, env = () => ({phase: "grow", targets: plant().targets, fields: ["ph", "ec", "water"], moves: 0.2});
const job = (id, title, due, o) => Object.assign({id, run: "p", status: "open", due, title, src: "app"}, o), sheet = (t, c) => Guest.build([plant()], t || [], Object.assign({}, cfg, c), env), one = sheet().plants[0];
test("a guest never gets feeding, pH, light or cutting steps; a mixed step becomes plain water", () => {
  const s = sheet([job("a", "Feed to EC 1.2", T, {kind: "feed"}), job("b", "Adjust pH", T, {kind: "ph"}), job("c", "Light up to ~400 PPFD", T), job("d", "Topping above node 5", T), job("e", "Top off ~3 L with nutrients", T, {kind: "feed", mix: ["feed", "topoff"]}), job("f", "Check: values", day(1)), job("g", "Check: values", day(9))]);
  assert.deepEqual(s.items.map(x => x.id), ["e", "f"]); assert.equal(s.items[0].title, "Fill up the water"); assert(/Only plain water/.test(s.items[0].text)); assert(!/nutrient/i.test(JSON.stringify(s.items))); });
test("numbers in the safe zone are called fine", () => { for (const v of [5.4, 5.6, 6, 6.5, 6.6]){ const r = Guest.phStep({}, v, one); assert.equal(r.do, "fine"); assert(/^Fine/.test(r.text)); }
  assert.equal(Guest.verdict("water", 20, one.ranges.water).level, "fine"); assert.equal(Guest.verdict("water", 23, one.ranges.water).level, "fine"); assert.equal(Guest.verdict("water", 24, one.ranges.water).level, "far"); });
test("pH: measure twice, one dose at a time, a daily maximum, then the owner", () => { let r = Guest.phStep({}, 7, one); assert.equal(r.do, "again"); r = Guest.phStep(r.st, 7, one); assert.equal(r.do, "dose"); assert.equal(r.ml, 1); assert.equal(r.bottle, "pH Down");
  let st = Guest.dosed(r.st, r.dir); assert(/Stop here/.test(Guest.phStep(st, 6.5, one).text)); r = Guest.phStep(st, 6.8, one); assert.equal(r.do, "dose"); assert.equal(r.n, 2); st = Guest.dosed(r.st, r.dir); r = Guest.phStep(st, 6.8, one); assert.equal(r.do, "stop"); assert.equal(Guest.phStep(r.st, 6.9, one).do, "stop"); });
test("pH: never both ways on one day, and no dose the owner didn't set", () => { assert.equal(Guest.phStep(Guest.dosed({far: 1}, -1), 5.2, one).do, "stop");
  const none = sheet([], {plants: {}}).plants[0]; assert.equal(Guest.phStep(Guest.phStep({}, 7, none).st, 7, none).do, "stop"); });
test("one wrong reading in between resets the double check", () => { const a = Guest.phStep({}, 7, one).st, b = Guest.phStep(a, 6, one).st; assert.equal(Guest.phStep(b, 7, one).do, "again"); });
test("guest entries only become new rows with checked content", () => { const s = sheet(), c = {sheet: s, tasks: [job("e", "Top off", T, {kind: "topoff"})]}, nm = k => Guest.fileName(k, Date.parse(T + "T10:00:00Z"));
  const r = Guest.toLog(nm("read"), {plant: "p", values: {ph: 6, ec: 99, id: "x", note: "x"}, id: "l-1", targets: 1}, c); assert.equal(r.ph, 6); assert(!("ec" in r) && !("targets" in r)); assert(/^guest-/.test(r.id)); assert.equal(r.source, "guest");
  assert.equal(Guest.toLog(nm("read"), {plant: "other", values: {ph: 6}}, c), null); assert.equal(Guest.toLog("../logs.json", {plant: "p"}, c), null); assert.equal(Guest.toLog(nm("tick"), {plant: "p", id: "nope"}, c), null); assert.equal(Guest.toLog(nm("read"), null, c), null);
  assert.deepEqual(Guest.toLog(nm("tick"), {plant: "p", id: "e"}, c).actions, ["Topped off"]); assert.equal(Guest.toLog(nm("down"), {plant: "p", ml: 500, before: 7}, c).phfix.down, 1); assert.equal(Guest.toLog(nm("note"), {plant: "p", text: "x".repeat(9999)}, c).note.length, 507); });
test("helpers: a name gets into the log, cleaned and short", () => { const sh = sheet([], {plants: {p: {on: true, label: "P", helpers: " Mo, Kim,Mo ,"}}}); assert.deepEqual([...sh.plants[0].helpers], ["Mo", "Kim"]); const x = {sheet: sh, tasks: []}, nm = Guest.fileName("read", Date.now());
  assert.equal(Guest.toLog(nm, {plant: "p", values: {ph: 6}, by: "Mo"}, x).ack, "Measured by Mo"); assert.equal(Guest.toLog(nm, {plant: "p", values: {ph: 6}, by: " Eve <b>" + "x".repeat(99)}, x).ack.length, 32); assert.equal(Guest.toLog(nm, {plant: "p", values: {ph: 6}, by: {}}, x).ack, "Measured by your guest"); assert.equal(Guest.toLog(Guest.fileName("take", Date.now()), {plant: "p", date: "2026-01-01", by: "Mo"}, x), null); });
test("the printed sheet carries the same limits and escapes text", () => { const t = Guest.html(sheet([job("f", "Check: values", T)], {contact: "<b>x</b>"})); assert(/5\.4–6\.6/.test(t) && /1 ml pH Down/.test(t) && /At most 2 doses/.test(t) && /Never mix/.test(t) && /twice in a row/.test(t)); assert(!t.includes("<b>x</b>")); });
test("normal pH movement is learned only from untouched readings", () => { const L = [6, 6.2, 6, 6.2].map((ph, i) => log({id: "m" + i, ph, date: day(i - 4), at: day(i - 4) + "T10:00:00Z"})); assert.equal(Guest.phMoves(L, "p"), 0.2); assert.equal(Guest.phMoves(L.map(l => Object.assign({}, l, {phfix: {down: 1}})), "p"), null); });
test("the guide explains a visit once, however many days there are", () => { const t = Guest.html(sheet([0, 1, 2, 3, 4].map(i => job("c" + i, "Check: values", day(i), {gen: "check-" + day(i)}))));
  for (const w of [/Every visit/g, /Listen for the bubbles/g, /Rinse the probe, hold/g]) assert.equal(t.match(w).length, 1, String(w)); assert(!/undefined|null|NaN/.test(t)); assert(!/note it|write it down|in the table|Your visits/i.test(t)); });
test("pots and jars get their own steps once, with their days", () => { const t = Guest.html(Guest.build([plant({medium: "soil"})], [0, 1, 2].map(i => job("c" + i, "Check: pot weight", day(i), {gen: "check-" + day(i)})), cfg, () => ({phase: "grow", targets: {}, fields: []}))); assert.equal(t.match(/Lift the pot and look/g).length, 1); assert(!/bubbles/.test(t)); });
test("a tank's guide never talks about watering soil or pots", () => { const t = Guest.html(sheet([job("c", "Check: values", T, {gen: "check-" + T})])); assert(!/\bsoil\b|lift the pot|heavy pot/i.test(t)); });
test("the second pass finds contradictions, and nothing in a clean sheet", () => { const ok = {contact: "x"}, e = o => () => Object.assign(env(), o), mk = (c, o, t) => Guest.proof(Guest.build([plant()], t || [], Object.assign({}, cfg, c), e(o)));
  assert.deepEqual(mk(ok, {}), []); assert(/reach you/.test(mk({}, {})[0]));
  assert(/lamp was 17 cm/.test(mk(ok, {now: {at: T + "T08:00:00Z", gap: 17}, light: 1, targets: plant().targets}).join() || Guest.proof({from: T, to: day(2), contact: "x", note: "", items: [], plants: [{id: "p", label: "A", water: true, ranges: {gap: {ok: [25, 200], far: [25, null]}}, now: {at: T + "T08:00:00Z", gap: 17}}]}).join()));
  assert(/talks about soil/.test(mk(Object.assign({items: {"p|Mine": {on: true}}}, ok), {}, [job("m", "Mine", T, {detail: "Water the soil until it is moist."})]).join()));
  assert(/more than 2 days older/.test(mk(ok, {now: {at: day(-4) + "T08:00:00Z", ph: 6}}).join())); assert(/pH was 7/.test(mk(ok, {now: {at: T + "T08:00:00Z", ph: 7}}).join())); });
test("too strong: the guest thins with the labelled plain water, never above the mark", () => { const b = Guest.build([plant()], [], Object.assign({}, cfg, {plants: {p: {pour: "mix", mixEc: 1.7, clean: "clean", ecMax: 1.6}}}), env), pl = b.plants[0], t = Guest.html(b);
  assert.deepEqual(pl.ranges.ec.far[1], 1.6); assert(/above 1\.6 twice\?.*labelled “clean”.*up to the mark/s.test(t)); assert(/labelled “clean”/.test(Guest.verdict("ec", 1.7, pl.ranges.ec, pl).text)); assert(!/labelled/.test(Guest.html(sheet()))); });
/* ---- learning (feed.js) ---- */
const at = (d, h) => day(d) + "T" + String(h || 10).padStart(2, "0") + ":00:00Z", fd = (d, before, ml, after, o) => Object.assign({id: "f" + d, run: "p", at: at(d), date: day(d), actions: ["Fed"], ec: after, feed: {vol: 20, ecBefore: before, ml: {A: ml / 2, B: ml / 2}}}, o);
test("a top-off's thinning is counted: 10 of 20 L at EC 1 leaves 0.5, 20 ml back to 1 = 0.5 per ml/L", () => assert.equal(Math.round(Feed.points([fd(-3, 1, 20, 1, {top_l: 10})], plant())[0].k * 100), 50));
test("the dose follows all alike logs, not the last few", () => { const L = [...Array(20)].map((_, i) => fd(-30 + i, 0.6, 20, 1.1)).concat([...Array(5)].map((_, i) => fd(-6 + i, 0.6, 20, 0.8))), k = Feed.feedK(L, plant(), 0.6); assert.equal(k.n, 25); assert(k.k > 0.36 && k.k < 0.46, k.k); });
test("a new plant learns from an earlier one, and its own logs soon count more", () => { Feed.peers = [plant({id: "old"}), plant()]; const L = [...Array(6)].map((_, i) => fd(-40 + i, 0.6, 20, 1.2, {run: "old", id: "o" + i}));
  const a = Feed.feedK(L, plant(), 0.6), b = Feed.feedK(L.concat([0, 1, 2, 3].map(i => fd(-5 + i, 0.6, 20, 0.9))), plant(), 0.6); Feed.peers = []; assert.equal(a.n, 6); assert(a.k > 0.5); assert(b.k < 0.45, b.k); assert.equal(Feed.feedK(L, plant(), 0.6), null); });
test("pH: stronger water needs a bigger dose, learned over several tanks", () => { const c = (i, ec, k, r) => ({id: "c" + i, run: r || "p", at: at(-20 + i), date: day(-20 + i), actions: ["pH adjusted"], ec, phfix: {vol: 20, down: 1, phBefore: 7}, ph: 7 - k / 20});
  Feed.peers = [plant({id: "old"}), plant()]; const L = [c(1, 0.2, 20, "old"), c(2, 0.4, 14, "old"), c(3, 0.5, 13, "old"), c(4, 1, 7, "old"), c(5, 1.5, 5, "old")], ml = ec => Feed.phSuggest(plant(), L.concat({id: "z", run: "p", at: at(-1), date: day(-1), actions: [], ec}), {from: 6.8, to: 6.2}).ml;
  assert(ml(1.4) > 1.8 * ml(0.4), ml(1.4) + " " + ml(0.4)); assert.equal(ml(5), ml(1.5)); Feed.peers = []; });
test("the first pH guess is a small one", () => assert(Feed.phSuggest(plant(), [], {from: 6.6, to: 6}).ml <= 2));
const low = [-8, -6, -4].flatMap((d, i) => [fd(d, 0.8, 10, 1, {ph: 5.2}), {id: "n" + i, run: "p", at: at(d + 1, 6), date: day(d + 1), actions: [], ph: 6}]);
test("a low pH after a mix that always came back gets time, not pH Up", () => { assert.deepEqual(Feed.phBack(low, plant(), 5.8), {n: 3, back: 3, rise: 0.8});
  const r = react({ph: 5.3, feed: {ml: {A: 1}}}, null, {logs: low}); assert(!r.tasks.some(t => /adjust ph/i.test(t.title))); urgent(r, /^Re-measure pH/, /came back by itself 3 of 3.*before adding more/);
  assert.equal(react({ph: 5.6, feed: {ml: {A: 1}}}, null, {logs: low}).tasks[0].title, "Re-measure pH tonight"); });
test("…but only for 12 h: still low the next day is a normal urgent case, also in the app", () => urgent(react({ph: 4.7}, null, {logs: low.concat(fd(-1, 0.8, 10, 1, {ph: 4.7}))}), /^Adjust pH now/, /pH Up/));
test("a guest is never told a far-too-low pH is fine: measured twice, then the owner, every day", () => { const pl = Guest.build([plant()], [], Object.assign({}, cfg, {plants: {p: {up: 1.5, down: 1}}}), () => Object.assign(env(), {back: {n: 4, back: 3, rise: 1}})).plants[0];
  for (let d = 0; d < 5; d++){ const a = Guest.phStep({}, 4.7, pl), b = Guest.phStep(a.st, 4.7, pl); assert.equal(a.do, "again"); assert.equal(b.do, "stop"); assert(/contact the owner/.test(b.text)); }
  const t = Guest.html(Guest.build([plant()], [], Object.assign({}, cfg, {plants: {p: {up: 1.5, down: 1}}}), () => Object.assign(env(), {back: {n: 4, back: 3, rise: 1}}))); assert(!/just wait/.test(t) && !/ml pH Up/.test(t) && /below 5\.4: add nothing and tell me/.test(t)); });
test("no guest sheet without a chosen water, and the mix needs its strength", () => { const m = c => Guest.missing([plant()], {from: T, to: day(5), plants: {p: c}}, env); assert(m({}) && m({pour: "mix"}) && !m({pour: "mix", mixEc: 1.4}) && !m({pour: "water"}) && !m({on: false}));
  assert(!/plain water|Only plain/i.test(JSON.stringify(Guest.build([plant()], [job("e", "Top off", T, {kind: "topoff"})], {from: T, to: day(5)}, env).items)));
  const t = {high: 1.1, ec: (n, p) => p ? [0.9, 1] : [0, 0.1]}; assert.equal(Guest.advise(t, 5, [0.8, 1.2]).pour, "mix"); assert.equal(Guest.advise(t, 5, [0.8, 1.2]).litres, 6); });
test("strength is judged by what is expected for that day, not for the last one", () => { const tr = {perDay: 1, high: 1, lasts: 3, ec: n => [Math.round((1 - n * 0.15) * 100) / 100, 1]}, pl = Guest.build([plant()], [], {from: T, to: day(5), plants: {p: {pour: "mix", mixEc: 1.5}}}, () => Object.assign(env(), {trip: tr})).plants[0];
  assert.equal(Guest.verdict("ec", 0.4, Guest.on(pl, day(1)).ec, pl).level, "far"); assert.equal(Guest.verdict("ec", 0.4, Guest.on(pl, day(4)).ec, pl).level, "near"); });
const tank = plant({setup: {volume: 10, gaugeFull: 10}}), run = [0, 1, 2, 3, 4, 5].flatMap(i => [{id: "t" + i, run: "p", at: at(-14 + 2 * i, 8), date: day(-14 + 2 * i), actions: ["Topped off"], top_l: 2, gauge: 10, before: i ? {gauge: 8, ec: 0.9} : {gauge: 8}, ec: 1.2}]);
test("trip: what a tank drinks and eats, and how long it lasts", () => { const t = Feed.trip(run, tank, 1.2); assert.equal(t.perDay, 1); assert.equal(t.lasts, 10); assert(t.ec(5, 0)[1] < 0.6 && t.ec(5, 1.5)[0] > t.ec(5, 0)[1]); assert.equal(Feed.trip(run.slice(0, 3), tank, 1.2), null); });
test("fill-up days count from the last fill, not from the last reading", () => { const f = now => Guest.build([plant()], [], {from: T, to: day(6), plants: {p: {pour: "water"}}}, () => Object.assign(env(), {trip: {perDay: 1, high: 1.2, lasts: 2.4, n: 5, ec: () => [0.3, 0.5]}, now})).items.map(x => x.date), t = n => day(n) + "T10:00:00Z";
  assert.deepEqual(f({at: t(1), gauge: 5, full: 5, gaugeAt: t(1)}), [day(3), day(5)]); assert.deepEqual(f({at: t(3), gauge: 5, full: 5, gaugeAt: t(1)}), [day(3), day(5)]); });
/* old tablets stop at Safari 15.6: one unknown regex stops a whole file. color-mix() only inside @supports */
test("the app never contacts an AI and names none", () => { const dir = path.join(__dirname, ".."), files = fs.readdirSync(dir).filter(f => /\.(js|html|webmanifest)$/.test(f)); assert(files.length > 15);
  for (const f of files) fs.readFileSync(path.join(dir, f), "utf8").split("\n").forEach((line, i) => { const m = /claude|anthropic|openai|chatgpt|gemini|mistral|share_target/i.exec(line); assert(!m, f + ":" + (i + 1) + " " + (m || [])[0]); });
  assert(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(fs.readFileSync(path.join(dir, "ai.js"), "utf8"))); });
const aiD = opts => ({plant: {id: "p", name: "Secretname", strain: "Strainword", medium: "hydro", setup: {volume: 10, volumeNote: "Initials"}, aiStory: "Storyword", dayNotes: {[T]: "Awayword"}, lat: 12.34}, stage: "bloom", today: T, opts,
  logs: [log({ph: 6, note: "Noteword https://x.example/y", photos: ["media/a.jpg"]}), log({id: "g", source: "guest", note: "Guestword", ph: 7.7}), log({id: "o", run: "other", note: "Otherword"})],
  tasks: [{id: "a", run: "p", title: "Routine check", src: "app", status: "open", due: T}, {id: "b", run: "p", title: "Friendword visit", src: "chat", status: "open", due: T}]});
test("AI text: only what was ticked leaves, never people, places or other plants", () => { const a = AI.packet(aiD({}));
  assert(/Routine check/.test(a.text) && /ph 6/.test(a.text)); assert(!/Secretname|Strainword|Storyword|Noteword|Friendword|Guestword|Otherword|Awayword|Initials|12\.34|7\.7|media/.test(a.text)); assert.equal(a.photos.length, 0);
  const b = AI.packet(aiD({photos: true, notes: true, strain: true, history: true})); assert(/Noteword \[link removed\]/.test(b.text) && /Strainword/.test(b.text) && /Storyword/.test(b.text) && b.photos.length === 1); assert(!/Secretname|Guestword|Otherword|Awayword|Initials|12\.34/.test(b.text)); });
test("AI answer: may add, move, suggest; may not remove, tick off, touch urgent or pass bounds", () => { const tasks = [{id: "a", title: "Check", due: T, status: "open"}, {id: "u", title: "Cool the water", due: T, status: "open", urgent: true}];
  const r = AI.check(AI.extract("```flowerphile-update\n" + JSON.stringify({done: [{id: "a"}], drop: [{id: "a"}], move: [{id: "a", due: day(1), why: "x"}, {id: "u", due: day(2)}], add: [{title: "Look", due: day(1), detail: "see www.evil.example"}, {title: "Old", due: day(-3)}],
    targets: [{key: "ph", range: [5.6, 6.2]}, {key: "ec", range: [1, 9]}, {key: "__proto__", range: [1, 2]}], screen: {tiles: ["ph"]}}) + "\n```"), {tasks, today: T});
  assert.deepEqual(r.items.map(x => x.type), ["add", "move", "target"]); assert(!/evil/.test(JSON.stringify(r))); assert(r.errors.some(e => /urgent/.test(e)) && r.errors.some(e => /not allowed/.test(e))); });
test("nothing newer than Safari 15.6", () => { const NEW = [/\(\?<[=!]/, /\/[dgimsuy]*v[dgimsuy]*[.,;)\s]*\.(test|exec)/, /AbortSignal\.(timeout|any)\(/, /\.(toSorted|toReversed|toSpliced|isWellFormed|toWellFormed|transferToFixedLength)\(/, /\b(Object|Map)\.groupBy\(/, /\bPromise\.(withResolvers|try)\(/, /\bArray\.fromAsync\(/, /\bURL\.(canParse|parse)\(/, /\bnew (CompressionStream|DecompressionStream|OffscreenCanvas|Notification)\(/, /\bstatic \{/, /\.scrollend|startViewTransition\(/, /@(container|property|layer|scope)\b[^:]*\{/, /@media[^{]*[<>]=/, /\b(rgb|hsl|oklch|color)\(from /];
  const dir = path.join(__dirname, ".."), files = fs.readdirSync(dir).filter(f => /\.(js|html)$/.test(f)); assert(files.length > 15);
  for (const f of files){ const s = fs.readFileSync(path.join(dir, f), "utf8"); s.split("\n").forEach((line, i) => { for (const re of NEW) assert(!re.test(line), f + ":" + (i + 1) + " uses " + (re.exec(line) || [])[0]); });
    assert(!/color-mix\(/.test(s.replace(/@supports \(color:color-mix\([^{]*\{[^}]*\}\}/g, "")), f + ": color-mix() without @supports"); } });
test("the owner's own steps stay private until ticked; a tank that empties gets fill-up days", () => { const e = () => Object.assign(env(), {trip: {perDay: 1, high: 1.2, lasts: 2.4, n: 5, ec: () => [0.3, 0.5]}}), s = Guest.build([plant()], [job("x", "Private errand", T)], cfg, e);
  assert(!/Private errand/.test(JSON.stringify(s))); assert.deepEqual(s.items.map(x => x.date), [T, day(2), day(4)]); assert.equal(Guest.toLog(Guest.fileName("tick", Date.now()), {plant: "p", id: s.items[0].id}, {sheet: s, tasks: []}).actions[0], "Topped off"); });
/* these two need time: run last */
const file = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const later = async (name, f) => { try { await f(); n++; } catch(e){ console.error("FAIL " + name + "\n  " + e.message); process.exitCode = 1; } };
(async () => {
await later("an update keeps the offline copy of other apps on the same address", async () => { const on = {}, had = ["flowerphile-v1", "crateboy-pocket-v1"]; let wait;
  vm.runInNewContext(file("sw.js"), {self: {addEventListener: (k, f) => { on[k] = f; }, skipWaiting(){}, clients: {claim(){}}}, caches: {keys: async () => had, delete: async k => { had.splice(had.indexOf(k), 1); }}});
  on.activate({waitUntil: p => { wait = p; }}); await wait; assert.deepEqual(had, ["crateboy-pocket-v1"]); });
await later("a backup says how many photos are missing", async () => { const src = file("app.js").match(/async function makeBackup\(withMedia\)\{[\s\S]*?\n\}\n/)[0]; let saved;
  const make = vm.runInNewContext("(" + src.trim() + ")", {isLocal: () => false, FILES: {"plants.json": "plants"}, getJSON: async () => ({data: []}), S: {logs: [{photos: ["ok.jpg", "gone.jpg"], files: ["cut.csv"]}]},
    api: async p => { if (p === "cut.csv") throw new Error("no connection"); return {ok: p === "ok.jpg", blob: async () => ({type: "image/jpeg"})}; }, blobToB64: async () => "eA==", APP_V: "t", today: () => T,
    Blob: class { constructor(a){ saved = JSON.parse(a[0]); } }, URL: {createObjectURL: () => "", revokeObjectURL(){}}, document: {createElement: () => ({click(){}, remove(){}}), body: {append(){}}}, setTimeout(){}});
  const r = await make(true); assert.deepEqual({n: r.n, missed: r.missed}, {n: 2, missed: 2}); assert.deepEqual(Object.keys(saved.files), ["plants.json", "ok.jpg"]); });

/* v95 premix: pours count against the mix, feed steps give way, the next one steps toward the plan */
test("premix: left, shares, next step and feed steps folded in", () => {
  const p = {id: "q", medium: "hydro", setup: {volume: 7, waterEc: 0}, targets: {ec: [1.1, 1.3]}, premix: {l: 5, jugs: 1}, ecPlan: [{from: "2027-01-02", ec: [1.3, 1.4], jug: 1.8, ml: {CalMag: 5, "Bloom A": 10, "Bloom B": 10, Cleanse: 3}}]};
  const L = [{id: "m", run: "q", at: "2026-12-20T10:00:00Z", date: "2026-12-20", mixed: {l: 5, ml: {CalMag: 4, "Bloom A": 8, "Bloom B": 8, Cleanse: 3}, ec: 1.6}},
    {id: "a", run: "q", at: "2026-12-21T10:00:00Z", date: "2026-12-21", from: "m", top_l: 1.5, before: {ec: 1.1}, ec: 1.2},
    {id: "b", run: "q", at: "2026-12-23T10:00:00Z", date: "2026-12-23", from: "m", top_l: 2, before: {ec: 1.1}, ec: 1.15}];
  const c = Premix.current(L, p); assert.equal(c.left, 1.5); assert.deepEqual(Premix.share(c, 2.5), {CalMag: 2, "Bloom A": 4, "Bloom B": 4, Cleanse: 1.5});
  const st = Premix.state(p, L, {today: "2026-12-24", perDay: 1}); assert.equal(st.mixOn, "2026-12-24");
  assert(st.next.ec >= 1.2 && st.next.ec <= 2.0, "next EC " + st.next.ec); assert.equal(st.next.extras.find(x => x.name === "Cleanse").ml, 3, "Cleanse stays per litre");
  const feed = {id: "f", run: "q", status: "open", due: "2026-12-25", title: "Feed step to EC 1.3–1.5", kind: "feed", src: "app", gen: "ramp-2026-12-24"};
  const m = Rules.maintain(p, {today: "2026-12-24", phase: "bloom", tasks: [feed], logs: L, premix: st, phaseAt: () => "bloom"});
  assert(m.close.some(x => x.id === "f"), "feed step folded into the premix"); assert(m.tasks.some(t => /^Mix the next premix/.test(t.title) && t.due === "2026-12-24"), JSON.stringify(m.tasks.map(t => t.title)));
  const P2 = Object.assign({}, p, {}); const s0 = Premix.state(P2, [], {today: "2026-12-31", perDay: 1}); assert.equal(s0.mixOn, "2027-01-02"); assert.equal(s0.next.ec, 1.8); assert.equal(s0.next.basis, "the premix plan"); });
if (!process.exitCode) console.log(n + " checks passed");
})();
