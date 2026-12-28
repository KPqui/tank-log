/* Flowerphile · guestpage.js — the guest's page (guest.html). It knows one small separate store, from the link's #fragment
   (browsers never send that part to a server), and only ever writes new files there. Nothing private is in this file:
   dates, names and steps arrive from that store. Entries wait on this phone until they are sent. */
(function(){
"use strict";
const KEY = "guest-page", $ = s => document.querySelector(s), today = () => new Date().toLocaleDateString("sv");
const h = (tag, a, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(a || {})){ if (v == null || v === false) continue; if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k))); return e; };
document.head.prepend(h("style", null, Guest.CSS));   // the look of the printed guide; guest.html only adds what a page needs
const part = html => { const e = document.createElement("div"); e.innerHTML = html; return e; };   // only for Guest's own texts, which escape every value
const plate = x => typeof x === "string" && x.startsWith("<svg") ? "data:image/svg+xml," + encodeURIComponent(x) : null;   // as a picture: nothing in it can run
let D = {}; try { D = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch(e){}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch(e){} };
const b64 = s => { let o = ""; for (const x of new TextEncoder().encode(s)) o += String.fromCharCode(x); return btoa(o); };
function link(){ const m = /^#k=([\w-]+)$/.exec(location.hash); if (!m) return;
  try { const c = JSON.parse(atob(m[1].replace(/-/g, "+").replace(/_/g, "/"))); if (c && c.o && c.r && c.t){ if (!D.cfg || D.cfg.r !== c.r || D.cfg.o !== c.o) D = {}; D.cfg = c; save(); } } catch(e){}
  history.replaceState(null, "", location.pathname); }
link(); addEventListener("hashchange", () => { link(); load(); });
const until = ms => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };   // not AbortSignal.timeout: Safari 15 has none
const api = (path, init) => fetch("https://api.github.com/repos/" + encodeURIComponent(D.cfg.o) + "/" + encodeURIComponent(D.cfg.r) + "/contents/" + path, Object.assign({cache: "no-store", signal: until(3e4)}, init,
  {headers: Object.assign({Authorization: "Bearer " + D.cfg.t, Accept: "application/vnd.github+json"}, (init || {}).headers)}));
const raw = path => api(path, {headers: {Accept: "application/vnd.github.raw"}});

/* ---- sending ---- */
const isPlay = n => /-play-/.test(n), at = n => (isPlay(n) ? "play/" : "entries/") + n;   // game moves in their own folder: they never crowd out or reach the owner's log
let quick = 0, sending = false, over = false;
function send(kind, body){ if (D.who && kind !== "visit" && kind !== "play") body.by = D.who; const name = Guest.fileName(kind, Date.now()); (D.queue = D.queue || []).push({name, body}); (D.all = D.all || {})[name] = body; (D.own = D.own || []).push(name); save(); flush(); return name; }
async function flush(){
  if (sending || !D.cfg || over) return status(); sending = true; let ok = true;
  try { while ((D.queue || []).length){ const x = D.queue[0];
      const r = await api(at(x.name), {method: "PUT", body: JSON.stringify({message: "entry", content: b64(JSON.stringify(x.body)), committer: {name: "guest", email: "guest@example.invalid"}, author: {name: "guest", email: "guest@example.invalid"}})});
      if (r.status === 401){ ended(); break; }
      if (!r.ok && !(r.status === 422 && (await api(at(x.name))).ok)){ ok = false; break; }   // 422 = it had already arrived
      D.queue = D.queue.filter(q => q.name !== x.name); if (!/^(visit|play|take)$/.test(Guest.parseName(x.name).kind)) D.sent = today(); save(); }
  } catch(e){ ok = false; }
  sending = false; status(ok ? null : "off");
}
let loaded = null;
function status(){ if (over) return; const n = (D.queue || []).length;
  $("#state").textContent = n ? (sending ? "Sending…" : n + (n === 1 ? " entry is" : " entries are") + " saved on this phone and will be sent when there is a connection. Please open this page again later.") : loaded === false ? "No connection. You see the last saved version." : D.sent === today() ? "All sent. Thank you!" : ""; }
