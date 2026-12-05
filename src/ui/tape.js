/**
 * The tape measure, the UI half: what clicks, pointer moves and keys do to the tape, and
 * "place by hand" (put the operative that walked the tape where the tape ends, with no
 * rules check). The 2D map and the 3D table both feed it board points; engine/measure.js
 * does the arithmetic; board.js and table3d.js draw it; net/sync.js shows it to the
 * other players.
 *
 * A point from a view: { x, y, z?, op?, up? }. z is the height in inches when the view
 * knows it (the 3D table picks the surface under the pointer); the 2D map leaves it out
 * and the tape stays on the floor it was on (up, Shift, = the highest floor there).
 */
import { state } from '../state.js';
import { CTRL, TEAMCOL } from '../config.js';
import { dist, opGap, opR } from '../engine/geometry.js';
import { GRES, LEVELS, floorAt, layerAt, layerZ } from '../engine/grid.js';
import { TAPE_MAX, tapeText, tapeView } from '../engine/measure.js';
import { placeBlocked, useBase } from '../engine/movement.js';
import { BH, BW, OPS } from '../engine/world.js';
import { mayControl, net, online } from '../net/sync.js';
import { renderAll, renderTapes } from './board.js';
import { hint, logLine } from './dom.js';
import { snapshot } from './panels.js';

export const TAPE_HINT = "Measure: click a start (an operative or any spot), then click each corner. Click an operative to measure to its base. Double-click or Enter finishes, Backspace steps back, Esc exits.";
const PLAIN = "#8d5fa8";               // offline, or watching: no side's colour
export const tapeColor = seat => seat === 0 || seat === 1 ? TEAMCOL[seat] : PLAIN;

const opAt = id => OPS.find(o => o.id === id && o.alive) || null;
// A clicked point: on the board, and on the terrain grid's 0.1" step (GRES).
// A pixel is about 0.03", and readings round up, so without the grid a pointer aimed at
// exactly 3" would read 3.1 half the time, and the number would shake with the hand.
const clamp = (v, hi) => Math.round(Math.max(0, Math.min(hi, v)) / GRES) * GRES;
// the operative whose base is under a board point (the 2D map; the 3D table picks models)
export function opUnder(x, y) {
  let best = null, bd = Infinity;
  for (const o of OPS) {
    const d = dist(x, y, o.x, o.y);
    if (o.alive && d <= opR(o) && d < bd) { best = o; bd = d; }
  }
  return best ? best.id : null;
}
// a 2D point's height: the floor the tape is on while there is one there, else the table
function spotZ(x, y, prev, up) {
  const zs = [0, ...LEVELS.filter(L => floorAt(L, x, y)).map(L => L.z)];
  if (up) return Math.max(...zs);
  return zs.some(z => Math.abs(z - prev) < 0.01) ? prev : 0;
}
function heightOf(p) {
  if (typeof p.z === "number") return p.z;
  const t = state.tape, prev = t && !t.done ? t.pts[t.pts.length - 1][2] : 0;
  return spotZ(p.x, p.y, prev, p.up);
}

// every tape to draw: this browser's, then the other players'
export function tapesToDraw() {
  const out = [];
  const mine = state.mode === "ruler" ? tapeView(state.tape, opAt) : null;
  if (mine) out.push({ who: "mine", col: online() ? tapeColor(net.seat) : PLAIN, v: mine });
  for (const s of [0, 1]) {
    const v = tapeView(state.peerTapes[s], opAt);
    if (v) out.push({ who: "peer", col: tapeColor(s), v });
  }
  return out;
}

