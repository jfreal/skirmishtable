// Weapon rules in the dice engine: each rule on given dice, so the result is exact.
import { afterEach, describe, expect, it } from 'vitest';
import { WPN } from '../../src/config.js';
import { fightRoll, rollAttack, rollDefence, shootRoll, wr } from '../../src/engine/dice.js';
import { mkOp } from '../../src/engine/world.js';

const seq = vals => { let i = 0; const die = () => vals[i++]; die.used = () => i; return die; };
const atk = (n, hit, rules, vals, acc = 0) => { const r = rollAttack(n, hit, rules, seq(vals), acc); return [r.dice, r.crit, r.norm]; };

describe("reading a weapon's rules", () => {
  it("finds a rule's number, 1 for a rule without one, 0 for a rule it doesn't have", () => {
    const rules = ["Lethal 5+", "Piercing Crits 1", "Rending", "Devastating 2"];
    expect(["Lethal", "Piercing Crits", "Piercing", "Rending", "Devastating", "Shock"].map(n => wr(rules, n))).toEqual([5, 1, 0, 1, 2, 0]);
    expect(wr(["piercing 2"], "Piercing")).toBe(2);
    expect(wr(undefined, "Lethal")).toBe(0);
  });
});

describe("attack dice", () => {
  it("counts crits and hits; a 1 always misses", () => {
    expect(atk(4, 3, [], [6, 5, 1, 2])).toEqual([[6, 5, 1, 2], 1, 1]);
    expect(atk(3, 2, [], [1, 2, 6])).toEqual([[1, 2, 6], 1, 1]);
  });
  it("Lethal: lower dice are crits too", () => {
    expect(atk(4, 3, ["Lethal 5+"], [6, 5, 4, 2])).toEqual([[6, 5, 4, 2], 2, 1]);
    expect(atk(2, 6, ["Lethal 5+"], [5, 4])).toEqual([[5, 4], 1, 0]);   // a crit even when it would miss
  });
  it("Accurate: dice kept as hits without rolling them, two at most", () => {
    expect(atk(4, 3, ["Accurate 1"], [2, 2, 2])).toEqual([[2, 2, 2], 0, 1]);
    expect(atk(4, 3, [], [6, 2], 2)).toEqual([[6, 2], 1, 2]);              // from a Vantage Point
    expect(atk(4, 3, ["Accurate 2"], [6, 2], 2)).toEqual([[6, 2], 1, 2]);  // never more than two
  });
  it("Balanced, Ceaseless and Relentless roll misses again, once", () => {
    expect(atk(4, 3, ["Balanced"], [2, 1, 4, 6, 5])).toEqual([[5, 1, 4, 6], 1, 2]);       // the first miss only
    expect(atk(4, 3, ["Balanced"], [3, 4, 5, 6])).toEqual([[3, 4, 5, 6], 1, 3]);          // nothing to roll again
    expect(atk(4, 3, ["Ceaseless"], [2, 1, 2, 6, 4, 1])).toEqual([[4, 1, 1, 6], 1, 1]);   // both 2s, not the 1
    expect(atk(4, 3, ["Relentless"], [2, 1, 4, 6, 1, 5])).toEqual([[1, 5, 4, 6], 1, 2]);  // every miss, and a new miss stays
  });
  it("a Vantage Point's Accurate below zero doesn't take the weapon's away", () => {
    expect(rollAttack(4, 3, ["Accurate 1"], seq([2, 2, 2]), -1).norm).toBe(1);
  });
  it("Severe, Punishing and Rending change what is kept", () => {
    expect(atk(4, 3, ["Severe"], [3, 4, 2, 2])).toEqual([[3, 4, 2, 2], 1, 1]);            // no crit: a hit becomes one
    expect(atk(4, 3, ["Severe"], [6, 4, 2, 2])).toEqual([[6, 4, 2, 2], 1, 1]);            // a crit already: nothing
    expect(atk(4, 3, ["Rending"], [6, 4, 2, 2])).toEqual([[6, 4, 2, 2], 2, 0]);
    expect(atk(4, 3, ["Rending"], [5, 4, 2, 2])).toEqual([[5, 4, 2, 2], 0, 2]);           // needs a crit
    expect(atk(4, 3, ["Punishing"], [6, 4, 2, 2])).toEqual([[6, 4, 2, 2], 1, 2]);
    expect(atk(4, 3, ["Punishing"], [5, 4, 2, 2])).toEqual([[5, 4, 2, 2], 0, 2]);
    // Severe made the only crit: Punishing and Rending stay out of it
    expect(atk(4, 3, ["Severe", "Punishing", "Rending"], [3, 4, 2, 2])).toEqual([[3, 4, 2, 2], 1, 1]);
    // a rolled crit: Punishing turns a miss into a hit, then Rending turns a hit into a crit
    expect(atk(4, 3, ["Severe", "Punishing", "Rending"], [6, 2, 2, 2])).toEqual([[6, 2, 2, 2], 2, 0]);
  });
  it("names the rules that changed something", () => {
    expect(rollAttack(4, 3, ["Rending", "Balanced"], seq([6, 4, 2, 5])).notes).toEqual(["Balanced: one die rolled again", "Rending: a hit becomes a crit"]);
    expect(rollAttack(4, 3, ["Rending", "Balanced"], seq([3, 4, 3, 5])).notes).toEqual([]);
  });
});

