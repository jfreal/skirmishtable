/**
 * The dice trays: what each side has rolled. Two players often roll at once (one shoots,
 * the other saves), so each side has its own tray and its own dice box on screen
 * (src/ui/dicebox.js). A tray holds the dice in roll order, the hit/save target, what they
 * were for and which dice were re-rolled. Shoot and Fight put the attacker's and defender's
 * dice in their own trays. Shared online like the rest of the game (src/net/sync.js).
 */
import { TEAMNAME } from '../config.js';
import { logLine } from './dom.js';

// `n` counts the tray's rolls: a new roll is told from an old one that shows the same faces
const emptyTray = side => ({ who: side, label: "", hit: 3, lethal: 6, dice: [], rerolled: [], n: 0 });
export const diceTrays = [emptyTray(0), emptyTray(1)];
let canRoll = () => true;
const listeners = [], renders = [];
export const onDiceChange = fn => listeners.push(fn);
// every redraw, local or from the network: the dice boxes follow their trays
export const onDiceRender = fn => renders.push(fn);
function changed() { renderDice(); for (const fn of listeners) fn(); }
const tray = who => diceTrays[who === 1 ? 1 : 0];

// may this browser roll for that side (online: only your own)
export const mayRoll = side => canRoll(side);
// what one die is: `lethal` is the value it crits on (6, or lower with a Lethal weapon)
export const dieResult = (v, hit, lethal = 6) => v === 1 ? "miss" : v >= lethal ? "crit" : v >= hit ? "hit" : "miss";
export const tally = (dice, hit, lethal = 6) => ({
  crit: dice.filter(v => dieResult(v, hit, lethal) === "crit").length,
  norm: dice.filter(v => dieResult(v, hit, lethal) === "hit").length,
});
const fmt = (dice, hit, lethal = 6) => dice.map(v => { const r = dieResult(v, hit, lethal);
  return r === "crit" ? `<span class="crit">${v}</span>` : r === "hit" ? `${v}` : `<span class="dice">${v}</span>`; }).join(" ");

// a roll whose dice were already thrown (the dice box decides them as they leave the hand);
// `rerolled`: dice of it that have used their re-roll (new dice thrown in beside old ones);
// `note`: the log's mark for a shared roll online
export function setRoll(values, who, label = "", rerolled = [], note = "") {
  const t = tray(who);
  t.label = label; t.lethal = 6; t.dice = values.slice(0, 20); t.rerolled = [...new Set(rerolled)].filter(i => i < t.dice.length);
  t.n = (t.n | 0) + 1;
  const c = tally(t.dice, t.hit);
  logLine(`<b>${TEAMNAME[t.who]}</b> rolls ${t.dice.length}D (${t.hit}+)${label ? " " + label : ""} — ` +
    `[${fmt(t.dice, t.hit)}] → <b>${c.crit} crit, ${c.norm} hit</b>${note}`);
  changed();
}
// dice from Shoot / Fight, into that side's tray, so both players see them land;
// `lethal`: the value the weapon crits on, so the tray counts the dice as the engine did
export function showRoll(dice, hit, who, label, lethal = 6) {
  Object.assign(tray(who), { dice: [...dice], hit, lethal, label, rerolled: [], n: (tray(who).n | 0) + 1 });
  changed();
}
// re-roll several dice at once (picked up out of their slots and thrown again): one log line.
// Each die re-rolls once; a die that already has is left as it was.
export const wasRerolled = (who, i) => tray(who).rerolled.includes(i);
export function rerollDice(who, idx, values, note = "") {
  const t = tray(who);
  const ok = idx.map((i, k) => [i, values[k]]).filter(([i]) => i >= 0 && i < t.dice.length && !t.rerolled.includes(i));
  if (!ok.length) return;
  const was = ok.map(([i]) => t.dice[i]);
  for (const [i, v] of ok) t.dice[i] = v;
  t.rerolled = [...new Set([...t.rerolled, ...ok.map(([i]) => i)])];
  t.n = (t.n | 0) + 1;
  const c = tally(t.dice, t.hit, t.lethal);
  logLine(`<b>${TEAMNAME[t.who]}</b> re-rolls: ${was.join(" ")} → <b>${ok.map(([, v]) => v).join(" ")}</b> · now [${fmt(t.dice, t.hit, t.lethal)}] → <b>${c.crit} crit, ${c.norm} hit</b>${note}`);
  changed();
}
export function setHit(who, h) { tray(who).hit = Math.max(2, Math.min(6, h | 0)); changed(); }
export function clearDice(who) { Object.assign(tray(who), { dice: [], rerolled: [], label: "", lethal: 6 }); changed(); }
// replace both trays from the network (already cleaned)
export function setDiceTray(trays) { trays.forEach((d, s) => Object.assign(diceTrays[s], d, { who: s })); renderDice(); }
export const exportDice = () => diceTrays.map(t => ({ ...t, dice: [...t.dice], rerolled: [...t.rerolled] }));

// allowFn(side): may this browser roll in that side's tray
export function wireDice(allowFn) { canRoll = allowFn; renderDice(); }
export function renderDice() { for (const fn of renders) fn(); }
