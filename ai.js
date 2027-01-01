/* Flowerphile · ai.js — "use your own AI", off by default, one plant at a time. Pure: no DOM, no storage, no network.
   The app never contacts an AI. It writes a text the grower reads first and copies or shares, and reads a pasted answer.
     AI.packet(d)  → {text, photos}   d = {plant, stage, today, logs, tasks, targets, learned, opts:{photos, notes, strain, history}}
     AI.extract(s) → the answer's update object, or throws a plain-language Error
     AI.check(u,d) → {note, story, items:[{type, label, why, data}], errors}   d = {tasks, targets, today}
   What may leave and what may come back is decided here, and tools/test.js holds it there. */
(function(){
"use strict";
const RULES = `You are helping a home grower look after ONE plant. Follow these rules.
1. Talk only about growing this plant. Do not ask for names, places or anything personal.
2. Use the numbers below before general charts. Say when you are unsure. Never present a guess as a fact.
3. Be careful: at most one stressful step a day. No change is a fine answer.
4. Say what to look at or measure next.
5. Answer in plain, short sentences first. Then add exactly one block like this, and leave out what you do not change:

\`\`\`flowerphile-update
{"note": "one sentence",
 "add": [{"title": "short step", "detail": "how", "due": "YYYY-MM-DD", "why": "reason"}],
 "move": [{"id": "step id from below", "due": "YYYY-MM-DD", "why": "reason"}],
 "targets": [{"key": "ph", "range": [5.6, 6.2], "why": "reason"}],
 "tips": [{"text": "one fact", "source": "where it is from", "why": "reason"}],
 "story": "what to remember about this plant next time"}
\`\`\`
You cannot remove or tick off steps, or change anything else.`;
const BOUNDS = {ph: [4.5, 7.5], ec: [0, 3.5], water: [14, 26], air: [15, 32], rh: [30, 85], ppfd: [50, 1200]};
const VALUES = ["ph", "ec", "water", "temp", "air", "rh", "ppfd", "height", "nodes", "gauge", "lamp", "top_l", "water_l", "res_l", "res_ph", "res_ec", "runoff_ph", "runoff_ec", "pot_kg"];
const SETUP = ["volume", "light", "lampMax", "water", "waterEc", "gaugeFull"];
const str = (s, n) => String(s == null ? "" : s).replace(/(https?:\/\/|www\.)\S+/gi, "[link removed]").replace(/\s+/g, " ").trim().slice(0, n);
const arr = x => Array.isArray(x) ? x.filter(y => y && typeof y === "object") : [];
const own = t => t.src === "app" || t.src === "ai" || !t.src;   // other steps hold people's own words: only with the notes

function packet(d){
  const p = d.plant, o = d.opts || {}, L = [RULES, "", "## The plant", "Today: " + d.today + " · stage: " + d.stage];
  L.push([p.kind, p.medium, p.system, p.where].filter(Boolean).join(" · "));
  if (o.strain && p.strain) L.push("Strain: " + p.strain + (p.breeder ? " (" + p.breeder + ")" : ""));
  const set = SETUP.filter(k => (p.setup || {})[k] != null).map(k => k + " " + p.setup[k]); if (set.length) L.push("Setup: " + set.join(", "));
  const tg = Object.entries(d.targets || {}).filter(([k, v]) => BOUNDS[k] && Array.isArray(v)).map(([k, v]) => k + " " + v.join("-")); if (tg.length) L.push("Targets: " + tg.join(", "));
  if ((d.learned || []).length) L.push("", "## Learned from this plant's numbers", ...d.learned.map(x => "- " + x));
  const logs = (d.logs || []).filter(l => l.run === p.id && l.source !== "guest").sort((a, b) => (b.at || "").localeCompare(a.at || "")).slice(0, 30), photos = [];
  L.push("", "## Log, newest first");
  for (const l of logs){
    const v = VALUES.filter(k => l[k] != null && l[k] !== "" && isFinite(+l[k])).map(k => k + " " + +l[k]);
    const ml = Object.entries((l.feed || {}).ml || {}).map(([n, x]) => n + " " + x + " ml");
    let ph = ""; if (o.photos) for (const x of l.photos || []) if (photos.length < 4){ photos.push(x); ph += (ph ? ", " : "") + "photo " + photos.length; }
    L.push("- " + String(l.date || l.at || "").slice(0, 10) + ": " + [v.join(", "), (l.actions || []).join(", "), ml.join(", "), o.notes && l.note ? "note: " + str(l.note, 300) : "", ph].filter(Boolean).join(" · "));
  }
  if (!logs.length) L.push("Nothing logged yet.");
  L.push("", "## Open steps (id · due · title)");
  for (const t of (d.tasks || []).filter(t => t.run === p.id && t.status !== "done" && (own(t) || o.notes))) L.push("- " + t.id + " · " + (t.due || "open") + " · " + t.title + (t.urgent ? " (urgent, leave it)" : ""));
  if (o.history && p.aiStory) L.push("", "## What you noted last time", str(p.aiStory, 1200));
  return {text: L.join("\n"), photos};
}

function extract(text){
  text = String(text || "");
  const m = /```\s*(?:flowerphile-update|json)?\s*(\{[\s\S]*?\})\s*```/i.exec(text), a = text.indexOf("{"), b = text.lastIndexOf("}");
  const body = m ? m[1] : a >= 0 && b > a ? text.slice(a, b + 1) : null;
  if (!body) throw new Error("No flowerphile-update block found. Paste the whole answer.");
  try { const u = JSON.parse(body.replace(/[“”„]/g, '"').replace(/,\s*([}\]])/g, "$1")); if (!u || typeof u !== "object" || Array.isArray(u)) throw 0; return u; }
  catch(e){ throw new Error("The block isn't valid JSON. Ask your AI to send it again."); }
}

