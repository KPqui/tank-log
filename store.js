/* Flowerphile · store.js: saving, syncing, the outbox and backups. `app` = what it needs from app.js:
     S, today, loadAll, setSync, sortLogs, version() and ghost() (GitHub's answer about a repo). */
window.Store = function(app){
"use strict";
const {S, today, loadAll, setSync, sortLogs} = app, CFG_KEY = "tanklog-cfg";
/* ---------- GitHub store ---------- */
function loadCfg(){ try { return JSON.parse(localStorage.getItem(CFG_KEY) || "null"); } catch(e){ return null; } }
function saveCfg(c){ try { c ? localStorage.setItem(CFG_KEY, JSON.stringify(c)) : localStorage.removeItem(CFG_KEY); } catch(e){} }
function b64enc(str){ const b = new TextEncoder().encode(str); let s = ""; for (let i=0;i<b.length;i+=0x8000) s += String.fromCharCode.apply(null, b.subarray(i,i+0x8000)); return btoa(s); }
function b64dec(b64){ const bin = atob(b64.replace(/\n/g,"")); const b = new Uint8Array(bin.length); for (let i=0;i<bin.length;i++) b[i] = bin.charCodeAt(i); return new TextDecoder().decode(b); }

/* ---------- storage: GitHub repo (S.cfg {owner, repo, token}) or this phone only (S.cfg {mode:"local"}) ----------
   Try mode keeps every file in the phone's IndexedDB under the same paths the repo uses (plants.json, media/…),
   so the rest of the app doesn't care where data lives. Browsers may clear site data, so Settings offers a backup file. */
const isLocal = () => !!(S.cfg && S.cfg.mode === "local");
let idbP = null;
function idb(){ if (!idbP) idbP = new Promise((res, rej) => { const r = indexedDB.open("flowerphile-local", 1); r.onupgradeneeded = () => r.result.createObjectStore("files"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); return idbP; }
async function lget(path){ const db = await idb(); return new Promise((res, rej) => { const q = db.transaction("files").objectStore("files").get(path); q.onsuccess = () => res(q.result === undefined ? null : q.result); q.onerror = () => rej(q.error); }); }
async function lput(path, v){ const db = await idb(); return new Promise((res, rej) => { const t = db.transaction("files", "readwrite"); t.objectStore("files").put(v, path); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
async function lall(){ const db = await idb(); return new Promise((res, rej) => { const out = {}, q = db.transaction("files").objectStore("files").openCursor(); q.onsuccess = () => { const c = q.result; if (c){ out[c.key] = c.value; c.continue(); } else res(out); }; q.onerror = () => rej(q.error); }); }
async function lclear(){ const db = await idb(); return new Promise((res, rej) => { const t = db.transaction("files", "readwrite"); t.objectStore("files").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
async function startLocal(){
  S.cfg = {mode:"local", since:new Date().toISOString()}; saveCfg(S.cfg); forget();
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch(e){}   // ask the browser not to clear it
  await loadAll(); location.hash = S.plants.length ? "#today" : "#plant-new";
}
/* backup: every file as JSON (photos and sensor files base64), one download; restore writes them back */
async function makeBackup(withMedia){
  const files = {}; let missed = 0;
  if (isLocal()){ const all = await lall(); for (const [k, v] of Object.entries(all)){ if (v instanceof Blob){ if (withMedia) files[k] = {b64: await blobToB64(v), type: v.type}; } else files[k] = {json: v}; } }
  else { for (const f of Object.keys(FILES)){ const d = (await getJSON(f)).data; if (d != null) files[f] = {json: d}; }
    if (withMedia) for (const l of S.logs) for (const pth of (l.photos || []).concat(l.files || [])){ try { const r = await api(pth, null, "application/vnd.github.raw"); if (!r.ok) throw 0; const b = await r.blob(); files[pth] = {b64: await blobToB64(b), type: b.type}; } catch(e){ missed++; } } }
  const blob = new Blob([JSON.stringify({app:"flowerphile", version:app.version(), made:new Date().toISOString(), files})], {type:"application/json"});
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "flowerphile-backup-" + today() + ".json"; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return {n: Object.keys(files).length, missed};
}
/* Puts a backup into the store in use. An online store must be private, and nothing in it is ever overwritten: every file
   there has to be empty or already the same, so a restore that was cut off can simply be started again. Only the few answers
   of the first questions (profile.json) give way. plants.json goes last: without plants the app adds nothing by itself. */
async function restoreBackup(file, say){
  let j = null; try { j = JSON.parse(await file.text()); } catch(e){}
  if (!j || j.app !== "flowerphile" || !j.files) throw new Error("Not a Flowerphile backup");
  const all = Object.entries(j.files), lists = all.filter(([k, v]) => v.json !== undefined), media = all.filter(([k, v]) => v.json === undefined && v.b64);
  if (isLocal()){
    for (const [k, v] of lists) await lput(k, v.json);
    for (const [k, v] of media) await lput(k, await (await fetch("data:" + (v.type || "application/octet-stream") + ";base64," + v.b64)).blob());
  } else {
    if (!S.cfg) throw new Error("Connect a store or start try mode first");
    if (all.some(([k]) => !(k in FILES) && !/^media\/[\w./-]+$/.test(k) || k.includes(".."))) throw new Error("This backup has files Flowerphile doesn't know");
    if ((await obAll()).length) throw new Error("Some changes are not uploaded yet. Sync first, then restore");
    const r = await app.ghost(S.cfg, ""); if (!r.ok) throw new Error("The store can't be reached");
    if (!(await r.json()).private) throw new Error("This store is public. Your data only goes into a private one");
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), blank = d => d == null || typeof d !== "object" || !Object.keys(d).length, todo = [];
    for (const [k, v] of lists){ const {data, sha} = await getJSON(k); if (same(data, v.json)) continue;
      if (!blank(data) && k !== "profile.json") throw new Error("This store already has entries. Restore needs an empty one, so nothing is overwritten");
      todo.push([k, v.json, sha]); }
    todo.sort((a, b) => (a[0] === "plants.json") - (b[0] === "plants.json"));
    let n = 0; const step = () => say && say("Restoring… " + (++n) + " of " + (media.length + todo.length));
    for (const [k, v] of media){ step(); const w = await putB64(k, v.b64, null, "restore " + k);
      if (!w.ok && !(w.status === 422 && (await api(k)).ok)) throw new StoreError("http", w.status); }
    for (const [k, d, sha] of todo){ step(); const w = await putB64(k, b64enc(JSON.stringify(d, null, 1)), sha, "restore " + k); if (!w.ok) throw new StoreError("http", w.status); }
    forget();
  }
  imgCache.clear(); await loadAll(); return all.length;
}

/* a request on a bad connection gives up instead of hanging forever */
const net = (url, init, ms) => fetch(url, Object.assign(AbortSignal.timeout ? {signal: AbortSignal.timeout(ms || 3e4)} : {}, init));
function api(path, init, accept){
  const c = S.cfg;
  return net("https://api.github.com/repos/"+encodeURIComponent(c.owner)+"/"+encodeURIComponent(c.repo)+"/contents/"+path, Object.assign({cache:"no-store"}, init, {
    headers: Object.assign({ Authorization:"Bearer "+c.token, Accept: accept || "application/vnd.github+json", "X-GitHub-Api-Version":"2022-11-28" }, (init && init.headers) || {})
  }), 6e4);
}
class StoreError extends Error { constructor(code, status){ super(code); this.code = code; this.status = status; } }
async function getJSON(path){
  if (isLocal()) return {data: await lget(path), sha: "local"};
  const r = await api(path);
  if (r.status === 404) return {data:null, sha:null};
  if (r.status === 401 || r.status === 403) throw new StoreError("auth", r.status);
  if (!r.ok) throw new StoreError("http", r.status);
  const j = await r.json();
  let text = j.content ? b64dec(j.content) : "";
  if (!text && j.size > 0){ const raw = await api(path, null, "application/vnd.github.raw"); text = await raw.text(); }
  return {data: text ? JSON.parse(text) : null, sha:j.sha};
}
async function putB64(path, b64, sha, message){
  const body = {message, content:b64}; if (sha) body.sha = sha;
  const r = await api(path, {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)});
  if (r.status === 401 || r.status === 403) throw new StoreError("auth", r.status);
  return r;
}
/* ---------- outbox: a change that can't reach the store is kept on this phone (IndexedDB) and uploaded later ----------
   mutate and uploadFiles try the store first; without an answer in time, or on any error, the change (outbox.js) or the
   photo waits here. While something waits, new changes line up behind it. loadAll uploads the outbox, then reads; what
   still waits is laid over what was read. Items belong to one store, so another store never gets them.
   LAST = each file as last read or written (JSON): the base a waiting change is worked out from. */
const LAST = {}, FILES = {"plants.json":"plants","tasks.json":"tasks","logs.json":"logs","changes.json":"changes","tips.json":"tips","strains.json":"strains","library.json":"library","experiments.json":"experiments","sensors.json":"smeta","profile.json":"profile","guest.json":"guest"};
const clone = v => v == null ? null : JSON.parse(JSON.stringify(v)), last = path => JSON.parse(LAST[path] || "null");
let obP = null;
function obDb(){ if (!obP) obP = new Promise((res, rej) => { const r = indexedDB.open("flowerphile-outbox", 1); r.onupgradeneeded = () => r.result.createObjectStore("items", {keyPath:"n", autoIncrement:true}); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }).catch(e => { obP = null; throw e; }); return obP; }
async function obRun(mode, f){ const db = await obDb(); return new Promise((res, rej) => { const t = db.transaction("items", mode), q = f(t.objectStore("items")); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); }); }
const forget = () => { for (const k of Object.keys(LAST)) delete LAST[k]; };   // another store: its files start from nothing
const storeKey = () => (S.cfg.owner + "/" + S.cfg.repo).toLowerCase();
async function obAll(){ if (!S.cfg || isLocal()){ S.pend = 0; return []; } const k = storeKey(), L = (await obRun("readonly", o => o.getAll())).filter(x => x.store === k); S.pend = L.length; return L; }
async function obAdd(item){
  await obRun("readwrite", o => o.add(Object.assign({store: storeKey(), at: new Date().toISOString()}, item))); S.pend++;
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch(e){} }
const obDel = n => obRun("readwrite", o => o.delete(n));
/* the store's answer, or an error after `ms`; a write that still lands later does no harm, changes can be applied twice */
const patience = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new StoreError("slow")), ms))]);
let flushing = null;
function flushOutbox(){ return flushing || (flushing = flushRun().finally(() => { flushing = null; })); }
async function flushRun(){
  let err = null; const stop = e => { err = e; if (!e.status || e.code === "auth") throw e; };   // no answer or no access: later; one refused item doesn't block the rest
  const items = await obAll(), cfg = S.cfg, moved = () => { if (S.cfg !== cfg) throw new StoreError("moved"); };
  for (const x of items.filter(x => x.blob)) try { moved();
    const r = await putB64(x.path, await blobToB64(x.blob), null, "media " + x.path);
    if (!r.ok && !(r.status === 422 && (await api(x.path)).ok)) throw new StoreError("http", r.status);
    await obDel(x.n); } catch(e){ stop(e); }
  for (const path of new Set(items.filter(x => x.op).map(x => x.path))) try { moved(); const mineOps = items.filter(x => x.op && x.path === path);
    LAST[path] = JSON.stringify(await mutateNow(path, d => mineOps.reduce((a, x) => Outbox.apply(a, x.op), d), mineOps.length === 1 ? mineOps[0].message : "saved offline: " + mineOps.length + " changes"));
    for (const x of mineOps) await obDel(x.n); } catch(e){ stop(e); }
  await obAll(); if (err) throw err;
}
/* what the app shows = the files as last read + everything still waiting */
function showFiles(waiting){
  for (const [path, k] of Object.entries(FILES)){
    const ops = waiting.filter(x => x.op && x.path === path); if (ops.length) LAST[path] = JSON.stringify(ops.reduce((a, x) => Outbox.apply(a, x.op), last(path)));
    if (!(path in LAST)) continue; const d = last(path);
    S[k] = k === "smeta" || k === "profile" || k === "guest" ? d : k === "logs" ? sortLogs(d) : k === "changes" ? (d || []).sort((a, b) => (b.date || "").localeCompare(a.date || "")) : d || []; }
}
async function mutate(path, fn, message){
  if (isLocal()){ const next = fn(await lget(path)); await lput(path, JSON.parse(JSON.stringify(next))); return next; }
  let err = null; const waits = await obAll().then(L => L.length > 0, () => false);
  if (!waits) try { const next = await patience(mutateNow(path, fn, message), 12e3); LAST[path] = JSON.stringify(next); return next; } catch(e){ err = e; }
  if (!(path in LAST)) throw err || new StoreError("http");
  const base = last(path), next = fn(clone(base)), op = Outbox.diff(base, next);
  if (op === undefined) throw err || new StoreError("http");
  if (op) await obAdd({path, op, message});
  LAST[path] = JSON.stringify(next);
  if (waits) flushOutbox().then(() => setSync("Uploaded"), () => {});
  return next;
}
async function mutateNow(path, fn, message){
  for (let i = 0; i < 4; i++){
    const {data, sha} = await getJSON(path);
    const next = fn(data);
    const r = await putB64(path, b64enc(JSON.stringify(next, null, 1)), sha, message);
    if (r.ok) return next;
    if (r.status !== 409 && r.status !== 422) throw new StoreError("http", r.status);
    await new Promise(res => setTimeout(res, 400 + i*400));
  }
  throw new StoreError("conflict");
}
function blobToB64(blob){ return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.onerror = rej; fr.readAsDataURL(blob); }); }
async function shrink(file){
  try {
    const bmp = await createImageBitmap(file, {imageOrientation:"from-image"});
    const max = 1600, sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width*sc); c.height = Math.round(bmp.height*sc);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(b => res(b || file), "image/jpeg", 0.8));
  } catch(e){ return file; }
}
const isCsv = f => /\.csv$/i.test(f.name || "") || /csv/.test(f.type || "");
async function uploadFiles(list, kind){
  const out = []; let n = 0;
  for (const f of list){
    n++;
    const stamp = new Date().toISOString(), csv = isCsv(f), img = !csv && /^image\//.test(f.type || "");
    const ext = csv ? "csv" : img ? "jpg" : ((f.name || "").match(/\.([a-z0-9]{1,5})$/i) || [, "txt"])[1].toLowerCase();   // A3: other data keeps its own format
    const blob = csv || !img ? f : await shrink(f);
    const base = !img && f.name ? f.name.replace(/[^\w.-]+/g,"_").replace(/\.[a-z0-9]{1,5}$/i,"") : kind;
    const path = "media/" + stamp.slice(0,10) + "/" + stamp.replace(/[:.]/g,"-") + "-" + n + "-" + base + "." + ext;
    if (blob.size > 20e6) throw new StoreError("too_large");
    if (isLocal()){ await lput(path, blob); out.push(path); continue; }
    let sent = false;
    if (!(await obAll().catch(() => [])).length) try { sent = (await patience(putB64(path, await blobToB64(blob), null, "media " + path), 25e3)).ok; } catch(e){}
    if (!sent) await obAdd({path, blob});
    out.push(path);
  }
  return out;
}
const imgCache = new Map();
function mediaUrl(path){
  if (imgCache.has(path)) return imgCache.get(path);
  const p = (isLocal() ? lget(path) : obAll().catch(() => []).then(L => (L.find(x => x.blob && x.path === path) || {}).blob || api(path, null, "application/vnd.github.raw").then(r => r.ok ? r.blob() : null))).then(b => b instanceof Blob ? URL.createObjectURL(b) : null).catch(() => null);
  imgCache.set(path, p); return p;
}
/* one line for the change list; its id is made once, so a second try can't add it twice */
async function noteChange(run, src, text, message){
  const T = today(), row = {id:"c-" + T.replace(/-/g, "") + "-n" + Math.random().toString(36).slice(2, 8), run, date:T, src, text};
  S.changes = (await mutate("changes.json", L => (L || []).filter(x => !x || x.id !== row.id).concat(row), message)).slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}
return {isLocal, loadCfg, saveCfg, startLocal, lget, lclear, makeBackup, restoreBackup, net, api, StoreError, getJSON, b64enc, b64dec, clone, LAST, FILES, forget, storeKey, obAll, flushOutbox, showFiles, mutate, mutateNow, putB64, uploadFiles, blobToB64, isCsv, imgCache, mediaUrl, noteChange};
};
