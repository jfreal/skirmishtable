/**
 * Online play, the pure half (no DOM, no network): room codes, seats, the host's check on
 * a player's update, and cleaning whatever arrives from another browser before it touches
 * the game. The unit tests run this in Node. See docs/MULTIPLAYER.md.
 */

import { BASE_SIZES } from "../config.js";
import { DEFAULT_ROSTER, KINDS, MAX_SIDE, mkOp, opName } from "../engine/world.js";
import { TAPE_MAX } from "../engine/measure.js";

// room codes: no 0/O, 1/I/L, so they survive being read out loud
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newRoomCode(n = 10) {
  const r = crypto.getRandomValues(new Uint32Array(n));
  return Array.from(r, v => CODE_CHARS[v % CODE_CHARS.length]).join("");
}
// "#host=CODE" reopens a room you host (after a reload); "#room=CODE" joins one
export function parseRoomHash(hash) {
  const m = /^#(host|room)=([A-Za-z0-9]{6,24})$/.exec(hash || "");
  return m ? { role: m[1] === "host" ? "host" : "guest", code: m[2].toUpperCase() } : null;
}

// The host's side is taken; the first guest gets the other one (or the side it asks for,
// if free), everyone after that watches (null).
export function pickSeat(peers, hostSeat, want) {
  const taken = new Set([hostSeat, ...Object.values(peers)]);
  if ((want === 0 || want === 1) && !taken.has(want)) return want;
  for (const s of [0, 1]) if (!taken.has(s)) return s;
  return null;
}