describe("defence dice", () => {
  it("rolls fewer dice when told to; the cover save comes out of them", () => {
    expect(rollDefence(4, false, seq([4, 4, 4]), 2).dice).toEqual([4, 4]);
    const c = rollDefence(4, true, seq([2, 2, 2]), 2);
    expect([c.dice, c.norm, c.cover]).toEqual([[2], 1, true]);
    const none = rollDefence(4, true, seq([]), 0);
    expect([none.dice, none.norm, none.cover]).toEqual([[], 0, false]);
  });
});

describe("a shot with weapon rules", () => {
  const was = WPN.firearm.rules;
  afterEach(() => { WPN.firearm.rules = was; });
  const shoot = (rules, vals, what = {}) => {
    WPN.firearm.rules = rules;
    const a = mkOp("A1", 0, "Tir", "trooper", 2, 2), b = mkOp("B1", 1, "Sarn", "trooper", 20, 2);   // Firearm: 4 dice, 4+, 3/4 damage; a 4+ save
    const die = seq(vals), r = shootRoll({ w: "firearm", acc: 0, obsc: false, cover: false, ...what }, a, b, die);
    return [r.atk.dice.length, r.dfn.dice.length, r.dmg, die.used()];
  };
  it("plain: three defence dice, crits and hits saved in the target's favour", () => {
    expect(shoot([], [6, 4, 2, 2, 6, 2, 2])).toEqual([4, 3, 3, 7]);     // the crit save stops the crit
    expect(shoot([], [6, 4, 2, 2, 4, 4, 2])).toEqual([4, 3, 4, 7]);     // a normal save stops the hit; one more can't stop the crit
  });
  it("Piercing takes defence dice away; Piercing Crits only with a crit", () => {
    expect(shoot(["Piercing 1"], [4, 4, 2, 2, 2, 2])).toEqual([4, 2, 6, 6]);
    expect(shoot(["Piercing Crits 1"], [4, 4, 2, 2, 2, 2, 2])).toEqual([4, 3, 6, 7]);
    expect(shoot(["Piercing Crits 1"], [6, 4, 2, 2, 2, 2])).toEqual([4, 2, 7, 6]);
    expect(shoot(["Piercing 2"], [4, 2, 2, 2, 2], { cover: true })).toEqual([4, 0, 0, 4]);   // one die left, kept as the cover save
  });
  it("Saturate: no cover save", () => {
    expect(shoot([], [4, 2, 2, 2, 2, 2], { cover: true })).toEqual([4, 2, 0, 6]);
    expect(shoot(["Saturate"], [4, 2, 2, 2, 2, 2, 2], { cover: true })).toEqual([4, 3, 3, 7]);
  });
  it("Devastating: a crit does damage before the saves, and still counts if it isn't saved", () => {
    expect(shoot(["Devastating 2"], [6, 2, 2, 2, 6, 2, 2])).toEqual([4, 3, 2, 7]);   // saved, but 2 got through at once
    expect(shoot(["Devastating 2"], [6, 2, 2, 2, 2, 2, 2])).toEqual([4, 3, 6, 7]);
    expect(shoot(["Devastating 2"], [6, 2, 2, 2, 2, 2, 2], { obsc: true })).toEqual([4, 3, 0, 7]);   // obscured: no crit left
    // obscured keeps no crit, so Punishing finds none: 6 4 2 2 is two successes, one discarded
    expect(shoot(["Punishing", "Rending"], [6, 4, 2, 2, 2, 2, 2], { obsc: true })).toEqual([4, 3, 3, 7]);
  });
  it("Accurate on the weapon adds to a Vantage Point's", () => {
    expect(shoot(["Accurate 1"], [2, 2, 2, 2, 2, 2])).toEqual([3, 3, 3, 6]);
    expect(shoot(["Accurate 1"], [2, 2, 2, 2, 2], { acc: 1 })).toEqual([2, 3, 6, 5]);
  });
});

describe("a fight with weapon rules", () => {
  const was = [WPN.knife.rules, WPN.blades.rules];
  afterEach(() => { [WPN.knife.rules, WPN.blades.rules] = was; });
  it("Shock: the first crit strike throws away one of the enemy's hits", () => {
    const a = mkOp("A1", 0, "Tir", "trooper", 2, 2), b = mkOp("B1", 1, "Sarn", "trooper", 3, 2);   // knives: 3 dice, 4+, 2/3 damage; 9 wounds each
    const dice = [6, 2, 2, 4, 2, 2];   // A: one crit. B: one hit.
    WPN.knife.rules = [];
    let r = fightRoll({ wa: "knife", wb: "knife" }, a, b, seq(dice));
    expect([r.a.wounds, r.b.wounds, r.notes]).toEqual([7, 6, []]);
    WPN.knife.rules = ["Shock"];
    r = fightRoll({ wa: "knife", wb: "knife" }, a, b, seq(dice));
    expect([r.a.wounds, r.b.wounds, r.notes]).toEqual([9, 6, ["Tir: Shock"]]);   // B's hit is gone before it strikes
    r = fightRoll({ wa: "knife", wb: "knife" }, a, b, seq([6, 2, 2, 2, 2, 2]));
    expect(r.notes).toEqual([]);   // B had nothing to throw away: no note
  });
  it("Lethal and the re-rolls work in a fight too", () => {
    const a = mkOp("A1", 0, "Tir", "trooper", 2, 2), b = mkOp("B1", 1, "Sarn", "trooper", 3, 2);
    WPN.knife.rules = ["Lethal 5+"];
    const r = fightRoll({ wa: "knife", wb: "knife" }, a, b, seq([5, 2, 2, 2, 2, 2]));
    expect([r.ra.crit, r.b.wounds]).toEqual([1, 6]);
  });
});
