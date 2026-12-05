import { describe, expect, it } from 'vitest';
import { ROLL_OFF, counterForecast, counteractors, cpGain, counterCap, forgetOp, freshRollOff, freshTray, rollOff, killGrade, killThresholds, readyOps, startCP, tieGoesTo, tray, turnStatus } from '../../src/engine/turn.js';
import killteam from '../../src/rules/killteam.js';
import { cleanTray } from '../../src/net/protocol.js';

const T = killteam.turn, K = killteam.killOp;
const op = (id, ready = true, order = "engage", alive = true) => ({ id, team: id[0] === "A" ? 0 : 1, ready, order, alive, move: 6, wounds: 10, maxW: 10 });

describe('initiative and CP', () => {
  it('a tie goes to the side without initiative last time; the dice pick nobody', () => {
    expect(tieGoesTo(0)).toBe(1);
    expect(tieGoesTo(1)).toBe(0);
    expect(tieGoesTo(null)).toBe(null);   // nobody had it yet
  });
  it('3CP each before the first activation, then 1 with initiative and 2 without', () => {
    expect(startCP(T)).toBe(3);
    expect(startCP(undefined)).toBe(3);
    expect(cpGain(1, 0, T)).toEqual([1, 1]);
    expect(cpGain(2, 0, T)).toEqual([1, 2]);
    expect(cpGain(4, 1, T)).toEqual([2, 1]);
  });
});