function ended(){ over = true; const lost = (D.queue || []).length; D = {}; try { localStorage.removeItem(KEY); } catch(e){}
  $("#state").textContent = ""; $("#main").replaceChildren(h("div", {class: "fr box"}, h("p", null, "This page is closed. Thank you for your help!"), lost ? h("p", null, "Your last " + lost + " entries could not be sent. Please tell the owner directly.") : null)); }

/* ---- loading ---- */
let busy = false;
async function load(){
  if (busy) return; if (!D.cfg){ $("#state").textContent = ""; $("#main").replaceChildren(h("div", {class: "fr box"}, "Please open the full link the owner sent you.")); return; }
  over = false; busy = true; const was = JSON.stringify([D.sheet, D.all, loaded, today()]);
  try { const r = await raw("steps.json"); if (r.status === 401) return ended();
    if (r.status === 404){ D.sheet = null; loaded = true; } else if (!r.ok) loaded = false;
    else { const s = await r.json(); if (s.ended) return ended(); D.sheet = s; loaded = true; await shared(); await plays(); }
    save();
  } catch(e){ loaded = false; } finally { busy = false; }
  if (over) return; const a = document.activeElement; if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) status(); else if (!$("#main").firstChild || was !== JSON.stringify([D.sheet, D.all, loaded, today()])) render(); else status();
  if (loaded && D.sheet && D.visit !== today()){ D.visits = (D.visits || 0) + (D.visit ? 1 : 0); D.visit = today(); send("visit", {}); } else flush();
}
/* v86 everyone with the link shares one store: ticks, readings, pH doses and messages from another phone show up here too */
async function shared(){
  const r = await api("entries"); if (!r.ok) return; const all = D.all = D.all || {}, mine = D.mine || [], own = D.own || [];
  const news = (await r.json()).slice(-300).filter(f => { const n = Guest.parseName(f.name); return n && n.kind !== "visit" && !all[f.name] && f.size < 4000; });
  await Promise.all(news.slice(-60).map(async f => { const b = await raw("entries/" + f.name).then(x => x.ok ? x.json() : null).catch(() => null); if (b && typeof b === "object") all[f.name] = b; }));
  const back = new Set(Object.values(all).map(b => b.ref).filter(Boolean)), done = D.done = D.done || {};
  for (const [name, b] of Object.entries(all)){ const n = Guest.parseName(name); if (!n) continue; const d = localDay(n.at);
    if (n.kind === "tick" && !own.includes(name) && !back.has(name)){ const x = D.sheet.items.find(x => x.id === b.id && x.date <= d); if (x && !done[key(x)]) done[key(x)] = {day: d, title: x.title, name}; }
    if (/^(up|down)$/.test(n.kind) && d === today() && !mine.includes(name) && D.sheet.plants.some(p => p.id === b.plant)){ mine.push(name); const s = ph(b.plant); s.st = Guest.dosed(s.st, n.kind === "up" ? 1 : -1); s.until = Math.max(s.until || 0, Date.parse(n.at) + Guest.WAIT * 6e4); } }
  for (const k of Object.keys(done)) if (back.has(done[k].name)) delete done[k];
  D.mine = mine.slice(-50);
}
async function plays(){ const r = await api("play"); if (!r.ok) return; const all = D.all = D.all || {};
  await Promise.all((await r.json()).map(f => f.name).filter(n => Guest.parseName(n) && isPlay(n) && !all[n]).slice(-60).map(async n => { const b = await raw("play/" + n).then(x => x.ok ? x.json() : null).catch(() => null); if (b && typeof b === "object"){ all[n] = b; quick = Date.now(); } })); }
