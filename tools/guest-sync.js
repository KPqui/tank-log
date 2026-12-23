/* What the owner's phone does for the guest page, for an unattended run: takes the guests' entries into logs.json and
   writes a fresh plan (steps.json). It opens the real app in a browser on local clones, so there is one set of rules.
   node tools/guest-sync.js <clone of the data store> <clone of the guest store>   then commit and push what changed.
   Only logs.json, guest-seen.json (entries already taken over) and steps.json are ever written. Needs Playwright. */
const fs = require("fs"), path = require("path"), http = require("http"), {chromium} = require("playwright");
const [data, helper] = process.argv.slice(2).map(d => d && path.resolve(d)), APP = path.join(__dirname, "..");
if (!data || !helper || !fs.existsSync(data + "/guest.json")) { console.error("usage: guest-sync.js <data store> <guest store>"); process.exit(2); }
const TYPE = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".woff2": "font/woff2"}, HEAD = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"};
const inside = (dir, f) => { const p = path.resolve(dir, f); return p === dir || p.startsWith(dir + path.sep) ? p : null; }, SEEN = data + "/guest-seen.json", read = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch(e){ return null; } };
(async () => {
  const g = read(data + "/guest.json"), T = new Date().toLocaleDateString("sv", {timeZone: "Europe/Berlin"}); if (!g.on || T > g.to) return console.log("nobody is away: nothing to do");
  const srv = http.createServer((q, r) => { const f = inside(APP, "." + decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html")); if (!f || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": TYPE[path.extname(f)] || "application/octet-stream"}); r.end(fs.readFileSync(f)); });
  await new Promise(r => srv.listen(0, "127.0.0.1", r)); const br = await chromium.launch(); let plan = null, looked = false;
  try {
    const c = await br.newContext({timezoneId: "Europe/Berlin", serviceWorkers: "block"}), before = (read(data + "/logs.json") || []).length;
    await c.route(/^https:/, rt => { const q = rt.request(), u = new URL(q.url()), send = (status, body) => rt.fulfill({status, headers: HEAD, body: body == null ? "{}" : body}); if (u.host !== "api.github.com") return rt.abort(); if (q.method() === "OPTIONS") return send(204, "");
      const m = /^\/repos\/local\/(data|guest)\/contents\/(.*)$/.exec(decodeURIComponent(u.pathname)); if (!m) return send(404); const dir = m[1] === "data" ? data : helper, f = inside(dir, m[2]); if (!f) return send(404);
      if (q.method() === "PUT") { const b = Buffer.from(q.postDataJSON().content, "base64"); if (m[1] === "data" && m[2] === "logs.json") fs.writeFileSync(f, b); if (m[1] === "guest" && m[2] === "steps.json") { fs.writeFileSync(f, b); plan = "updated"; } return send(200, '{"content":{"sha":"s"}}'); }
      if (m[1] === "guest" && m[2] === "steps.json") looked = true; if (!fs.existsSync(f)) return send(404);
      if (fs.statSync(f).isDirectory()) return send(200, JSON.stringify(fs.readdirSync(f).map(name => ({name, size: fs.statSync(f + "/" + name).size}))));
      const b = fs.readFileSync(f); return send(200, /raw/.test(q.headers().accept || "") ? b : JSON.stringify({content: b.toString("base64"), size: b.length, sha: "s"})); });
    await c.addInitScript(seen => { if (!localStorage.getItem("ff-guest")) { localStorage.setItem("tanklog-cfg", JSON.stringify({owner: "local", repo: "data", token: "none"})); localStorage.setItem("ff-guest", JSON.stringify({owner: "local", repo: "guest", token: "none-guest", seen})); } }, (read(SEEN) || {}).seen || []);
    const p = await c.newPage(), errs = []; p.on("pageerror", e => errs.push(e.message)); await p.goto("http://127.0.0.1:" + srv.address().port + "/");
    for (let i = 0; i < 40 && !looked; i++) { await p.waitForTimeout(500); if (i % 6 === 5) await p.evaluate(() => { const b = document.querySelector("#sync"); if (b) b.click(); }); }
    await p.waitForTimeout(2500); const gk = await p.evaluate(() => JSON.parse(localStorage.getItem("ff-guest"))); if (!looked || gk.err || errs.length) throw new Error(gk.err || errs[0] || "the app never reached the guest store");
    fs.writeFileSync(SEEN, JSON.stringify({seen: gk.seen || []}, null, 1) + "\n");
    console.log("guest entries added to the log: " + ((read(data + "/logs.json") || []).length - before) + " · plan " + (plan || "already current"));
  } finally { await br.close(); srv.close(); }
})().catch(e => { console.error("guest-sync failed: " + e.message); process.exit(1); });
