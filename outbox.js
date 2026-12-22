/* Flowerphile · outbox.js — changes that couldn't reach the store yet (pure functions, no DOM, no storage).
     Outbox.diff(base, next)  → what changed as a small op, null = nothing changed, undefined = can't be expressed
     Outbox.apply(data, op)   → the op put onto newer data; doing it twice gives the same result
   Files are lists of rows with an `id`, or one plain object (sensors.json, profile.json, feedback-notes.json).
   shortcut: a changed field is replaced whole (e.g. a log's replies); merge inside fields once two phones log at the same time. */
(function(){
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  function fields(a, b){                                  // {set, del} from object a to b, or null
    const set = {}, del = [];
    for (const k of Object.keys(b)) if (b[k] !== undefined && !same(a[k], b[k])) set[k] = copy(b[k]);
    for (const k of Object.keys(a)) if (b[k] === undefined) del.push(k);
    return Object.keys(set).length || del.length ? {set, del} : null;
  }
  function diff(base, next){
    if (!Array.isArray(next)){
      if (!next || typeof next !== "object" || Array.isArray(base)) return undefined;
      const f = fields(base || {}, next); return f && Object.assign({obj: true}, f); }
    base = base || []; if (!Array.isArray(base)) return undefined;
    const noId = L => L.filter(x => !x || x.id == null); if (!same(noId(base), noId(next))) return undefined;
    const was = new Map(base.filter(x => x && x.id != null).map(x => [x.id, x])), now = new Set(), add = [], edit = [];
    for (const x of next){ if (!x || x.id == null) continue; now.add(x.id);
      const o = was.get(x.id); if (!o){ add.push(copy(x)); continue; }
      const f = fields(o, x); if (f) edit.push(Object.assign({id: x.id}, f)); }
    const gone = [...was.keys()].filter(id => !now.has(id));
    return add.length || edit.length || gone.length ? {add, edit, gone} : null;
  }
  const put = (x, f) => { const y = Object.assign({}, x, copy(f.set)); for (const k of f.del) delete y[k]; return y; };
  function apply(data, op){
    if (op.obj) return put(data || {}, op);
    const L = (data || []).filter(x => !x || !op.gone.includes(x.id)), have = new Set(L.map(x => x && x.id));
    return L.map(x => { const f = x && op.edit.find(e => e.id === x.id); return f ? put(x, f) : x; })
      .concat(op.add.filter(x => !have.has(x.id)).map(copy));   // a row that already arrived wins
  }
  window.Outbox = {diff, apply};
})();
