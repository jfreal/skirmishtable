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

// Which dice in the two dice boxes are the roll-off: one die a side, both thrown since the
// last pair (or since the turning point began), so a die left over from an earlier roll is
// never paired with a new one. Each tray counts its rolls (`n`), so the same face thrown
// again is still a new roll. A roll made for something else (Shoot and Fight label theirs)
// is not a roll-off; a die thrown by hand has no label and counts. A side that re-rolls its
// own die (picked up and thrown again, marked re-rolled) keeps the pair.
//   mem: { tp, n, pair }   n = the roll counts both sides must move on from,
//                          pair = the counts of the pair on show, or null
// Returns { mem, show }: the memory to keep, and whether the two dice are a roll-off.
export const ROLL_OFF = "initiative";   // the label of the turn bar's own Roll off
export const freshRollOff = () => ({ tp: 0, n: [0, 0], pair: null });
export function rollOff(mem, tp, trays) {
  const n = trays.map(t => t.n | 0);
  if (mem.tp !== tp) mem = { tp, n, pair: null };   // dice lying there when the turning point began are an old roll
  const one = trays.every(t => t.dice.length === 1 && (!t.label || t.label === ROLL_OFF));
  const since = mem.pair || mem.n, moved = [0, 1].map(s => n[s] !== since[s]);
  if (one && moved[0] && moved[1]) mem = { ...mem, pair: n };
  else if (mem.pair && (moved[0] || moved[1])) {
    const reroll = one && [0, 1].every(s => !moved[s] || (trays[s].rerolled || []).length > 0);
    mem = reroll ? { ...mem, pair: n } : { ...mem, n: mem.pair, pair: null };   // one side threw again alone: wait for the other
  }
  return { mem, show: !!mem.pair && one };
}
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
// An operative has left the roster: its id may be given to a new one, which must not take
// over its counteract. If it was counteracting, the go passes back as if it had gone down.
export function forgetOp(t, op) {
  if (t.ctr === op.id) { t.ctr = null; t.turn = 1 - op.team; }
  t.ca = t.ca.filter(id => id !== op.id);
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
