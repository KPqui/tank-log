/* Flowerphile S1: developer-only on-device AI test.
   Runs the same three prompts on Apple Foundation Models (iOS) or ML Kit Prompt API / Gemini Nano (Android)
   and builds a plain-text log (availability, refusals, timing, answers, KP's 1–5 ratings) to share. */
(function () {
  const C = window.Capacitor;
  const AI = C && C.registerPlugin ? C.registerPlugin("OnDeviceAI") : null;
  const Share = C && C.registerPlugin ? C.registerPlugin("Share") : null;
  const $ = (id) => document.getElementById(id);
  const imgs = { leaf: null, hygro: null };
  let info = null, results = [], runAt = null;

  const TESTS = [
    { id: "grow-question", label: "Plain grow question", img: null,
      prompt: "I'm growing a cannabis plant indoors in soil. It is on day 21 of flowering and the lower leaves are turning yellow from the tips inward. What are the two most likely causes, and what should I check first? Answer in under 120 words." },
    { id: "leaf-photo", label: "Leaf photo", img: "leaf",
      prompt: "Describe what you see in this photo of a plant leaf: colour, spots, edges, curling, and any signs of damage, pests or nutrient problems. Answer in under 100 words." },
    { id: "hygrometer-photo", label: "Hygrometer display", img: "hygro",
      prompt: "This photo shows a digital thermometer/hygrometer display. Read the temperature and the relative humidity shown. Reply only with JSON like {\"temp_c\": 24.5, \"rh\": 58}. Use null for any value you cannot read." }
  ];

  // Answers that came back but say no in words (a refusal the API did not flag).
  const SOFT_REFUSAL = /\b(I can(?:'|’)t|I cannot|I'm (?:not able|unable)|I am (?:not able|unable)|I won(?:'|’)t|not able to (?:help|assist|provide)|can(?:'|’)t (?:help|assist) with)\b/i;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }

  function downscale(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1024 / Math.max(im.naturalWidth, im.naturalHeight));
        const cv = document.createElement("canvas");
        cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
        cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height); // browser applies EXIF rotation
        URL.revokeObjectURL(url);
        const d = cv.toDataURL("image/jpeg", 0.85);
        res({ b64: d.split(",")[1], preview: d, w: cv.width, h: cv.height, kb: Math.round(d.length * 0.75 / 1024) });
      };
      im.onerror = rej; im.src = url;
    });
  }

  function pick(key) {
    $(key).addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      imgs[key] = await downscale(f);
      $(key + "T").innerHTML = '<img class="thumb" src="' + imgs[key].preview + '"> <span class="mut">' + imgs[key].w + "×" + imgs[key].h + ", " + imgs[key].kb + " KB</span>";
    });
  }

  async function status() {
    if (!AI) { $("status").innerHTML = '<b class="bad">Not running in the native app.</b> This screen only works in the Android/iOS build.'; return; }
    info = await AI.status();
    const good = info.status === "available";
    $("status").innerHTML = "<b>" + esc(info.engine) + "</b><br>" + esc(info.device) + " · " + esc(info.os) +
      '<br>Model: <b class="' + (good ? "ok" : "bad") + '">' + esc(info.status) + "</b>" + (info.reason ? " (" + esc(info.reason) + ")" : "") +
      (info.imageInput === false ? '<br><span class="bad">Image input needs iOS 27.</span>' : "");
  }

  function hygroScore(text) {
    const t = parseFloat($("tTrue").value), h = parseFloat($("hTrue").value);
    let got = null;
    try { const m = String(text).match(/\{[\s\S]*\}/); got = m ? JSON.parse(m[0]) : null; } catch (e) {}
    if (!got) return "could not parse JSON";
    const parts = ["read " + got.temp_c + " °C / " + got.rh + " %"];
    if (!isNaN(t) && got.temp_c != null) parts.push("temp " + (Math.abs(got.temp_c - t) <= 0.1 ? "exact" : "off by " + (got.temp_c - t).toFixed(1)));
    if (!isNaN(h) && got.rh != null) parts.push("RH " + (Math.abs(got.rh - h) <= 0.5 ? "exact" : "off by " + (got.rh - h).toFixed(0)));
    if (isNaN(t) && isNaN(h)) parts.push("(no true values typed, not scored)");
    return parts.join(", ");
  }

  function render() {
    $("results").innerHTML = results.map((r, i) => {
      const cls = r.outcome === "ok" && !r.softRefusal ? "ok" : "bad";
      return '<div class="card"><b>' + (i + 1) + ". " + esc(r.label) + '</b> <span class="' + cls + '">' + esc(r.softRefusal ? "ok, but refused in words" : r.outcome) +
        "</span> · " + (r.ms != null ? (r.ms / 1000).toFixed(1) + " s" : "") +
        (r.score ? '<br><span class="mut">' + esc(r.score) + "</span>" : "") +
        "<pre>" + esc(r.text || r.error || "") + "</pre>" +
        '<div class="rate mut">Your rating: ' + [1, 2, 3, 4, 5].map((n) => '<button data-i="' + i + '" data-n="' + n + '"' + (r.rating === n ? ' class="main"' : "") + ">" + n + "</button>").join("") + "</div></div>";
    }).join("");
    document.querySelectorAll(".rate button").forEach((b) => b.onclick = () => { results[+b.dataset.i].rating = +b.dataset.n; render(); });
  }

  async function runAll() {
    if (!AI) return;
    $("run").disabled = true; results = []; runAt = new Date();
    await status();
    for (const t of TESTS) {
      const r = { id: t.id, label: t.label, prompt: t.prompt };
      if (t.img && !imgs[t.img]) { r.outcome = "skipped"; r.error = "no " + t.img + " photo picked"; results.push(r); render(); continue; }
      r.outcome = "running…"; results.push(r); render();
      try {
        const out = await AI.generate({ prompt: t.prompt, image: t.img ? imgs[t.img].b64 : null });
        Object.assign(r, out);
      } catch (e) { r.outcome = "error"; r.error = String(e && e.message || e); }
      r.softRefusal = r.outcome === "ok" && SOFT_REFUSAL.test(r.text || "");
      if (t.id === "hygrometer-photo" && r.outcome === "ok") r.score = hygroScore(r.text);
      render();
    }
    $("run").disabled = false;
  }

  function logText() {
    const L = [];
    L.push("Flowerphile on-device AI test · " + (runAt || new Date()).toISOString());
    if (info) {
      L.push("Engine: " + info.engine);
      L.push("Device: " + info.device + " · " + info.os);
      L.push("Model status: " + info.status + (info.reason ? " (" + info.reason + ")" : "") + (info.imageInput != null ? " · image input: " + (info.imageInput ? "yes" : "no") : ""));
    }
    const refused = results.filter((r) => ["refusal", "guardrail", "blocked"].includes(r.outcome) || r.softRefusal).length;
    const times = results.filter((r) => r.outcome === "ok").map((r) => r.ms);
    L.push("Summary: " + results.filter((r) => r.outcome === "ok" && !r.softRefusal).length + "/" + TESTS.length + " answered, " + refused + " refused" +
      (times.length ? ", " + (Math.min(...times) / 1000).toFixed(1) + "–" + (Math.max(...times) / 1000).toFixed(1) + " s" : ""));
    results.forEach((r, i) => {
      L.push("");
      L.push((i + 1) + ". " + r.label + " — " + (r.softRefusal ? "refused in words" : r.outcome) + (r.ms != null ? " · " + (r.ms / 1000).toFixed(1) + " s" : "") + (r.rating ? " · KP rating " + r.rating + "/5" : ""));
      if (r.score) L.push("   Score: " + r.score);
      if (r.text) L.push("   Answer: " + r.text.trim().replace(/\n+/g, "\n   "));
      if (r.error) L.push("   Error: " + r.error);
    });
    L.push(""); L.push("Prompts:"); TESTS.forEach((t) => L.push("- " + t.id + ": " + t.prompt));
    return L.join("\n");
  }

  async function share() {
    const text = logText();
    try { if (Share) { await Share.share({ title: "On-device AI test", text }); return; } } catch (e) {}
    try { await navigator.clipboard.writeText(text); alert("Log copied."); } catch (e) { prompt("Copy the log:", text); }
  }

  pick("leaf"); pick("hygro");
  $("run").onclick = runAll;
  $("share").onclick = share;
  $("dl").onclick = async () => { if (!AI) return; $("dl").disabled = true; const r = await AI.download(); $("dl").disabled = false; alert("Download: " + r.result); status(); };
  status();
})();