const whose = (s, b) => Guest.who(b.by), crew = s => [...new Set([...s.plants.flatMap(p => Array.isArray(p.helpers) ? p.helpers : []), ...Object.values(D.all || {}).map(b => Guest.who(b.by)), D.who].filter(Boolean))].slice(0, 12);   // the owner's list, and whoever typed a name
/* a visit on a fill-up day includes looking: a tank with fill-up days gets no extra "Measure and look" days */
const plan = s => s.items.filter(x => x.title !== "Measure and look" || !s.items.some(y => y.plant === x.plant && y.title === "Fill up the water"));
/* who comes when: one offers a day, the other says it is fine ({yes: the offer}); the first offer counts until it is taken back */
function days(s, from){ const back = new Set(Object.values(D.all || {}).map(b => b.ref).filter(Boolean)), took = {};
  for (const [name, b] of Object.entries(D.all || {}).sort((a, b) => a[0] < b[0] ? -1 : 1)) if (/-take-/.test(name) && !b.yes && !back.has(name) && !took[b.date]) took[b.date] = {name, own: (D.own || []).includes(name), who: whose(s, b), yes: Object.entries(D.all).find(([n, x]) => /-take-/.test(n) && x.yes === name)};
  return [...new Set(plan(s).filter(x => x.date >= from && !(D.done || {})[key(x)]).map(x => x.date))].sort().slice(0, 10).map(date => ({date, took: took[date]})); }
const localDay = at => new Date(at).toLocaleDateString("sv"), clock = at => Guest.day(localDay(at)) + ", " + new Date(at).toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"});
/* what happened so far, newest first: [when, text, whose] */
function sofar(s){
  const all = D.all || {}, back = new Set(Object.values(all).map(b => b.ref).filter(Boolean)), txt = x => String(x || "").slice(0, 500);
  return Object.entries(all).map(([name, b]) => { const n = Guest.parseName(name); if (!n || back.has(name) || isPlay(name) || localDay(n.at) < s.from || !s.plants.some(p => p.id === b.plant)) return null; const it = s.items.find(x => x.id === b.id) || (/^fill-\d{4}-\d\d-\d\d$/.test(b.id) ? {title: "Fill up the water"} : null), c = Guest.cards(s).find(c => c[0] === b.card);
    const t = n.kind === "tick" ? it && it.title : n.kind === "read" ? Object.keys(Guest.NAME).filter(k => b.values && typeof b.values[k] === "number").map(k => Guest.NAME[k] + " " + b.values[k]).join(", ") : n.kind === "up" || n.kind === "down" ? "One dose pH " + (n.kind === "up" ? "Up" : "Down") : n.kind === "note" ? "“" + txt(b.text) + "”" : n.kind === "help" ? "Needs help: " + (c ? c[1] : "") + (b.text ? ". “" + txt(b.text) + "”" : "") : null;
    return t ? {plant: b.plant, tick: n.kind === "tick" ? it.title : null, at: n.at, text: lab(b.plant) + t, own: (D.own || []).includes(name), who: whose(s, b), fill: n.kind === "tick" && it.title === "Fill up the water" ? b.plant : null} : null; }).filter(Boolean).sort((a, b) => a.at < b.at ? 1 : -1); }

