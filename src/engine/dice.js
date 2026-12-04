/**
 * Dice and injury helpers, and the dice part of Shoot and Fight. `die` gives the next D6:
 * Math.random offline, the shared roll online (src/net/fairdice.js), so both players'
 * browsers can work out the same result from the same dice.
 */
import { WPN } from '../config.js';

/* ---------- weapon rules ---------- */
// A weapon's rules are short strings: a name, and for some a number ("Lethal 5+",
// "Piercing 1", "Rending"). The ones the dice know, in our own words:
//   Accurate x        x attack dice are kept as hits without being rolled (2 at most, with a Vantage Point's)
//   Balanced          one missed attack die is rolled again
//   Ceaseless         every attack die showing one missed value is rolled again
//   Relentless        every missed attack die is rolled again
//   Lethal x+         attack dice of x or more are crits
//   Severe            with no crit, one hit becomes a crit (then Punishing and Rending don't apply)
//   Punishing         with a crit, one miss becomes a hit
//   Rending           with a crit, one hit becomes a crit
//   Piercing x        the target rolls x fewer defence dice
//   Piercing Crits x  the same, but only with a crit
//   Saturate          the target keeps no cover save
//   Devastating x     in a shot, each crit does x damage at once, before the saves, and still counts
//   Shock             in a fight, the first crit strike also throws away one of the enemy's hits (a crit if it has none)
// Rules about ranges, targets, limits and what happens after (Blast, Heavy, Hot, Limited,
// Range, Seek, Silent, Stun, Torrent, Brutal...) are shown on the card and left to the players.
export const DICE_RULES = ["Accurate", "Balanced", "Ceaseless", "Relentless", "Lethal", "Severe", "Punishing", "Rending",
  "Piercing", "Piercing Crits", "Saturate", "Devastating", "Shock"];
// The number of rule `name` on a weapon: wr(["Lethal 5+"], "Lethal") = 5. A rule without a
// number counts 1; a rule the weapon doesn't have, 0.
export function wr(rules, name) {
  for (const r of rules || []) {
    const m = /^(.*?)(?:\s+(\d+)\+?)?$/.exec(String(r).trim());
    if (m && m[1].trim().toLowerCase() === name.toLowerCase()) return m[2] ? +m[2] : 1;
  }
  return 0;
}

/* ---------- dice ---------- */
export const d6 = () => 1 + Math.floor(Math.random()*6);
// n attack dice against `hit`, with the weapon's rules; `acc` = Accurate dice from elsewhere
// (a Vantage Point). Returns the dice rolled, the crits and hits kept, the Accurate dice
// (in `norm` already), the value a die crits on (`lethal`) and a note per rule that changed
// something. `noCrit`: an obscured shot keeps no crit, so the rules that need or make one
// (Severe, Punishing, Rending) don't apply.
export function rollAttack(n, hit, rules, die = d6, acc = 0, noCrit = false) {
  const L = wr(rules, "Lethal"), lethal = L >= 2 && L <= 6 ? L : 6;
  acc = Math.max(0, Math.min(n, 2, Math.max(0, acc | 0) + wr(rules, "Accurate")));
  const miss = v => v === 1 || (v < hit && v < lethal);
  let dice = Array.from({length: n - acc}, () => die());
  const notes = [];
  if (acc) notes.push(`Accurate ${acc}`);
  if (wr(rules, "Relentless")) {
    if (dice.some(miss)) notes.push("Relentless");
    dice = dice.map(v => miss(v) ? die() : v);
  } else if (wr(rules, "Ceaseless")) {
    // re-roll all dice of one missed result (pick the most common one)
    const fails = dice.filter(miss);
    if (fails.length) {
      const counts = {}; fails.forEach(v => counts[v] = (counts[v]||0)+1);
      const pick = +Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];
      dice = dice.map(v => v === pick ? die() : v);
      notes.push(`Ceaseless: ${pick}s rolled again`);
    }
  } else if (wr(rules, "Balanced")) {
    const i = dice.findIndex(miss);
    if (i >= 0) { dice[i] = die(); notes.push("Balanced: one die rolled again"); }
  }
  let crit = dice.filter(v => !miss(v) && v >= lethal).length;
  let norm = dice.filter(v => !miss(v) && v < lethal).length + acc;
  let fails = dice.length - crit - (norm - acc);
  if (noCrit) { /* crits are downgraded by the caller */ }
  else if (wr(rules, "Severe") && !crit && norm) { norm--; crit++; notes.push("Severe: a hit becomes a crit"); }
  else if (crit) {
    if (wr(rules, "Punishing") && fails) { fails--; norm++; notes.push("Punishing: a miss becomes a hit"); }
    if (wr(rules, "Rending") && norm) { norm--; crit++; notes.push("Rending: a hit becomes a crit"); }
  }
  return {dice, crit, norm, acc, lethal, notes};
}
// The target's saves: n defence dice, one of them kept unrolled as a normal save in cover.
export function rollDefence(save, cover, die = d6, n = 3) {
  const keep = cover && n > 0 ? 1 : 0;
  const rolled = Array.from({length: n - keep}, () => die());
  const crit = rolled.filter(v => v === 6).length;
  const norm = rolled.filter(v => v !== 6 && v !== 1 && v >= save).length + keep;
  return {dice: rolled, crit, norm, cover: !!keep};
}
export function effHit(op, w) { return Math.min(6, w.hit + (isInjured(op) ? 1 : 0)); }
export function isInjured(op) { return op.wounds < op.maxW/2; }
export function effMove(op) { return isInjured(op) ? Math.max(4, op.move-2) : op.move; }

