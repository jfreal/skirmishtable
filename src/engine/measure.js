/**
 * The tape measure, the pure half: a tape is a list of points a player clicked, and this
 * turns it into legs, a total and (when it started on an operative) where that base would
 * end up. No DOM and no world: the caller says where the operatives are.
 *
 * A tape: { from, pts, to, done, cur }
 *   from  operative id the tape started on (its base "walks" the tape), or null
 *   pts   [[x, y, z], ...] the clicked points, inches; the first is the start
 *   to    operative id the tape ended on, or null
 *   done  the player finished it (no live end any more)
 *   cur   the live end while measuring: { x, y, z, op } (op = operative under the pointer)
 *
 * How it measures:
 *   - a leg between two clicked points is the flat distance plus the height change (walk
 *     there, then straight up or down), shown as two numbers. It is not priced by the rules.
 *   - a tape that ends on an operative measures to the edge of that base, and from the edge
 *     of the starting base when there is one. With the two on different floors it is the
 *     straight line in 3D, like every other range in the app.
 */
import { dist, gap3, opR } from './geometry.js';

export const TAPE_MAX = 12;

// one decimal, rounded up: "3.0" always means within 3
export const tenth = v => Math.ceil(Math.max(0, v) * 10 - 1e-6) / 10;
export const tapeText = v => tenth(v).toFixed(1) + "″";

// opAt(id) -> { x, y, z, base } or null/undefined
export function tapeView(tape, opAt = () => null) {
  if (!tape || !Array.isArray(tape.pts) || !tape.pts.length) return null;
  const from = tape.from ? opAt(tape.from) || null : null;
  const pts = tape.pts.map(p => ({ x: p[0], y: p[1], z: p[2] || 0 }));
  // the walking base starts where its operative stands now (it may have moved since the
  // first click: an Undo, or the other player's update), as the end on a base already does
  if (from) pts[0] = { x: from.x, y: from.y, z: from.z || 0 };
  let toId = tape.to || null;
  if (!tape.done && tape.cur) {
    // an operative under the pointer that is gone (a peer's tape can name one) is just a point
    if (tape.cur.op && tape.cur.op !== tape.from && opAt(tape.cur.op)) toId = tape.cur.op;
    else pts.push({ x: tape.cur.x, y: tape.cur.y, z: tape.cur.z || 0 });
  }
  const to = toId ? opAt(toId) || null : null;
  if (to) pts.push({ x: to.x, y: to.y, z: to.z || 0 });
  const Rf = from ? opR(from) : 0, legs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], flat = dist(a.x, a.y, b.x, b.y), dz = b.z - a.z;
    const edge = !!to && i === pts.length - 1;
    // to a base: edge to edge (the walking base sits on the last corner)
    const len = edge ? gap3(Math.max(0, flat - opR(to) - Rf), Math.abs(dz)) : flat + Math.abs(dz);
    // p, q: where the leg is drawn (an edge leg runs between the base edges, not the centres)
    let p = a, q = b;
    if (edge && flat > Rf + opR(to)) {
      const ux = (b.x - a.x) / flat, uy = (b.y - a.y) / flat;
      p = { x: a.x + ux * Rf, y: a.y + uy * Rf, z: a.z };
      q = { x: b.x - ux * opR(to), y: b.y - uy * opR(to), z: b.z };
    }
    legs.push({ a, b, p, q, flat, dz, len, edge });
    total += len;
  }
  // where the walking base ends up: on the end point, or touching the base it ended on
  let ghost = null;
  const end = pts[pts.length - 1];
  if (from && pts.length > 1) {
    if (!to) ghost = { x: end.x, y: end.y, z: end.z, r: Rf };
    else {
      // touching, a hair apart so the two bases don't count as overlapping
      const a = pts[pts.length - 2], d = dist(a.x, a.y, to.x, to.y), touch = Rf + opR(to) + 1e-6;
      if (a.z === end.z && d > 1e-6) {
        const k = touch / d;                  // already closer than touching: stay on the corner
        ghost = d <= touch ? { x: a.x, y: a.y, z: a.z, r: Rf }
          : { x: to.x + (a.x - to.x) * k, y: to.y + (a.y - to.y) * k, z: a.z, r: Rf };
      }
    }
  }
  return { pts, legs, total, from, fromId: from ? tape.from : null, to, toId: to ? toId : null, ghost, done: !!tape.done };
}

// a leg's label: "3.2″", or "3.2″ + 2.0″ up" when it changes height
export function legText(leg) {
  if (leg.edge || !leg.dz) return tapeText(leg.len);
  return `${tapeText(leg.flat)} + ${tapeText(Math.abs(leg.dz))} ${leg.dz > 0 ? "up" : "down"}`;
}
// the end label: the total, and what it measured to
export function totalText(view) {
  return tapeText(view.total) + (view.to ? (view.from ? " edge to edge" : " to base edge") : "");
}
