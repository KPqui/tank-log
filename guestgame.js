/* Flowerphile · guestgame.js — two small easter eggs at the foot of the guest's page: noughts and crosses, and a botanical
   "Schiffeversenken" (each hides a cola, a leaf and a seed in a 5 x 5 garden). Moves are small files in play/ of the shared
   store; both phones read the same moves by the same rules, so they agree. Nothing here reaches the owner's log.
   ctx = {moves: [[file, body]], me: phone id, send(body)} */
(function(){
"use strict";
const NS = "http://www.w3.org/2000/svg", int = Number.isInteger, j = k => Math.sin(k * 12.9) * 2.2, f1 = x => (+x).toFixed(1);
const h = (tag, a, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(a || {})){ if (v == null || v === false) continue; if (k === "onclick") e.onclick = v; else e.setAttribute(k, v === true ? "" : v); } for (const k of kids.flat()) if (k != null) e.append(k); return e; };
const svg = (n, s) => { const e = document.createElementNS(NS, "svg"); for (const [k, v] of Object.entries({viewBox: "0 0 " + n + " " + n, fill: "none", stroke: "currentColor", "stroke-linecap": "round", "aria-hidden": "true"})) e.setAttribute(k, v); e.innerHTML = s; return e; };   // s: only drawings made here
const P = (d, w, x) => '<path d="' + d + '" stroke-width="' + w + '" ' + (x || "") + "/>";
/* a hand-drawn n x n grid, all lines or only the inner ones */
function lines(n, c, edge){ const L = n * c; let s = ""; for (let i = edge ? 0 : 1; i < (edge ? n + 1 : n); i++){ const v = i * c, a = edge ? 0.4 : 1; s += P("M" + f1(v + a * j(i + 1)) + " 2Q" + f1(v + a * j(i + 3)) + " " + L / 2 + " " + f1(v + a * j(i + 5)) + " " + (L - 2), edge ? 0.7 : 1.7) + P("M2 " + f1(v + a * j(i + 7)) + "Q" + L / 2 + " " + f1(v + a * j(i + 9)) + " " + (L - 2) + " " + f1(v + a * j(i + 11)), edge ? 0.7 : 1.7); } return s; }
const cells = (n, make) => h("div", {class: "cells", style: "grid-template-columns:repeat(" + n + ",1fr);grid-template-rows:repeat(" + n + ",1fr)"}, [...Array(n * n)].map((_, c) => make(c)));
/* the moves of the newest round that has begun */
const round = (moves, ship) => { const M = moves.filter(([, b]) => (b.k === "s") === ship && int(b.g) && typeof b.w === "string").sort((a, b) => a[0] < b[0] ? -1 : 1), g = Math.max(-1, ...M.filter(x => ship ? int(x[1].s) : x[1].n === 0).map(x => x[1].g)); return {g, M: M.filter(x => x[1].g === g).map(x => x[1])}; };
const turns = M => M.filter(b => int(b.n) && int(b.c) && b.c >= 0).sort((a, b) => a.n - b.n);   // sort keeps file order for equal turns: the first one counts

/* ---- noughts and crosses ---- */
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function ttt(ctx){
  const R = round(ctx.moves, false), G = Array(9).fill(null); let n = 0, last = null, line = null, over = false;
  for (const m of turns(R.M)){ if (over || m.n !== n || m.c > 8 || G[m.c] || m.w === last) continue; G[m.c] = {x: n % 2 === 0, w: m.w}; n++; last = m.w; line = LINES.find(l => l.every(c => G[c] && G[c].x === G[l[0]].x)) || null; over = !!line || n === 9; }
  const mid = c => [25 + (c % 3) * 50, 25 + Math.floor(c / 3) * 50], wait = !over && last === ctx.me; let s = lines(3, 50);
  G.forEach((m, c) => { if (!m) return; const [x, y] = mid(c), a = j(c + 2); s += m.x ? P("M" + (x - 13) + " " + f1(y - 14 + a) + "Q" + f1(x + a) + " " + y + " " + (x + 13) + " " + (y + 13), 2.6) + P("M" + f1(x + 13 + a) + " " + (y - 13) + "Q" + x + " " + f1(y + a) + " " + (x - 14) + " " + (y + 12), 2.6)
    : P("M" + (x + 2) + " " + (y - 14) + "C" + (x - 19) + " " + f1(y - 15 + a) + " " + (x - 17) + " " + (y + 15) + " " + x + " " + (y + 14) + "C" + (x + 19) + " " + (y + 13) + " " + (x + 16) + " " + f1(y - 14 + a) + " " + (x - 3) + " " + (y - 13), 2.6); });
  if (line) s += P("M" + mid(line[0]) + "L" + mid(line[2]), 3.5, 'stroke="var(--high)"');
  return h("div", {class: "ttt" + (n ? " on" : ""), role: "group", "aria-label": "A small game: noughts and crosses"}, h("div", {class: "grid"}, svg(150, s), cells(3, c => h("button", {type: "button", "aria-label": "Field " + (c + 1) + (G[c] ? G[c].x ? ": cross" : ": circle" : ""), disabled: !over && (!!G[c] || wait), onclick: () => ctx.send(over || !n ? {g: R.g + 1, n: 0, c, w: ctx.me} : {g: R.g, n, c, w: ctx.me})}))),
    n ? h("p", {class: "m"}, line ? (G[line[0]].w === ctx.me ? "You win!" : "The other one wins.") + " Tap for another round." : over ? "A draw. Tap for another round." : wait ? "Now the other one." : "Your turn.") : null); }

/* ---- the hidden garden ---- */
const N = 5, NAMES = {3: "cola", 2: "leaf", 1: "seed"};
/* where a phone's three plants stand, from the one number it sent */
function plants(seed){ let r = Math.abs(seed) % 233280; const q = n => { r = (r * 9301 + 49297) % 233280; return Math.floor(r / 233280 * n); }, used = new Set(), out = [];
  for (const len of [3, 2, 1]) for (let t = 0; t < 400; t++){ const up = q(2) === 1, x = q(up ? N : N - len + 1), y = q(up ? N - len + 1 : N), at = [...Array(len)].map((_, i) => (y + (up ? i : 0)) * N + x + (up ? 0 : i)); if (at.some(c => used.has(c))) continue; at.forEach(c => used.add(c)); out.push({len, up, x, y, at}); break; }
  return out; }
/* herbarium drawings lying in a box of len x 30 by 30 */
const leaflet = (x, y, a, l, w) => { const c = Math.cos(a), s = Math.sin(a), p = (u, v) => f1(x + u * c - v * s) + " " + f1(y + u * s + v * c); return P("M" + p(0, 0) + "Q" + p(l * 0.45, -w) + " " + p(l, 0) + "Q" + p(l * 0.45, w) + " " + p(0, 0) + "Z", 0.9, 'fill="var(--leaf)" fill-opacity=".35"') + P("M" + p(0, 0) + "L" + p(l * 0.85, 0), 0.5); };
const DRAW = {
  3: () => { let s = P("M4 15Q30 13.5 60 15", 1.4); for (let i = 0; i < 7; i++){ const x = 24 + i * 8, l = 14 - i * 0.9; s += leaflet(x, 15, -0.95, l, 3.6) + leaflet(x, 15, 0.95, l, 3.6); } for (let i = 0; i < 6; i++) s += P("M" + (30 + i * 9) + " 15q2 " + (i % 2 ? -7 : 7) + " 5 " + (i % 2 ? -8 : 8), 0.7, 'stroke="var(--warm)"'); return s + leaflet(70, 15, 0, 16, 4) + leaflet(12, 15, -0.7, 11, 2.2) + leaflet(14, 15, 0.7, 11, 2.2); },
  2: () => { let s = P("M4 15.5Q12 14.5 20 15", 1.2); for (const [a, l] of [[0, 36], [0.42, 27], [-0.42, 27], [0.95, 17], [-0.95, 17], [1.75, 10], [-1.75, 10]]) s += leaflet(20, 15, a, l, l * 0.13 + 0.8); return s; },
  1: () => P("M6 16C8 7 20 6 25 15C20 24 9 24 6 16Z", 1.1, 'fill="var(--warm)" fill-opacity=".35"') + P("M9 15Q15 10 22 14M10 18Q15 15 21 17M12 21Q16 19 19 20", 0.6)};
const place = p => '<g transform="' + (p.up ? "translate(" + (p.x * 30 + 30) + " " + p.y * 30 + ") rotate(90)" : "translate(" + p.x * 30 + " " + p.y * 30 + ")") + '">' + DRAW[p.len]() + "</g>";
/* one garden: hits get a watercolour wash, misses an ink dot; `open` shows the plants, else only those found whole */
function plot(fleet, shots, open){ let s = ""; const hit = c => fleet.some(p => p.at.includes(c)), xy = c => [(c % N) * 30 + 15, Math.floor(c / N) * 30 + 15];
  for (const c of shots) if (hit(c)){ const [x, y] = xy(c), a = j(c + 3); s += '<path d="M' + f1(x - 13) + " " + f1(y + a) + "Q" + f1(x - 11 + a) + " " + (y - 14) + " " + x + " " + (y - 12) + "Q" + (x + 15) + " " + f1(y - 11 + a) + " " + (x + 13) + " " + f1(y + 2) + "Q" + f1(x + 11 + a) + " " + (y + 14) + " " + x + " " + (y + 13) + "Q" + (x - 14) + " " + (y + 12) + " " + f1(x - 13) + " " + f1(y + a) + 'Z" fill="var(--high)" fill-opacity=".38" stroke="none"/>'; }
  s += lines(N, 30, true); for (const p of fleet) if (open || p.at.every(c => shots.includes(c))) s += place(p);
  for (const c of shots) if (!hit(c)){ const [x, y] = xy(c); s += '<circle cx="' + f1(x + j(c) / 2) + '" cy="' + f1(y + j(c + 1) / 2) + '" r="2.4" fill="currentColor" stroke="none"/>'; }
  return svg(N * 30, s); }
function garden(ctx){
  const R = round(ctx.moves, true), side = []; for (const b of R.M) if (int(b.s) && side.length < 2 && !side.some(x => x.w === b.w)) side.push({w: b.w, fleet: plants(b.s), shots: []});   // shots = where the other one has looked
  let n = 0, over = null; if (side.length === 2) for (const m of turns(R.M)){ const i = side.findIndex(x => x.w === m.w), foe = side[1 - i]; if (over || i < 0 || m.n !== n || i !== (n % 2 ? 0 : 1) || m.c >= N * N || foe.shots.includes(m.c)) continue;   // who joins second begins
    foe.shots.push(m.c); n++; if (foe.fleet.every(p => p.at.every(c => foe.shots.includes(c)))) over = m.w; }
  const mine = side.find(x => x.w === ctx.me), foe = mine && side.find(x => x !== mine), my = mine && foe && !over && side[n % 2 ? 0 : 1] === mine, full = side.length === 2 && !mine;
  const start = () => ctx.send({k: "s", g: over || R.g < 0 ? R.g + 1 : R.g, s: Math.floor(Math.random() * 233280), w: ctx.me}), btn = t => h("button", {type: "button", onclick: start}, t), G = kid => h("div", {class: "grid"}, kid);
  if (!side.length) return h("div", {class: "garden", role: "group", "aria-label": "A small game: the hidden garden"}, h("div", {class: "grid", style: "width:150px;margin:auto"}, svg(150, lines(N, 30, true) + place({len: 1, x: 2, y: 2})), h("div", {class: "cells"}, h("button", {type: "button", "aria-label": "Hide your plants in a garden", onclick: start}))));
  if (!mine) return full ? h("div", {class: "garden on"}, h("p", {class: "m"}, over ? "The garden game is over." : "Two others are playing the garden game."), over ? btn("Hide my plants") : null) : h("div", {class: "garden on"}, h("p", null, "The other one has hidden a cola, a leaf and a seed in a garden. Hide yours, then find theirs."), btn("Hide my plants"));
  const found = foe ? foe.fleet.filter(p => p.at.every(c => foe.shots.includes(c))).map(p => NAMES[p.len]) : [], last = foe && foe.shots[foe.shots.length - 1];
  return h("div", {class: "garden on", role: "group", "aria-label": "The hidden garden"}, h("div", {class: "two"},
      h("div", null, h("p", {class: "m"}, "Theirs"), h("div", {class: "grid"}, foe ? plot(foe.fleet, foe.shots, !!over) : plot([], [], false), cells(N, c => h("button", {type: "button", "aria-label": "Look in field " + (c + 1), disabled: !my || foe.shots.includes(c), onclick: () => ctx.send({k: "s", g: R.g, n, c, w: ctx.me})})))),
      h("div", null, h("p", {class: "m"}, "Yours"), G(plot(mine.fleet, mine.shots, true)))),
    h("p", {class: "m"}, !foe ? "Your cola, leaf and seed are hidden. Waiting for the other one." : over ? (over === ctx.me ? "You found everything!" : "The other one found everything.") : (my ? "Your turn: tap a field on the left." : (last != null && foe.fleet.some(p => p.at.includes(last)) ? "Something grows there! " : last != null ? "Only soil. " : "") + "Now the other one.") + (found.length ? " Found: " + found.join(", ") + "." : "")), over ? btn("Another round") : null); }
window.GuestGame = {draw: ctx => { const e = h("div", {id: "play"}); try { e.append(ttt(ctx), garden(ctx)); } catch(x){} return e; }, plants};   // a game must never break the care page
})();