let lastClick = 0;
function changed() {
  const p = placeTarget(), t = state.tape;
  if (state.mode === "ruler") hint(p ? `Tape finished: ${tapeText(p.v.total)}. "Place ${p.op.name} here" moves it with no rules check. Click to start a new tape.`
    : t && t.done ? `Tape finished: ${tapeText(tapeView(t, opAt).total)}. Click to start a new tape, Backspace to step back.` : TAPE_HINT);
  renderTapes();
}
// a click on the table or on an operative
export function tapeClick(p) {
  if (state.mode !== "ruler") return;
  const now = performance.now(), t = state.tape, o = p.op ? opAt(p.op) : null;
  const x = clamp(p.x, BW), y = clamp(p.y, BH);
  // the second click of a double click on the spot (or base) that just finished the tape: keep it
  if (t && t.done && now - lastClick < 350) {
    const last = t.pts[t.pts.length - 1];
    if (o && t.to ? o.id === t.to : dist(last[0], last[1], x, y) < 0.25) return;
  }
  if (!t || t.done) {                              // a new tape; on an operative, its base walks the tape
    // the height is read at the snapped point, so a point is never left hanging off a floor's edge
    state.tape = { from: o ? o.id : null, pts: [o ? [o.x, o.y, o.z || 0] : [x, y, heightOf({ ...p, x, y })]], to: null, done: false, cur: null };
  } else if (o && o.id !== t.from) {               // ends on a base
    t.to = o.id; t.done = true; t.cur = null;
  } else {
    const last = t.pts[t.pts.length - 1];
    const again = t.pts.length > 1 && now - lastClick < 350 && dist(last[0], last[1], x, y) < 0.25;   // a double click
    if (!again) t.pts.push([x, y, heightOf({ ...p, x, y })]);
    if (again || t.pts.length >= TAPE_MAX) t.done = true;
    // the live end starts again from the new corner: the old one may be on another floor
    // (Shift held for the click only), and Enter must not commit it
    t.cur = null;
  }
  lastClick = now;
  changed();
}
// the pointer moved: the live end follows it
export function tapeMove(p) {
  const t = state.tape;
  if (state.mode !== "ruler" || !t || t.done || !p) return;
  const x = clamp(p.x, BW), y = clamp(p.y, BH);
  t.cur = { x, y, z: heightOf({ ...p, x, y }), op: p.op && p.op !== t.from ? p.op : null };
  renderTapes();
}
// Enter: finish where the pointer is
export function tapeFinish() {
  const t = state.tape;
  if (state.mode !== "ruler" || !t || t.done) return;
  if (t.cur) {
    const o = t.cur.op ? opAt(t.cur.op) : null, last = t.pts[t.pts.length - 1];
    if (o) t.to = o.id;
    else if (dist(last[0], last[1], t.cur.x, t.cur.y) > 0.05 || last[2] !== t.cur.z) t.pts.push([t.cur.x, t.cur.y, t.cur.z]);
  }
  if (t.pts.length < 2 && !t.to) return;           // nothing measured yet
  t.done = true; t.cur = null;
  changed();
}
// Backspace: take the last corner (or the end) off again
export function tapeBack() {
  const t = state.tape;
  if (state.mode !== "ruler" || !t) return;
  if (t.to) { t.to = null; t.done = false; }
  else if (t.pts.length > 1) { t.pts.pop(); t.done = false; }
  else state.tape = null;
  changed();
}

/* ---------- place by hand ---------- */
// The finished tape's operative and where it would go, when this browser may move it.
export function placeTarget() {
  const t = state.tape;
  if (state.mode !== "ruler" || !t || !t.done || !t.from) return null;
  const v = tapeView(t, opAt), op = opAt(t.from);
  return v && v.ghost && op && mayControl(op) ? { op, v } : null;
}
// Put the operative on the end of its tape. Nothing is checked against the rules (no
// route, no move allowance, no AP): only that the base physically fits there. It is for
// the calls the players make between themselves, and the log says so.
export function placeByHand() {
  const p = placeTarget();
  if (!p) return;
  const { op, v } = p, g = v.ghost;
  useBase(opR(op));
  const l = layerAt(g.x, g.y, g.z);
  // the tape ends up on a floor, but there is no floor under that spot: don't drop it to the table
  if (Math.abs(layerZ(l) - g.z) > 0.01) { hint(`Can't place ${op.name} there: no floor under its base at that height.`); return; }
  const hit = placeBlocked(g.x, g.y, op.id, l);
  if (hit) {
    hint(`Can't place ${op.name} there: ${hit.id === "terrain" || hit.id === "no room on the floor" ? "its base doesn't fit (terrain)"
      : hit.id === "board edge" ? "its base would hang off the board" : hit.id + " is in the way"}.`);
    return;
  }
  snapshot();
  op.x = g.x; op.y = g.y; op.z = layerZ(l);
  logLine(`<b>${op.name}</b> placed by hand, ${tapeText(v.total)} measured${v.legs.length > 1 ? ` over ${v.legs.length} legs` : ""} ` +
    `<span class="crit">— no rules check, no AP spent: players adjudicate</span>.`);
  const foes = OPS.filter(o => o.alive && o.team !== op.team && opGap(op, o) <= CTRL + 1e-9);
  if (foes.length) logLine(`${op.name} is now in engagement range of ${foes.map(e => e.name).join(", ")}.`);
  state.tape = null;
  hint(`${op.name} placed by hand. Undo takes it back.`);
  renderAll();
}
// the Place button and the Measure buttons follow the tape (called on every tape redraw)
export function syncTapeUi() {
  const b = document.getElementById("placebtn"), p = placeTarget();
  if (b) {
    b.style.display = p ? "" : "none";
    if (p) b.textContent = `Place ${p.op.name} here`;
  }
  for (const e of document.querySelectorAll('#rulerbtn, [data-press="rulerbtn"]')) e.classList.toggle("active", state.mode === "ruler");
}
