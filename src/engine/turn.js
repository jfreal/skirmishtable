/**
 * The turn sequence: the battle tray (turning point, CP, VP), who has initiative, whose go
 * it is in the Firefight phase, counteracting, and the Kill Op's grade. No DOM. The numbers
 * come from the ruleset (`RULES.turn`, `RULES.killOp`; see rules/killteam.js), passed in as
 * T and K. The app tracks and prompts; the players stay in charge of what is legal.
 *
 * The tray:
 *   tp    turning point (1-based)
 *   cp    command points, per side
 *   vp    victory points, per side
 *   init  the side with initiative this turning point; null = not decided yet (Strategy phase)
 *   prev  the side that had it in the turning point before (a tied roll-off goes to the other side)
 *   turn  the side whose go it is (to activate, or to counteract); null = not tracked
 *   ca    ids of the operatives that have counteracted this turning point
 *   ctr   id of the operative counteracting right now, or null
 *   cc    per side: its operatives may counteract on a Conceal order too (a team rule; the
 *         players tick it)
 */
export const freshTray = (cp = 3) => ({ tp: 1, cp: [cp, cp], vp: [0, 0], init: null, prev: null, turn: null, ca: [], ctr: null, cc: [false, false] });
export const tray = freshTray();
export const exportTray = (t = tray) => ({ tp: t.tp, cp: [...t.cp], vp: [...t.vp], init: t.init, prev: t.prev, turn: t.turn, ca: [...t.ca], ctr: t.ctr, cc: [0, 1].map(s => !!(t.cc && t.cc[s])) });
// CP on the table before the first activation: what set-up gives plus the first turning point's
export const startCP = T => T ? T.cp.setup + T.cp.first : 3;

const side = v => v === 0 || v === 1;
export const readyOps = (ops, s) => ops.filter(o => o.alive && o.team === s && o.ready);

// The app never reads a winner off the roll-off dice: teams have cards and abilities that
// change the roll, and the app doesn't know them. It only knows who a tie goes to: the side
// that did not have initiative last time (`prev`). Null: nobody had it yet.
export const tieGoesTo = prev => side(prev) ? 1 - prev : null;
// CP each side gains in the Strategy phase of turning point `tp`, given who has initiative:
// the same for both in the first, more for the side without initiative after that.
export function cpGain(tp, init, T) {
  return [0, 1].map(s => tp <= 1 ? T.cp.first : s === init ? T.cp.init : T.cp.other);
}

// Operatives of side s that may counteract now: only when every operative of s is expended
// and the other side still has one ready. An expended one qualifies if it hasn't counteracted
// this turning point and, in rulesets with orders, is on Engage. Teams differ on that last
// part, so a side can switch it off (`t.cc`): then any order will do.
export function counteractors(ops, t, s, orders = true) {
  if (readyOps(ops, s).length || !readyOps(ops, 1 - s).length) return [];
  const any = !orders || !!(t.cc && t.cc[s]);
  return ops.filter(o => o.alive && o.team === s && !o.ready && (any || o.order === "engage") && !t.ca.includes(o.id));
}
// A counteracting operative's moves are capped (Kill Team: 2″), whatever its Move is.
export const counterCap = (op, v, max) => tray.ctr === op.id ? Math.min(v, max) : v;

// Where the turning point stands, worked out from the operatives and the tray, so it stays
// right when a player acts out of turn, undoes, or an operative goes down:
//   { phase: "strategy" }                          initiative not decided
//   { phase: "firefight", kind: "activate", side } side's go: activate a ready operative
//   { phase: "firefight", kind: "counteract", side, can }      side has none ready: may counteract with one of `can`, or pass
//   { phase: "firefight", kind: "counteracting", side, op }    op is counteracting now
//   { phase: "end" }                               everyone is expended
// `left` (ready operatives per side) rides along on all of them. `held` on an "activate": the
// side that was passed over because all it has left to counteract with is on Conceal.
export function turnStatus(ops, t, orders = true) {
  const left = [0, 1].map(s => readyOps(ops, s).length);
  if (!side(t.init)) return { phase: "strategy", left };
  const op = t.ctr ? ops.find(o => o.id === t.ctr && o.alive) : null;
  if (op) return { phase: "firefight", kind: "counteracting", side: op.team, op, left };
  if (!left[0] && !left[1]) return { phase: "end", left };
  const s = side(t.turn) ? t.turn : t.init;
  if (left[s]) return { phase: "firefight", kind: "activate", side: s, left };
  const can = counteractors(ops, t, s, orders);
  if (can.length) return { phase: "firefight", kind: "counteract", side: s, can, left };
  // nothing s can do: the other side carries on
  const held = counteractors(ops, { ...t, cc: [true, true] }, s, orders).length > 0;
  return { phase: "firefight", kind: "activate", side: 1 - s, left, ...(held ? { held: s } : {}) };
}

// Counteracts still to come this turning point, if the sides keep taking turns from here.
// A go that comes to a side with nobody ready, while the other side has some, is a chance
// to counteract; only the side that runs out first gets any. Returns null when both sides
// run out together, or { side, goes, can }: `goes` counts the chances (the one on offer
// right now included), `can` how many of them the side can use. An operative counteracts
// once and, with orders, on Engage unless its side counteracts on Conceal too; a ready
// operative still picks its order, so it counts. `first`: who activates first, to ask the
// question before initiative is decided.
export function counterForecast(ops, t, orders = true, first = null) {
  const left = [0, 1].map(s => readyOps(ops, s).length), goes = [0, 0];
  const now = t.ctr ? ops.find(o => o.id === t.ctr && o.alive) : null;
  let cur = side(first) ? first : now ? 1 - now.team : side(t.turn) ? t.turn : t.init;   // a counteract under way is not one to come
  if (!side(cur)) return null;
  while (left[0] || left[1]) { if (left[cur]) left[cur]--; else goes[cur]++; cur = 1 - cur; }
  const s = goes[0] ? 0 : goes[1] ? 1 : null;
  if (s === null) return null;
  const any = !orders || !!(t.cc && t.cc[s]);
  const able = ops.filter(o => o.alive && o.team === s && !t.ca.includes(o.id) && (o.ready || any || o.order === "engage")).length;
  return { side: s, goes: goes[s], can: Math.min(goes[s], able) };
}

/* ---------- the Kill Op ---------- */
// How many enemy operatives must be down for each kill grade, for an enemy team that started
// with `start` operatives (counted as at least K.min and at most K.max): grade g of K.grades
// takes that share of the team, rounded to the nearest operative.
export function killThresholds(start, K) {
  const n = Math.max(K.min, Math.min(K.max, start | 0));
  return Array.from({ length: K.grades }, (_, g) => Math.round(n * (g + 1) / K.grades));
}
export function killGrade(kills, start, K) {
  return killThresholds(start, K).filter(t => kills >= t).length;
}
