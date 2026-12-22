/* Flowerphile · guestgame.js — a small easter egg at the foot of the guest's page: noughts and crosses between two phones.
   Moves are small files in play/ of the shared store; both phones read the same moves by the same rules, so they agree.
   Nothing here reaches the owner's log. ctx = {moves: [[file, body]], me: phone id, send(body)} */
(function(){
"use strict";
const NS = "http://www.w3.org/2000/svg", int = Number.isInteger, j = k => Math.sin(k * 12.9) * 2.2, f1 = x => (+x).toFixed(1);
const h = (tag, a, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(a || {})){ if (v == null || v === false) continue; if (k === "onclick") e.onclick = v; else e.setAttribute(k, v === true ? "" : v); } for (const k of kids.flat()) if (k != null) e.append(k); return e; };
const svg = (n, s) => { const e = document.createElementNS(NS, "svg"); for (const [k, v] of Object.entries({viewBox: "0 0 " + n + " " + n, fill: "none", stroke: "currentColor", "stroke-linecap": "round", "aria-hidden": "true"})) e.setAttribute(k, v); e.innerHTML = s; return e; };   // s: only drawings made here
const P = (d, w, x) => '<path d="' + d + '" stroke-width="' + w + '" ' + (x || "") + "/>";
const lines = () => { let s = ""; for (const i of [1, 2]){ const v = i * 50; s += P("M" + f1(v + j(i + 1)) + " 2Q" + f1(v + j(i + 3)) + " 75 " + f1(v + j(i + 5)) + " 148", 1.7) + P("M2 " + f1(v + j(i + 7)) + "Q75 " + f1(v + j(i + 9)) + " 148 " + f1(v + j(i + 11)), 1.7); } return s; };   // the hand-drawn grid
const cells = (n, make) => h("div", {class: "cells", style: "grid-template-columns:repeat(" + n + ",1fr);grid-template-rows:repeat(" + n + ",1fr)"}, [...Array(n * n)].map((_, c) => make(c)));
/* the moves of the newest round that has begun */
const round = moves => { const M = moves.filter(([, b]) => !b.k && int(b.g) && typeof b.w === "string").sort((a, b) => a[0] < b[0] ? -1 : 1), g = Math.max(-1, ...M.filter(x => x[1].n === 0).map(x => x[1].g)); return {g, M: M.filter(x => x[1].g === g).map(x => x[1])}; };
const turns = M => M.filter(b => int(b.n) && int(b.c) && b.c >= 0).sort((a, b) => a.n - b.n);   // sort keeps file order for equal turns: the first one counts

const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function ttt(ctx){
  const R = round(ctx.moves), G = Array(9).fill(null); let n = 0, last = null, line = null, over = false;
  for (const m of turns(R.M)){ if (over || m.n !== n || m.c > 8 || G[m.c] || m.w === last) continue; G[m.c] = {x: n % 2 === 0, w: m.w}; n++; last = m.w; line = LINES.find(l => l.every(c => G[c] && G[c].x === G[l[0]].x)) || null; over = !!line || n === 9; }
  const mid = c => [25 + (c % 3) * 50, 25 + Math.floor(c / 3) * 50], wait = !over && last === ctx.me; let s = lines();
  G.forEach((m, c) => { if (!m) return; const [x, y] = mid(c), a = j(c + 2); s += m.x ? P("M" + (x - 13) + " " + f1(y - 14 + a) + "Q" + f1(x + a) + " " + y + " " + (x + 13) + " " + (y + 13), 2.6) + P("M" + f1(x + 13 + a) + " " + (y - 13) + "Q" + x + " " + f1(y + a) + " " + (x - 14) + " " + (y + 12), 2.6)
    : P("M" + (x + 2) + " " + (y - 14) + "C" + (x - 19) + " " + f1(y - 15 + a) + " " + (x - 17) + " " + (y + 15) + " " + x + " " + (y + 14) + "C" + (x + 19) + " " + (y + 13) + " " + (x + 16) + " " + f1(y - 14 + a) + " " + (x - 3) + " " + (y - 13), 2.6); });
  if (line) s += P("M" + mid(line[0]) + "L" + mid(line[2]), 3.5, 'stroke="var(--high)"');
  return h("div", {class: "ttt" + (n ? " on" : ""), role: "group", "aria-label": "A small game: noughts and crosses"}, h("div", {class: "grid"}, svg(150, s), cells(3, c => h("button", {type: "button", "aria-label": "Field " + (c + 1) + (G[c] ? G[c].x ? ": cross" : ": circle" : ""), disabled: !over && (!!G[c] || wait), onclick: () => ctx.send(over || !n ? {g: R.g + 1, n: 0, c, w: ctx.me} : {g: R.g, n, c, w: ctx.me})}))),
    n ? h("p", {class: "m"}, line ? (G[line[0]].w === ctx.me ? "You win!" : "The other one wins.") + " Tap for another round." : over ? "A draw. Tap for another round." : wait ? "Now the other one." : "Your turn.") : null); }

window.GuestGame = {draw: ctx => { const e = h("div", {id: "play"}); try { e.append(ttt(ctx)); } catch(x){} return e; }};   // a game must never break the care page
})();