/* ---------- Shoot and Fight, from the dice ---------- */
// One shot, `what` = {by, at, w: weapon key, acc: Accurate dice, obsc: obscured, cover}:
// the attack and defence dice and the damage. The shooter `a` and target `b` aren't changed.
// Null if the weapon isn't one of the shooter's ranged weapons.
export function shootRoll(what, a, b, die = d6) {
  const w = WPN[what.w];
  if (!w || w.type !== "R" || !a.weapons.includes(what.w)) return null;
  const hit = effHit(a, w);
  // Accurate (the weapon's, and a Vantage Point's in `what.acc`): dice kept as hits unrolled
  const atk = rollAttack(w.atk, hit, w.rules, die, what.acc | 0, !!what.obsc);
  let aCrit = atk.crit, aNorm = atk.norm;
  const notes = [...atk.notes];
  if (what.obsc) { // crits become normal, then discard one success
    aNorm += aCrit; aCrit = 0;
    if (aNorm > 0) aNorm--;
    notes.push("obscured: crits downgraded, one success discarded");
  }
  const pierce = Math.max(wr(w.rules, "Piercing"), aCrit ? wr(w.rules, "Piercing Crits") : 0);
  if (pierce) notes.push(`Piercing: ${pierce} fewer defence ${pierce === 1 ? "die" : "dice"}`);
  const saturate = !!what.cover && !!wr(w.rules, "Saturate");
  if (saturate) notes.push("Saturate: no cover save");
  const dfn = rollDefence(b.save, !!what.cover && !saturate, die, Math.max(0, 3 - pierce));
  if (dfn.cover) notes.push("cover save banked");
  // Devastating: each crit does its damage at once, before the saves, and still counts below
  const dev = wr(w.rules, "Devastating") * aCrit;
  if (dev) notes.push(`Devastating: ${dev} at once`);
  let dCrit = dfn.crit, dNorm = dfn.norm;
  // resolve defence: crits block crits first, then normals; two normals stop a crit
  while (dCrit > 0) { if (aCrit > 0) {aCrit--; dCrit--;} else if (aNorm > 0) {aNorm--; dCrit--;} else break; }
  while (dNorm > 0) {
    if (aNorm > 0) {aNorm--; dNorm--;}
    else if (dNorm >= 2 && aCrit > 0) {aCrit--; dNorm -= 2;}
    else break;
  }
  return {w, hit, atk, dfn, dmg: dev + aNorm * w.dmgN + aCrit * w.dmgC, notes};
}
// The melee weapon an operative fights with: its chosen one if that is melee, else its
// first melee weapon, else a knife.
export const meleeKey = op => WPN[op.weapon] && WPN[op.weapon].type === "M" ? op.weapon
  : op.weapons.find(k => WPN[k] && WPN[k].type === "M") || "knife";
// One fight, `what` = {by, at, wa, wb: the two melee weapon keys}: both sides' dice, then
// alternate strikes (crits first, the attacker starts; nobody blocks). Returns the dice and both
// operatives' wounds and alive afterwards; `a` and `b` aren't changed. Null for a weapon
// that isn't the operative's (a knife always is).
export function fightRoll(what, a, b, die = d6) {
  const ok = (op, k) => WPN[k] && WPN[k].type === "M" && (k === "knife" || op.weapons.includes(k));
  if (!ok(a, what.wa) || !ok(b, what.wb)) return null;
  const wa = WPN[what.wa], wb = WPN[what.wb];
  const hitA = effHit(a, wa), hitB = effHit(b, wb);
  const ra = rollAttack(wa.atk, hitA, wa.rules, die), rb = rollAttack(wb.atk, hitB, wb.rules, die);
  const A = {wounds: a.wounds, alive: a.alive}, B = {wounds: b.wounds, alive: b.alive};
  const pools = [ {op:A, foe:B, w:wa, crit:ra.crit, norm:ra.norm, shock: wr(wa.rules, "Shock"), who: a.name},
                  {op:B, foe:A, w:wb, crit:rb.crit, norm:rb.norm, shock: wr(wb.rules, "Shock"), who: b.name} ];
  const notes = [...ra.notes.map(t => `${a.name}: ${t}`), ...rb.notes.map(t => `${b.name}: ${t}`)];
  let i = 0, guard = 0;
  while ((pools[0].crit+pools[0].norm > 0 || pools[1].crit+pools[1].norm > 0) && guard++ < 30) {
    const p = pools[i % 2];
    if (p.crit + p.norm > 0 && p.op.alive) {
      let dmg;
      if (p.crit > 0) {
        p.crit--; dmg = p.w.dmgC;
        if (p.shock) {   // Shock: the first crit strike also throws away one of the enemy's successes
          p.shock = 0;
          const q = pools[(i + 1) % 2];
          const had = q.norm + q.crit;
          if (q.norm > 0) q.norm--; else if (q.crit > 0) q.crit--;
          if (had) notes.push(`${p.who}: Shock`);   // a note only when a success was thrown away
        }
      } else { p.norm--; dmg = p.w.dmgN; }
      p.foe.wounds = Math.max(0, p.foe.wounds - dmg);
      if (p.foe.wounds === 0) { p.foe.alive = false; break; }
    }
    i++;
  }
  return {wa, wb, hitA, hitB, ra, rb, a: A, b: B, notes};
}