/* ---- the page ---- */
const ph = id => { D.ph = D.ph || {}; if (!D.ph[id] || D.ph[id].date !== today()) D.ph[id] = {date: today(), st: {}}; return D.ph[id]; };
const vals = {}, keep = (id, el) => { el.value = vals[id] || ""; el.addEventListener("input", () => { vals[id] = el.value; }); return el; };   // typed but not sent: survives a redraw
const lab = id => D.sheet.plants.length > 1 ? D.sheet.plants.find(p => p.id === id).label + ": " : "";
const contact = () => D.sheet.contact ? h("p", null, "Owner: ", h("b", null, D.sheet.contact)) : null;
const key = x => x.id + "|" + x.date;
function render(){
  const s = D.sheet, T = today(), out = [], pic = s && plate(s.plate); $("#when").textContent = s ? Guest.day(s.from) + " to " + Guest.day(s.to) : ""; $("#intro").innerHTML = s && T <= s.to ? Guest.intro(s) : ""; $("#plate").hidden = !pic; if (pic) $("#plate").src = pic;
  if (!s){ $("#main").replaceChildren(h("div", {class: "fr box"}, loaded ? "Nothing here yet. The owner is still preparing this page." : "No connection. Please try again later.")); return status(); }
  if (T > s.to){ $("#main").replaceChildren(h("div", {class: "fr box"}, h("p", null, "The time is over. Thank you for your help!"), contact())); return status(); }
  if (T < s.from) out.push(h("div", {class: "fr box wait"}, "This starts on " + Guest.day(s.from) + ". Until then you can have a look."));
  const D1 = T < s.from ? s.from : T, done = D.done = D.done || {}, items = plan(s).filter(x => done[key(x)] ? done[key(x)].day === T : x.date <= D1);
  out.push(h("h2", null, D1 === T ? "Today, " + Guest.day(T) : Guest.day(D1)));
  const open = items.filter(x => !done[key(x)]).length;
  if (!items.length || !open) out.push(h("div", {class: "fr box fine"}, h("b", null, items.length ? "All done for today. Thank you!" : "Nothing to do today."), items.length ? null : " No need to come by."));
  for (const x of items){ const d = done[key(x)];
    out.push(h("div", {class: "fr box" + (d ? " done" : "")}, h("b", null, (d ? "✓ " : "") + lab(x.plant) + x.title), d ? null : Object.keys(done).some(k => done[k].title === x.title) ? h("details", null, h("summary", {class: "m"}, "How again?"), h("p", null, x.text)) : h("p", null, x.text),   // explained once, then on request
     
      d ? h("button", {type: "button", class: "link", onclick: () => undo(x)}, "Undo") : h("button", {type: "button", class: "main", disabled: T < s.from, onclick: () => { done[key(x)] = {day: T, title: x.title, name: send("tick", {plant: x.plant, id: x.id})}; save(); render(); }}, "Done"))); }
  const next = plan(s).filter(x => x.date > D1 && !done[key(x)]).map(x => x.date).sort()[0]; if (next) out.push(h("p", {class: "m"}, "Next: " + Guest.day(next) + "."));
  const C = crew(s), W = days(s, D1);
  const own = keep("who", h("input", {type: "text", maxlength: "20", autocomplete: "off", placeholder: C.length ? "or type your name" : "your name or nickname", "aria-label": "Your name"})), pick = n => { D.who = n; delete vals.who; save(); render(); };
  out.unshift(h("div", {class: "who", role: "group", "aria-label": "Who are you?"}, h("span", null, "Who are you?"), C.map(n => h("button", {type: "button", "aria-pressed": D.who === n ? "true" : "false", onclick: () => pick(D.who === n ? null : n)}, n)),
    D.who ? null : h("form", {onsubmit: e => { e.preventDefault(); const n = Guest.who(own.value); if (n) pick(C.find(c => c.toLowerCase() === n.toLowerCase()) || n); }}, own, h("button", {type: "submit"}, "That's me"))));
  const by = t => t.who || (t.own ? "You" : "The other one"), pid = s.plants[0].id, no = (t, text) => h("button", {type: "button", class: "link", onclick: () => { send("undo", {plant: pid, ref: t.name}); save(); render(); }}, text);
  if (W.length) out.push(h("h2", null, "Who can make it?"), h("div", {class: "fr b", id: "when-who"}, W.map(({date, took: t}) => h("div", {class: "day"}, h("b", null, Guest.day(date)), ...(!t ? [h("button", {type: "button", onclick: () => { send("take", {plant: pid, date}); render(); }}, "I could come")]
    : t.yes ? [h("span", null, "✓ " + by(t) + (t.own && !t.who ? " come" : " comes") + ", all agreed"), t.own ? no(t, "I can't after all") : null]
    : t.own ? [h("span", {class: "m"}, "You offered. Waiting for a nod."), no(t, "Never mind")]
    : [h("span", null, by(t) + " could come. Good for you?"), h("button", {type: "button", onclick: () => { send("take", {plant: pid, date, yes: t.name}); render(); }}, "Yes, thanks!")])))));
  const H = sofar(s), row = x => h("p", {class: "ev"}, h("span", {class: "m"}, clock(x.at) + (x.who ? " · " + x.who : x.own ? " · you" : "")), h("br"), x.text);
  if (H.length) out.push(h("h2", null, "So far"), h("div", {class: "fr", id: "sofar"}, H.slice(0, 5).map(row), H.length > 5 ? h("details", null, h("summary", {class: "m"}, "Earlier (" + (H.length - 5) + ")"), H.slice(5).map(row)) : null));
  for (const p of s.plants){ const f = H.find(x => x.fill === p.id); if (f && p.trip){ const by = new Date(f.at); by.setDate(by.getDate() + Math.max(1, Math.floor(p.trip.lasts))); out.push(h("p", null, h("b", null, lab(p.id) + "Next fill-up by " + Guest.day(by.toLocaleDateString("sv")) + "."))); } }
  if (s.note) out.push(h("div", {class: "fr b"}, h("p", null, h("b", null, "From me for this time: "), s.note)));
  for (const p of s.plants) if (p.water) out.push(part(Guest.come(p, s)), h("details", {class: "visit", open: !D.visits}, h("summary", null, h("h2", null, "Every visit" + (s.plants.length > 1 ? " · " + p.label : ""))), h("ol", {class: "plates"}, Guest.visit(p, s, true).map((v, i) => { const f = h("span"); f.innerHTML = HowTo.fig(v[2], v[3]); return h("li", null, f, h("div", null, h("b", null, (i + 1) + ". " + v[0]), v[1])); }))));
  for (const p of s.plants) out.push(logForm(p));
  out.push(h("h2", null, "Something is wrong?"), h("div", null, Guest.cards(s).map(c => h("button", {type: "button", "aria-expanded": D.card === c[0] ? "true" : "false", onclick: () => { D.card = D.card === c[0] ? null : c[0]; render(); }}, c[1]))));
  const c = Guest.cards(s).find(c => c[0] === D.card); if (c) out.push(help(c));
  out.push(contact(),
    part(Guest.about(s, true)), h("p", {class: "m"}, "Water, measure, report. Please never add anything else, no plant food. When in doubt, do less and ask."), GuestGame.draw({moves: Object.entries(D.all || {}).filter(x => isPlay(x[0])), me: D.me = D.me || Math.random().toString(36).slice(2, 8), send: b => { quick = Date.now(); send("play", b); render(); }}));
  $("#main").replaceChildren(...out.filter(Boolean)); status();
}
function undo(x){ const k = key(x), d = D.done[k], q = (D.queue || []).findIndex(e => e.name === d.name && !(sending && D.queue[0] === e)); delete D.done[k];
  if (q >= 0){ D.queue.splice(q, 1); delete (D.all || {})[d.name]; } else send("undo", {plant: x.plant, id: x.id, ref: d.name}); save(); render(); }