function check(u, d){
  const T = d.today, day = n => { const x = new Date(T + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }, max = day(90);
  const isDay = s => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && s >= T && s <= max, open = (d.tasks || []).filter(t => t.status !== "done"), items = [], errors = [];
  const push = (type, label, why, data) => items.push({type, label, why: str(why, 200), data});
  for (const x of arr(u.add).slice(0, 8)){
    const title = str(x.title, 80); if (!title || !isDay(x.due)){ errors.push("A new step without a title or a usable date was skipped."); continue; }
    if (open.some(t => t.title.toLowerCase() === title.toLowerCase())){ errors.push("\"" + title + "\" is already planned."); continue; }
    push("add", "New step: " + title + " · " + x.due, x.why, {title, detail: str(x.detail, 500), due: x.due});
  }
  for (const x of arr(u.move).slice(0, 12)){
    const t = open.find(t => t.id === x.id); if (!t || !isDay(x.due)){ errors.push("A move to a missing step or an unusable date was skipped."); continue; }
    if (t.urgent){ errors.push("\"" + t.title + "\" is urgent and stays where it is."); continue; }
    if (x.due !== t.due) push("move", "Move: " + t.title + " · " + (t.due || "open") + " → " + x.due, x.why, {id: t.id, due: x.due});
  }
  for (const x of arr(u.targets)){
    const k = String(x.key), b = Object.prototype.hasOwnProperty.call(BOUNDS, k) && BOUNDS[k], r = Array.isArray(x.range) ? x.range.map(Number) : [];
    if (!b || r.length !== 2 || !(r[0] < r[1]) || r[0] < b[0] || r[1] > b[1]){ errors.push("A target outside the safe bounds was skipped."); continue; }
    push("target", "Target " + (k === "ph" ? "pH" : k === "ec" ? "EC" : k) + ": " + r[0] + "-" + r[1], x.why, {key: k, range: r});
  }
  for (const x of arr(u.tips).slice(0, 3)){ const t = str(x.text, 300); if (t) push("tip", "Tip: " + t, x.why, {text: t, source: str(x.source, 100)}); }
  if (Object.keys(u).some(k => !["v", "plant", "note", "add", "move", "targets", "tips", "story"].includes(k))) errors.push("Other changes are not allowed and were ignored.");
  return {note: str(u.note, 300), story: typeof u.story === "string" ? str(u.story, 1200) : "", items, errors};
}
window.AI = {packet, extract, check, BOUNDS};
})();
