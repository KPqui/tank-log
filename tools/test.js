/* Small checks for the app's own logic, no dependencies: node tools/test.js   (invented data only) */
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
global.window = global;
for (const f of ["feed", "rules", "branches", "steps", "outbox", "guest"]) vm.runInThisContext(fs.readFileSync(path.join(__dirname, "..", f + ".js"), "utf8"));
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
const cfg = {from: T, to: day(5), plants: {p: {down: 1, up: 1.5}}}, env = () => ({phase: "grow", targets: plant().targets, fields: ["ph", "ec", "water"], moves: 0.2});
const job = (id, title, due, o) => Object.assign({id, run: "p", status: "open", due, title, src: "app"}, o), sheet = (t, c) => Guest.build([plant()], t || [], Object.assign({}, cfg, c), env), one = sheet().plants[0];
test("a guest never gets feeding, pH, light or cutting steps; a mixed step becomes plain water", () => {
  const s = sheet([job("a", "Feed to EC 1.2", T, {kind: "feed"}), job("b", "Adjust pH", T, {kind: "ph"}), job("c", "Light up to ~400 PPFD", T), job("d", "Topping above node 5", T), job("e", "Top off ~3 L with nutrients", T, {kind: "feed", mix: ["feed", "topoff"]}), job("f", "Check: values", day(1)), job("g", "Check: values", day(9))]);
  assert.deepEqual(s.items.map(x => x.id), ["e", "f"]); assert.equal(s.items[0].title, "Fill up with plain water"); assert(!/nutrient/i.test(JSON.stringify(s.items))); });
test("numbers in the safe zone are called fine", () => { for (const v of [5.4, 5.6, 6, 6.5, 6.6]){ const r = Guest.phStep({}, v, one); assert.equal(r.do, "fine"); assert(/^Fine/.test(r.text)); }
  assert.equal(Guest.verdict("water", 20, one.ranges.water).level, "fine"); assert.equal(Guest.verdict("water", 24, one.ranges.water).level, "near"); assert.equal(Guest.verdict("water", 26, one.ranges.water).level, "far"); });
test("pH: measure twice, one dose at a time, a daily maximum, then the owner", () => { let r = Guest.phStep({}, 7, one); assert.equal(r.do, "again"); r = Guest.phStep(r.st, 7, one); assert.equal(r.do, "dose"); assert.equal(r.ml, 1); assert.equal(r.bottle, "pH Down");
  let st = Guest.dosed(r.st, r.dir); assert(/Stop here/.test(Guest.phStep(st, 6.5, one).text)); r = Guest.phStep(st, 6.8, one); assert.equal(r.do, "dose"); assert.equal(r.n, 2); st = Guest.dosed(r.st, r.dir); r = Guest.phStep(st, 6.8, one); assert.equal(r.do, "stop"); assert.equal(Guest.phStep(r.st, 6.9, one).do, "stop"); });
test("pH: never both ways on one day, and no dose the owner didn't set", () => { assert.equal(Guest.phStep(Guest.dosed({far: 1}, -1), 5.2, one).do, "stop");
  const none = sheet([], {plants: {}}).plants[0]; assert.equal(Guest.phStep(Guest.phStep({}, 7, none).st, 7, none).do, "stop"); });
test("one wrong reading in between resets the double check", () => { const a = Guest.phStep({}, 7, one).st, b = Guest.phStep(a, 6, one).st; assert.equal(Guest.phStep(b, 7, one).do, "again"); });
test("guest entries only become new rows with checked content", () => { const s = sheet(), c = {sheet: s, tasks: [job("e", "Top off", T, {kind: "topoff"})]}, nm = k => Guest.fileName(k, Date.parse(T + "T10:00:00Z"));
  const r = Guest.toLog(nm("read"), {plant: "p", values: {ph: 6, ec: 99, id: "x", note: "x"}, id: "l-1", targets: 1}, c); assert.equal(r.ph, 6); assert(!("ec" in r) && !("targets" in r)); assert(/^guest-/.test(r.id)); assert.equal(r.source, "guest");
  assert.equal(Guest.toLog(nm("read"), {plant: "other", values: {ph: 6}}, c), null); assert.equal(Guest.toLog("../logs.json", {plant: "p"}, c), null); assert.equal(Guest.toLog(nm("tick"), {plant: "p", id: "nope"}, c), null); assert.equal(Guest.toLog(nm("read"), null, c), null);
  assert.deepEqual(Guest.toLog(nm("tick"), {plant: "p", id: "e"}, c).actions, ["Topped off"]); assert.equal(Guest.toLog(nm("down"), {plant: "p", ml: 500, before: 7}, c).phfix.down, 1); assert.equal(Guest.toLog(nm("note"), {plant: "p", text: "x".repeat(9999)}, c).note.length, 507); });
test("the printed sheet carries the same limits and escapes text", () => { const t = Guest.html(sheet([job("f", "Check: values", T)], {contact: "<b>x</b>"})); assert(/From 5\.4 to 6\.6: this is fine, do nothing/.test(t) && /1 ml pH Down/.test(t) && /at most 2 doses/.test(t) && /Never mix/.test(t)); assert(!t.includes("<b>x</b>")); });
test("normal pH movement is learned only from untouched readings", () => { const L = [6, 6.2, 6, 6.2].map((ph, i) => log({id: "m" + i, ph, date: day(i - 4), at: day(i - 4) + "T10:00:00Z"})); assert.equal(Guest.phMoves(L, "p"), 0.2); assert.equal(Guest.phMoves(L.map(l => Object.assign({}, l, {phfix: {down: 1}})), "p"), null); });
if (!process.exitCode) console.log(n + " checks passed");
