/**
 * Kill Team (2024) core rules, as far as SkirmishTable models them.
 */
import { effMove } from '../engine/dice.js';
import { counterCap } from '../engine/turn.js';

const COUNTER_MOVE = 2;   // a counteracting operative moves at most this far

export default {
  id: 'killteam',
  name: 'Kill Team (2024)',
  short: 'Kill Team',
  blurb: 'Moves in whole-inch increments; Reposition then Dash 3″; climbing costs the height (at least 2″), onto upper floors too; drops are free up to 2″ per action; cover from terrain (not other operatives) within 1″ and obscured by heavy terrain more than 1″ from the shooter and 2″ from the target, neither within 2″; Conceal/Engage orders; four turning points with initiative, CP and counteracts tracked.',
  baseMm: 28,              // base diameter
  controlRange: 1,         // melee, objective control and the shaded ring round a selected model
  increment: 1,            // moves are paid in increments of this many inches (0 = measured exactly)
  moves: {
    primary:   { label: 'Reposition', verb: 'repositions', allow: op => counterCap(op, effMove(op), COUNTER_MOVE),     climb: true },
    secondary: { label: 'Dash',       verb: 'dashes',      allow: op => counterCap(op, 3, COUNTER_MOVE),              climb: false },
    charge:    { label: 'Charge',     verb: 'charges',     allow: op => counterCap(op, effMove(op) + 2, COUNTER_MOVE), climb: true },
  },
  climbUp: h => Math.max(2, h),          // each climb counts as at least 2″
  climbDown: h => Math.max(0, h - 2),    // the first 2″ of a drop are free
  dropFree: 2,                           // ...and those 2″ are for the whole action, shared by every drop in it
  cover: { range: 1, voidWithin: 2 },    // intervening terrain within `range` of the target; no cover or obscuring inside `voidWithin`
  obscure: { fromShooter: 1, fromTarget: 2 },  // sight-blocking terrain more than these from the shooter's / target's base
  orders: true,                          // Conceal/Engage: concealed in cover = not a valid target
  vantage: { accurate: [2, 4] },         // a Vantage Point this many inches above the target gives Accurate 1 / 2
  fallBack: { ap: 2 },                   // moving away from an enemy within control range costs this many AP; not in an activation with a Reposition or Charge
  // The turn sequence (engine/turn.js). CP: `setup` before the battle, `first` each in turning
  // point 1, then `init` for the side with initiative and `other` for the side without.
  // A tied initiative roll-off goes to the side that didn't have initiative last time; the
  // app shows the dice and never picks the winner (teams have their own modifiers).
  // Counteract: with no ready operative left while the enemy has some, an expended operative
  // on Engage may take one action of `ap` AP for free, once per turning point (its moves are
  // capped at COUNTER_MOVE). Some teams counteract on Conceal too: a tick box per side.
  turn: { points: 4, cp: { setup: 2, first: 1, init: 1, other: 2 }, counteract: { ap: 1, move: COUNTER_MOVE } },
  // Kill Op: 1VP per kill grade, grade g of 5 at that share of the enemy's starting operatives
  // (rounded; teams count as 5 to 14), and `bonus` VP at the end for the higher grade.
  killOp: { grades: 5, min: 5, max: 14, bonus: 1 },
};