function help(c){ const t = keep("help", h("textarea", {rows: "2"})), pick = D.sheet.plants.length > 1 ? h("select", null, D.sheet.plants.map(p => h("option", {value: p.id}, p.label))) : null;
  return h("div", {class: "fr box wait"}, h("b", null, c[1]), h("p", null, c[2]), contact(), pick ? h("label", null, "Which one?", pick) : null, h("label", null, "What do you see? (optional)", t),
    h("button", {type: "button", class: "main", onclick: () => { send("help", {plant: pick ? pick.value : D.sheet.plants[0].id, card: c[0], text: t.value.trim().slice(0, 500)}); delete vals.help; D.card = null; render(); $("#state").scrollIntoView(); }}, "Note it for the owner"),
    h("p", {class: "m"}, "The owner sees this only when they open their app. If it is urgent, please call or write.")); }

/* v88 logging works like the app's own Log: what you did, numbers in two columns with the last values in grey, a note, one Save.
   Every number still gets a clear answer; pH far out leads into the guided steps */
const SHORT = {ph: "pH", ec: "EC", water: "Water °C", air: "Air °C", rh: "Humidity %", jar_rh: "Jar humidity %", gap: "Lamp to canopy cm", ppfd: "Light (PPFD)"};
const lastOf = (p, k) => { const L = Object.entries(D.all || {}).filter(([n, b]) => /-read-/.test(n) && b.plant === p.id && b.values && typeof b.values[k] === "number").sort((a, b) => a[0] < b[0] ? 1 : -1)[0]; return L ? L[1].values[k] : k === "gap" ? null : (p.now || {})[k]; };   // the owner's own gap is to the tallest tip, not the canopy
/* one thing done: it closes the open step for it, or stands alone when none is due */
const DID = [["fill", "Water: topped off", "Fill up the water"], ["look", "Had a look", "Measure and look"]];
const doneToday = (p, title) => sofar(D.sheet).some(x => x.plant === p.id && x.tick === title && localDay(x.at) === today());
function did(p, kind, title){ const x = D.sheet.items.find(x => x.plant === p.id && x.title === title && x.date <= today() && !(D.done || {})[key(x)]);
  if (x) D.done[key(x)] = {day: today(), title, name: send("tick", {plant: p.id, id: x.id})}; else if (kind === "fill") send("tick", {plant: p.id, id: "fill-" + today()}); else send("note", {plant: p.id, text: "Had a look."}); }