describe('whose go it is', () => {
  it('starts in the Strategy phase until initiative is decided', () => {
    const ops = [op("A1"), op("B1")];
    expect(turnStatus(ops, freshTray()).phase).toBe("strategy");
    expect(turnStatus(ops, { ...freshTray(), init: 1 })).toMatchObject({ phase: "firefight", kind: "activate", side: 1, left: [1, 1] });
  });
  it('alternates while both sides have ready operatives', () => {
    const ops = [op("A1"), op("A2"), op("B1"), op("B2")];
    expect(turnStatus(ops, { ...freshTray(), init: 0, turn: 1 })).toMatchObject({ kind: "activate", side: 1 });
    expect(readyOps(ops, 0).length).toBe(2);
  });
  it('a side with nobody ready may counteract with an expended Engage operative, once each', () => {
    const ops = [op("A1", false), op("A2", false, "conceal"), op("B1"), op("B2", false)];
    const t = { ...freshTray(), init: 0, turn: 0 };
    const st = turnStatus(ops, t);
    expect(st).toMatchObject({ kind: "counteract", side: 0 });
    expect(st.can.map(o => o.id)).toEqual(["A1"]);       // A2 is on Conceal
    expect(counteractors(ops, { ...t, ca: ["A1"] }, 0)).toEqual([]);
    // nobody left to counteract with: the other side just carries on. A2 is held back
    // only by its order, so the turn bar can still offer the team's tick box
    expect(turnStatus(ops, { ...t, ca: ["A1"] })).toMatchObject({ kind: "activate", side: 1, held: 0 });
    expect(turnStatus(ops, { ...t, ca: ["A1", "A2"] }).held).toBe(undefined);
    // a ruleset without orders doesn't ask for Engage
    expect(counteractors(ops, t, 0, false).map(o => o.id)).toEqual(["A1", "A2"]);
  });
  it('a side that counteracts on Conceal too is offered any expended operative', () => {
    const ops = [op("A1", false), op("A2", false, "conceal"), op("B1"), op("B2", false, "conceal")];
    const t = { ...freshTray(), init: 0, turn: 0, cc: [true, false] };
    expect(turnStatus(ops, t).can.map(o => o.id)).toEqual(["A1", "A2"]);
    expect(counteractors(ops, { ...t, ca: ["A2"] }, 0).map(o => o.id)).toEqual(["A1"]);   // still once each
    // the other side didn't tick it: its Conceal operative stays out
    ops[0].ready = true; ops[2].ready = false;
    expect(counteractors(ops, t, 1).map(o => o.id)).toEqual(["B1"]);
    expect(counteractors(ops, { ...t, cc: [true, true] }, 1).map(o => o.id)).toEqual(["B1", "B2"]);
    expect(counteractors(ops, { ...t, cc: undefined }, 1).map(o => o.id)).toEqual(["B1"]);   // a tray from before the tick box
  });
  it('forecasts the counteracts still to come', () => {
    const team = (p, n, ready = n) => Array.from({ length: n }, (_, i) => op(p + (i + 1), i < ready));
    const t = { ...freshTray(), init: 0, turn: 0 };
    expect(counterForecast([...team("A", 3), ...team("B", 3)], t)).toBe(null);                  // both run out together
    expect(counterForecast([...team("A", 4), ...team("B", 3)], t)).toBe(null);                  // A goes first and last
    expect(counterForecast([...team("A", 3), ...team("B", 4)], t)).toEqual({ side: 0, goes: 1, can: 1 });
    expect(counterForecast([...team("A", 2), ...team("B", 6)], t)).toEqual({ side: 0, goes: 4, can: 2 });   // two operatives, once each
    // who goes first changes it, so it can be asked before initiative is decided
    const big = [...team("A", 6), ...team("B", 10)];
    expect(counterForecast(big, freshTray())).toBe(null);
    expect(counterForecast(big, freshTray(), true, 0)).toEqual({ side: 0, goes: 4, can: 4 });
    expect(counterForecast(big, freshTray(), true, 1)).toEqual({ side: 0, goes: 3, can: 3 });
    // A is out, B has 3 to come; A's go now: the chance on offer counts
    const late = [...team("A", 3, 0), ...team("B", 3)];
    late[1].order = "conceal";
    expect(counterForecast(late, t)).toEqual({ side: 0, goes: 3, can: 2 });                     // A2 is on Conceal
    expect(counterForecast(late, { ...t, cc: [true, false] })).toEqual({ side: 0, goes: 3, can: 3 });
    expect(counterForecast(late, t, false)).toEqual({ side: 0, goes: 3, can: 3 });              // a ruleset without orders
    expect(counterForecast(late, { ...t, ca: ["A1"] })).toEqual({ side: 0, goes: 3, can: 1 });
    // a counteract under way is not one to come: the go passes to B first
    expect(counterForecast(late, { ...t, ca: ["A1"], ctr: "A1" })).toEqual({ side: 0, goes: 2, can: 1 });
    expect(counterForecast(late, { ...t, turn: 1 })).toEqual({ side: 0, goes: 2, can: 2 });
  });
  it('no counteract while the side still has someone ready, or once the enemy has nobody ready', () => {
    expect(counteractors([op("A1"), op("A2", false), op("B1")], freshTray(), 0)).toEqual([]);
    expect(counteractors([op("A1", false), op("B1", false)], freshTray(), 0)).toEqual([]);
  });
  it('shows the operative that is counteracting, then the end of the turning point', () => {
    const ops = [op("A1", false), op("B1")];
    expect(turnStatus(ops, { ...freshTray(), init: 0, turn: 0, ca: ["A1"], ctr: "A1" })).toMatchObject({ kind: "counteracting", side: 0, op: ops[0] });
    ops[1].ready = false;
    expect(turnStatus(ops, { ...freshTray(), init: 0, turn: 0 }).phase).toBe("end");
  });
  it('incapacitated operatives count for nothing', () => {
    const ops = [op("A1", true, "engage", false), op("A2", false), op("B1")];
    expect(turnStatus(ops, { ...freshTray(), init: 0, turn: 0 })).toMatchObject({ kind: "counteract", side: 0 });
  });
  it('a counteracting operative moves 2″ at most, by any move', () => {
    const a = op("A1", false);
    expect(killteam.moves.primary.allow(a)).toBe(6);
    tray.ctr = "A1";
    try {
      expect(killteam.moves.primary.allow(a)).toBe(2);
      expect(killteam.moves.secondary.allow(a)).toBe(2);
      expect(killteam.moves.charge.allow(a)).toBe(2);
      expect(killteam.moves.charge.allow(op("A2"))).toBe(8);
      expect(counterCap(a, 1, 2)).toBe(1);
      // the ruleset's `turn.counteract.move` is the cap the moves use, not a number of their own
      T.counteract.move = 1;
      expect(killteam.moves.primary.allow(a)).toBe(1);
      expect(killteam.moves.charge.allow(a)).toBe(1);
    } finally { tray.ctr = null; T.counteract.move = 2; }
  });
});

describe('the Kill Op', () => {
  it('grades by the share of the enemy team that is down', () => {
    expect(killThresholds(5, K)).toEqual([1, 2, 3, 4, 5]);
    expect(killThresholds(6, K)).toEqual([1, 2, 4, 5, 6]);
    expect(killThresholds(8, K)).toEqual([2, 3, 5, 6, 8]);
    expect(killThresholds(10, K)).toEqual([2, 4, 6, 8, 10]);
    expect(killThresholds(14, K)).toEqual([3, 6, 8, 11, 14]);
  });
  it('small and huge teams count as 5 and 14', () => {
    expect(killThresholds(3, K)).toEqual(killThresholds(5, K));
    expect(killThresholds(20, K)).toEqual(killThresholds(14, K));
  });
  it('counts the grades reached', () => {
    expect(killGrade(0, 8, K)).toBe(0);
    expect(killGrade(1, 8, K)).toBe(0);
    expect(killGrade(2, 8, K)).toBe(1);
    expect(killGrade(3, 8, K)).toBe(2);
    expect(killGrade(8, 8, K)).toBe(5);
    expect(killGrade(6, 6, K)).toBe(5);
  });
});