// Why the host refuses a player's update (null = fine). The check stops a browser moving
// the other side's operatives, changing the map or rules, or a watcher changing anything.
// Dice, and the wounds they do, are checked against the shared rolls (fairdice.js).
const FIXED_FOR_FOES = ["x", "y", "order", "weapon", "name", "kind"];
export function updateProblem(prev, next, seat) {
  if (seat !== 0 && seat !== 1) return "watchers can't change the game";
  if (!next || typeof next !== "object") return "empty update";
  if (next.rules !== prev.rules || next.map !== prev.map || next.mapName !== prev.mapName)
    return "only the host changes the map or rules";
  if (!Array.isArray(next.ops)) return "roster doesn't match";
  // a player may add and remove their own side's operatives; the other side's stay as they are
  const ids = next.ops.map(o => o && o.id);
  if (new Set(ids).size !== ids.length) return "roster doesn't match";
  for (const p of prev.ops) {
    const n = next.ops.find(o => o && o.id === p.id);
    if (!n) { if (p.team !== seat) return `${p.id} belongs to the other player`; continue; }
    if (p.team !== seat && FIXED_FOR_FOES.some(k => n[k] !== p[k])) return `${p.id} belongs to the other player`;
  }
  for (const n of next.ops) {
    if (n && prev.ops.some(p => p.id === n.id)) continue;
    if (!n || opTeam(n.id) !== seat) return "only a side's own player adds its operatives";
  }
  const mine = next.ops.filter(o => opTeam(o && o.id) === seat).length;
  if (mine > MAX_SIDE) return "too many operatives";
  if (!mine && prev.ops.some(p => p.team === seat)) return "a side keeps at least one operative";
  const other = 1 - seat, ms = next.minis;
  if (!Array.isArray(ms) || JSON.stringify(ms[other]) !== JSON.stringify(prev.minis[other]))
    return "the other side's miniatures belong to the other player";
  // the mission: the host sets the season and Crit Op; each player their own Tac Op,
  // Primary and score; markers are anyone's (players trust each other there)
  const a = prev.mission, b = next.mission;
  if (a && b) {
    if (b.set !== a.set || b.crit !== a.crit) return "only the host sets the season and Crit Op";
    const mineOnly = k => JSON.stringify((b[k] || [])[other]) !== JSON.stringify((a[k] || [])[other]);
    if (["tac", "primary", "score"].some(mineOnly)) return "the other side's ops and score belong to the other player";
    if ((b.noteEdit || "own") !== (a.noteEdit || "own")) return "only the host sets who edits status cards";
    if (a.noteEdit !== "any" && mineOnly("notes")) return "the other side's status cards belong to the other player";
  }
  return null;
}
// The dice tray: up to 20 dice of 1–6, a target of 2–6, the value a die crits on (2–6),
// re-rolled indexes within range, and the count of its rolls.
export function cleanDice(d) {
  const dice = Array.isArray(d && d.dice) ? d.dice.filter(v => Number.isInteger(v) && v >= 1 && v <= 6).slice(0, 20) : [];
  return {
    who: d && (d.who === 0 || d.who === 1) ? d.who : null,
    label: typeof (d && d.label) === "string" ? d.label.replace(/[<>"&]/g, "").slice(0, 80) : "",
    hit: d && Number.isInteger(d.hit) && d.hit >= 2 && d.hit <= 6 ? d.hit : 3,
    lethal: d && Number.isInteger(d.lethal) && d.lethal >= 2 && d.lethal <= 6 ? d.lethal : 6,
    dice,
    rerolled: Array.isArray(d && d.rerolled) ? d.rerolled.filter(i => Number.isInteger(i) && i >= 0 && i < dice.length).slice(0, 20) : [],
    n: d && Number.isInteger(d.n) && d.n >= 0 ? d.n % 1e6 : 0,
  };
}
// Both sides' dice trays. An old single tray (links from before there were two) lands in
// the side that rolled it.
export function cleanDiceTrays(d) {
  if (Array.isArray(d)) return [0, 1].map(s => ({ ...cleanDice(d[s]), who: s }));
  const one = cleanDice(d), s = one.who === 1 ? 1 : 0;
  return [0, 1].map(i => i === s ? { ...one, who: s } : cleanDice({ who: i }));
}
// The mission and score sheet: indexes into the card catalog, small whole-number VP,
// markers by token index and board position.
export function cleanMission(m, catalog) {
  const idx = (v, n) => Number.isInteger(v) && v >= 0 && v < n ? v : null;
  const set = idx(m && m.set, catalog.sets.length) ?? 0, s = catalog.sets[set];
  const pair = (p, n) => [0, 1].map(i => idx(Array.isArray(p) ? p[i] : null, n));
  const vp = v => Number.isInteger(v) && v >= 0 && v <= 9 ? v : 0;
  const score = [0, 1].map(i => [0, 1, 2, 3].map(tp => [0, 1, 2].map(c => vp(m && m.score && m.score[i] && m.score[i][tp] && m.score[i][tp][c]))));
  const markers = Array.isArray(m && m.markers) ? m.markers.slice(0, 60).filter(k => k && idx(k.k, catalog.tokens.length) !== null
    && Number.isFinite(k.x) && Number.isFinite(k.y) && Number.isInteger(k.id))
    .map(k => ({ id: k.id, k: k.k, x: k.x, y: k.y })) : [];
  return { set, crit: idx(m && m.crit, s.crit.length), tac: pair(m && m.tac, s.tac.length),
           primary: pair(m && m.primary, 3), score, markers,
           notes: [0, 1].map(i => cleanNotes(m && m.notes && m.notes[i])), noteEdit: m && m.noteEdit === "any" ? "any" : "own" };
}
// A side's status cards: up to 12, each three short lines of the players' own text.
const NOTE_LEN = { h: 30, m: 24, s: 90 };
const line = (v, n) => typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").slice(0, n) : "";
export function cleanNotes(list) {
  return Array.isArray(list) ? list.slice(0, 12).filter(n => n && typeof n === "object").map(n => ({
    h: line(n.h, NOTE_LEN.h), m: line(n.m, NOTE_LEN.m), s: line(n.s, NOTE_LEN.s), by: n.by === 0 || n.by === 1 ? n.by : null })) : [];
}

/* ---------- cleaning incoming data ---------- */
const num = (v, d) => typeof v === "number" && Number.isFinite(v) ? v : d;
const ACTS = ["reposition", "dash", "charge", "shoot", "fight", "fallback", "action"];
// Operatives from another browser: only the fields that change in play are taken, and
// only in their known shapes; names, stats and weapons come from this browser's roster.
// The incoming list says who is on the table: an operative this browser doesn't have yet
// (added in the other browser's Miniatures panel) is made here from its id, a known kind
// and a cleaned name. Null when nothing usable arrived.
const OP_ID = /^[AB][1-9]\d?$/;
export const opTeam = id => typeof id === "string" && OP_ID.test(id) ? (id[0] === "A" ? 0 : 1) : null;
export function cleanOps(incoming, local) {
  if (!Array.isArray(incoming)) return null;
  const byId = new Map(local.map(l => [l.id, l])), seen = new Set(), out = [];
  for (const o of incoming.slice(0, 2 * MAX_SIDE)) {
    if (!o || typeof o !== "object" || opTeam(o.id) === null || seen.has(o.id)) continue;
    seen.add(o.id);
    // who it is: its name and kind, or the default roster's (links leave those out for it)
    const dflt = DEFAULT_ROSTER.find(d => d[0] === o.id);
    const name = typeof o.name === "string" ? opName(o.name, o.id) : dflt ? dflt[2] : null;
    const kind = typeof o.kind === "string" ? (Object.hasOwn(KINDS, o.kind) ? o.kind : "trooper") : dflt ? dflt[3] : null;
    // an id this browser has, but for a different operative (A2 removed, then a new A2
    // added): made afresh, like one it doesn't have
    const had = byId.get(o.id);
    const same = had && (name === null || name === had.name) && (kind === null || kind === had.kind);
    const l = same ? had : mkOp(o.id, opTeam(o.id), name || o.id, kind || "trooper", num(o.x, 1), num(o.y, 1));
    out.push({ ...l,
      x: num(o.x, l.x), y: num(o.y, l.y), z: Math.max(0, Math.min(8, num(o.z, 0))),
      wounds: Math.max(0, Math.min(l.maxW, num(o.wounds, l.wounds))), ap: num(o.ap, l.ap),
      order: o.order === "engage" ? "engage" : "conceal",
      ready: !!o.ready, alive: !!o.alive,
      base: BASE_SIZES.includes(o.base) ? o.base : undefined,
      weapon: l.weapons.includes(o.weapon) ? o.weapon : l.weapon,
      used: Array.isArray(o.used) ? o.used.filter(u => ACTS.includes(u)).slice(0, 12) : [] });
  }
  return out.length ? out : null;
}
// A player's tape measure (engine/measure.js): a few points on or near the board and the
// ids of the operatives it runs between. Null when there is no usable tape.
const TAPE_PTS = TAPE_MAX;
export function cleanTape(t) {
  if (!t || typeof t !== "object" || !Array.isArray(t.pts)) return null;
  const xy = v => Math.max(-10, Math.min(200, v)), z = v => Math.max(0, Math.min(8, num(v, 0)));
  const ok = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  const pts = t.pts.slice(0, TAPE_PTS).filter(ok).map(p => [xy(p[0]), xy(p[1]), z(p[2])]);
  if (!pts.length) return null;
  const id = v => opTeam(v) !== null ? v : null, c = t.cur;
  const cur = c && typeof c === "object" && Number.isFinite(c.x) && Number.isFinite(c.y)
    ? { x: xy(c.x), y: xy(c.y), z: z(c.z), op: id(c.op) } : null;
  return { from: id(t.from), pts, to: id(t.to), done: !!t.done, cur };
}
export function cleanTray(t, d) {
  if (!t || typeof t !== "object") return d;
  const pair = (p, q) => Array.isArray(p) ? [num(p[0], q[0]), num(p[1], q[1])] : q;
  // the turn sequence (engine/turn.js): who has initiative, whose go it is, who has counteracted
  const seat = v => v === 0 || v === 1 ? v : null;
  const ca = Array.isArray(t.ca) ? [...new Set(t.ca.filter(id => opTeam(id) !== null))].slice(0, 2 * MAX_SIDE) : [];
  return { tp: num(t.tp, d.tp), cp: pair(t.cp, d.cp), vp: pair(t.vp, d.vp),
           init: seat(t.init), prev: seat(t.prev), turn: seat(t.turn), ca, ctr: opTeam(t.ctr) !== null ? t.ctr : null,
           cc: [0, 1].map(s => Array.isArray(t.cc) && t.cc[s] === true) };
}
export function cleanMinis(sides, teamIds) {
  return [0, 1].map(i => {
    const s = Array.isArray(sides) && sides[i] && typeof sides[i] === "object" ? sides[i] : {};
    const picks = {};
    if (s.picks && typeof s.picks === "object")
      for (const [k, v] of Object.entries(s.picks))
        if (/^[A-Z]\d{1,2}$/.test(k) && Number.isInteger(v) && v >= 0 && v < 1000) picks[k] = v;
    return { team: teamIds.includes(s.team) ? s.team : null, picks };
  });
}
// An imported map's definition: plain JSON, but its names end up in the page as HTML,
// so strip the characters that could make markup.
export function cleanStrings(v) {
  if (typeof v === "string") return v.replace(/[<>"&]/g, "");
  if (Array.isArray(v)) return v.map(cleanStrings);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[cleanStrings(k)] = cleanStrings(x);
    return o;
  }
  return v;
}