function logForm(p){
  const s = ph(p.id), box = h("div", {class: "log", id: "m-" + p.id}, h("h2", null, "Log" + (D.sheet.plants.length > 1 ? " · " + p.label : ""))), res = (D.res || {})[p.id], waiting = s.until && s.until > Date.now();
  if (res && res.day === today() && res.saved) box.append(h("div", {class: "fr box fine"}, h("b", null, "Saved. Thank you!")));
  if (res && res.day === today()) for (const r of res.list) box.append(h("div", {class: "fr box " + r.level}, h("b", null, Guest.NAME[r.k] + " " + r.v), h("p", null, r.text), r.level === "far" ? contact() : null));
  if (s.dose) return box.append(doseBox(p, s)), box;
  if (waiting) box.append(h("div", {class: "fr box wait", role: "timer"}, h("p", null, "Let it settle. Measure pH again in"), h("p", {class: "big", "data-until": s.until}, left(s.until)), h("p", null, "You can close this page meanwhile."), h("p", {class: "m"}, "Dose " + s.st.doses + " of at most " + p.ph.max + " today.")));
  else if (s.until && !s.after) box.append(h("div", {class: "fr box wait"}, h("b", null, "Now measure pH again."), " Stir the water first."));
  const inputs = {}, msg = h("p", {role: "alert"}), on = vals["did" + p.id] = vals["did" + p.id] || {}, early = today() < D.sheet.from;
  box.append(h("p", {class: "lab"}, "What did you do?"), h("div", {class: "who"}, DID.filter(d => p.water || d[0] === "look").map(([k, t, title]) => { const was = doneToday(p, title); return h("button", {type: "button", disabled: was, "aria-pressed": was || on[k] ? "true" : "false", onclick: e => { on[k] = !on[k]; e.currentTarget.setAttribute("aria-pressed", String(on[k])); }}, (was ? "✓ " : "") + t); })));
  const F = h("div", {class: "fields"}); for (const k of Object.keys(Guest.on(p, today()))){ if (k === "ph" && waiting) continue; const l = lastOf(p, k);
    F.append(h("label", null, SHORT[k], inputs[k] = keep(p.id + k, h("input", {type: "text", inputmode: "decimal", autocomplete: "off", placeholder: l != null ? l : "–"})))); }
  const note = keep("note" + p.id, h("textarea", {rows: "3", placeholder: "Leaves, roots, smell, anything odd"}));
  if (F.firstChild) box.append(h("p", {class: "m"}, "Fill what you measured, skip the rest. Grey numbers are the last values."), F);
  box.append(h("label", null, "Note", note), h("p", {class: "m"}, "The owner reads it, and so does everyone with this link."));
  box.append(h("button", {type: "button", class: "main save", disabled: early, onclick: () => { const v = {}, bad = [];
    for (const [k, i] of Object.entries(inputs)){ const t = i.value.trim().replace(",", "."); if (!t) continue; const x = /^\d+(\.\d+)?$/.test(t) ? +t : NaN, L = Guest.LIMIT[k]; if (!(x >= L[0] && x <= L[1])) bad.push(SHORT[k]); else v[k] = x; }
    if (bad.length){ msg.textContent = bad.join(", ") + ": this number cannot be right. Please check the display and type it again."; return; }
    const text = note.value.trim().slice(0, 500), acts = DID.filter(d => on[d[0]]), num = Object.keys(v).length; if (!num && !text && !acts.length){ msg.textContent = "Tap what you did, or fill in a number or a note."; return; }
    for (const k of Object.keys(inputs)) delete vals[p.id + k]; delete vals["note" + p.id]; delete vals["did" + p.id];
    D.done = D.done || {}; for (const [k, , title] of acts) did(p, k, title);
    const list = Object.entries(v).map(([k, x]) => { if (k !== "ph") return Object.assign({k, v: x}, Guest.verdict(k, x, Guest.on(p, today())[k], p));
      const r = Guest.phStep(s.st, x, p); s.st = r.st; s.after = true; s.last = x; s.dose = r.do === "dose" ? {dir: r.dir, ml: r.ml, bottle: r.bottle, n: r.n} : null;
      return {k, v: x, level: r.do === "fine" ? "fine" : r.do === "again" ? "wait" : "far", text: r.text}; });
    if (num) send("read", {plant: p.id, values: v}); if (text) send("note", {plant: p.id, text});
    D.res = Object.assign({}, D.res, {[p.id]: {day: today(), list, saved: !num}}); save(); render(); $("#m-" + CSS.escape(p.id)).scrollIntoView(); }}, "Save"), msg);
  if (!p.water && Guest.NOW(p)) box.append(h("p", {class: "m"}, Guest.NOW(p)));
  if (!p.water && p.ranges.gap) box.append(h("p", {class: "m"}, Guest.LAMP(p)));
  return box;
}
function doseBox(p, s){ const d = s.dose;
  return h("div", {class: "fr box wait"}, h("b", null, "Dose " + d.n + " of at most " + p.ph.max + " today"), h("p", {class: "safe"}, Guest.SAFE), h("ol", null, Guest.doseSteps(d.bottle, d.ml, p.ph.wait).map(x => h("li", null, x))),
    h("button", {type: "button", class: "main", onclick: () => { s.st = Guest.dosed(s.st, d.dir); s.until = Date.now() + p.ph.wait * 6e4; s.after = false; s.dose = null; D.res = {}; (D.mine = D.mine || []).push(send(d.dir > 0 ? "up" : "down", {plant: p.id, before: s.last})); save(); render(); $("#m-" + CSS.escape(p.id)).scrollIntoView(); }}, "I added " + d.ml + " ml"),
    h("button", {type: "button", onclick: () => { s.dose = null; s.st.stop = true; send("note", {plant: p.id, text: "pH " + s.last + " was outside the safe zone; I added nothing."}); save(); render(); }}, "I added nothing"), h("p", {class: "m"}, "Not sure? Add nothing and contact the owner. That is always okay."), contact()); }
const left = t => { const x = Math.max(0, Math.ceil((t - Date.now()) / 1000)); return Math.floor(x / 60) + ":" + String(x % 60).padStart(2, "0"); };
setInterval(() => { const e = $("[data-until]"); if (e){ const t = +e.dataset.until; if (t <= Date.now()) render(); else e.textContent = left(t); } if ((D.queue || []).length && navigator.onLine && Date.now() % 30000 < 1000) flush(); }, 1000);
let beat = 0; setInterval(() => { if (document.visibilityState === "visible" && navigator.onLine && (Date.now() - quick < 3e5 || ++beat % 6 === 0)) load(); }, 10000);   // the other phone's entries: every minute, faster while they play
addEventListener("online", load); $("#state").addEventListener("click", load);
document.addEventListener("visibilitychange", () => { const a = document.activeElement; if (document.visibilityState === "visible" && !(a && /INPUT|TEXTAREA/.test(a.tagName))) load(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (D.sheet) render(); load();
})();