describe('the tray from another browser', () => {
  const d = freshTray();
  it('keeps the turn sequence in its known shapes', () => {
    expect(cleanTray({ tp: 2, cp: [1, 4], vp: [0, 2], init: 1, prev: 0, turn: 0, ca: ["A1", "B2", "A1"], ctr: "B2", cc: [false, true] }, d))
      .toEqual({ tp: 2, cp: [1, 4], vp: [0, 2], init: 1, prev: 0, turn: 0, ca: ["A1", "B2"], ctr: "B2", cc: [false, true] });
  });
  it('drops junk', () => {
    expect(cleanTray({ tp: 2, cp: [1, 4], vp: [0, 2], init: 7, prev: "x", turn: "A", ca: ["<b>", 3, "Z9"], ctr: {}, cc: ["yes", 1] }, d))
      .toEqual({ tp: 2, cp: [1, 4], vp: [0, 2], init: null, prev: null, turn: null, ca: [], ctr: null, cc: [false, false] });
    expect(cleanTray({ tp: 3, cp: [0, 0], vp: [0, 0] }, d)).toMatchObject({ init: null, turn: null, ca: [], ctr: null, cc: [false, false] });   // a game from before the tracker
  });
});

describe('the roll-off in the dice boxes', () => {
  const die = (n, v = 3, label = "", rerolled = []) => ({ dice: [v], n, label, rerolled });
  const run = (mem, tp, trays) => rollOff(mem, tp, trays);
  it('dice lying there when the turning point began are not a roll-off', () => {
    let r = run(freshRollOff(), 1, [die(4), die(7)]);
    expect(r.show).toBe(false);
    r = run(r.mem, 1, [die(5), die(7)]);                 // one side alone
    expect(r.show).toBe(false);
    r = run(r.mem, 1, [die(5), die(8)]);
    expect(r.show).toBe(true);
    expect(run(r.mem, 2, [die(5), die(8)]).show).toBe(false);   // the next turning point: an old roll again
  });
  it('after a pair, one side throwing again alone is not paired with the other side\'s old die', () => {
    let r = run(freshRollOff(), 1, [die(0), die(0)]);
    r = run(r.mem, 1, [die(1, 2), die(1, 2)]);           // 2 v 2, a tie
    expect(r.show).toBe(true);
    r = run(r.mem, 1, [die(2, 6), die(1, 2)]);           // side 0 throws a fresh die
    expect(r.show).toBe(false);
    expect(run(r.mem, 1, [die(3, 5), die(1, 2)]).show).toBe(false);   // and again: still waiting
    r = run(r.mem, 1, [die(2, 6), die(2, 4)]);           // now side 1 has thrown too
    expect(r.show).toBe(true);
    expect(run(r.mem, 1, [die(2, 6), die(2, 4)]).show).toBe(true);    // drawn again, nothing rolled
  });
  it('a side re-rolling its own die keeps the pair', () => {
    let r = run(freshRollOff(), 1, [die(0), die(0)]);
    r = run(r.mem, 1, [die(1, 2), die(1, 5)]);
    r = run(r.mem, 1, [die(2, 6, "", [0]), die(1, 5)]);
    expect(r.show).toBe(true);
  });
  it('dice rolled for something else are not a roll-off', () => {
    let r = run(freshRollOff(), 2, [die(0), die(0)]);
    expect(run(r.mem, 2, [die(1, 4, "Gunner shoots"), die(1, 5, "Trooper saves")]).show).toBe(false);
    expect(run(r.mem, 2, [die(1, 4, ROLL_OFF), die(1, 5, ROLL_OFF)]).show).toBe(true);
    expect(run(r.mem, 2, [{ dice: [4, 4], n: 1, label: "", rerolled: [] }, die(1, 5)]).show).toBe(false);   // two dice
  });
});

describe('an operative taken off the roster', () => {
  it('takes its counteract with it: a new operative with its id starts clean', () => {
    const t = { ...freshTray(), init: 0, turn: 0, ca: ["A1", "A2"], ctr: "A2" };
    forgetOp(t, { id: "A2", team: 0 });
    expect(t).toMatchObject({ ca: ["A1"], ctr: null, turn: 1 });   // the go passes back
    forgetOp(t, { id: "B3", team: 1 });                             // not counteracting: the go stays
    expect(t).toMatchObject({ ca: ["A1"], ctr: null, turn: 1 });
  });
});
