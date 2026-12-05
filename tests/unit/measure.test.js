import { describe, expect, it } from 'vitest';
import { legText, tapeText, tapeView, tenth, totalText } from '../../src/engine/measure.js';

// 32mm bases: radius 32 / 50.8 = 0.63"
const R = 32 / 50.8;
const ops = { A1: { x: 2, y: 2, z: 0, base: 32 }, B1: { x: 8, y: 2, z: 0, base: 32 }, B2: { x: 2, y: 6, z: 3, base: 32 } };
const opAt = id => ops[id];
const tape = t => ({ from: null, to: null, done: true, cur: null, ...t });

describe("tape numbers", () => {
  it("rounds up to a tenth, so 3.0 always means within 3", () => {
    expect(tenth(2.91)).toBe(3);
    expect(tenth(3)).toBe(3);
    expect(tenth(3.0000001)).toBe(3);     // float noise is not a tenth
    expect(tenth(3.01)).toBe(3.1);
    expect(tapeText(3.01)).toBe("3.1″");
    expect(tapeText(-1)).toBe("0.0″");
  });
});

describe("tape legs", () => {
  it("adds the legs of a tape round a corner", () => {
    const v = tapeView(tape({ pts: [[0, 0, 0], [3, 0, 0], [3, 4, 0]] }));
    expect(v.legs.map(l => l.len)).toEqual([3, 4]);
    expect(v.total).toBe(7);
    expect(v.ghost).toBe(null);           // no operative on it: nothing to place
    expect(totalText(v)).toBe("7.0″");
  });
  it("counts a height change as a climb on top of the walk", () => {
    const v = tapeView(tape({ pts: [[0, 0, 0], [3, 0, 2]] }));
    expect(v.total).toBe(5);
    expect(legText(v.legs[0])).toBe("3.0″ + 2.0″ up");
    expect(legText(tapeView(tape({ pts: [[0, 0, 2], [3, 0, 0]] })).legs[0])).toBe("3.0″ + 2.0″ down");
  });
  it("follows the pointer until it is finished", () => {
    const live = tape({ pts: [[0, 0, 0]], done: false, cur: { x: 0, y: 2, z: 0, op: null } });
    expect(tapeView(live).total).toBe(2);
    expect(tapeView({ ...live, done: true }).total).toBe(0);
    expect(tapeView(tape({ pts: [] }))).toBe(null);
  });
});

describe("tape and bases", () => {
  it("measures edge to edge between two operatives", () => {
    const v = tapeView(tape({ from: "A1", pts: [[2, 2, 0]], to: "B1" }), opAt);
    expect(v.total).toBeCloseTo(6 - 2 * R, 9);
    expect(totalText(v)).toBe(tapeText(6 - 2 * R) + " edge to edge");
    // the base that walked the tape ends up touching the other one
    expect(v.ghost.x).toBeCloseTo(8 - 2 * R, 5);
    expect(v.ghost.y).toBeCloseTo(2, 9);
    expect(Math.hypot(v.ghost.x - 8, v.ghost.y - 2)).toBeGreaterThan(2 * R);   // touching, not overlapping
    // and the line is drawn between the two base edges
    expect(v.legs[0].p.x).toBeCloseTo(2 + R, 9);
    expect(v.legs[0].q.x).toBeCloseTo(8 - R, 9);
  });
  it("measures a free point to the edge of a base", () => {
    const v = tapeView(tape({ pts: [[5, 2, 0]], to: "B1" }), opAt);
    expect(v.total).toBeCloseTo(3 - R, 9);
    expect(totalText(v)).toMatch(/to base edge$/);
  });
  it("walks the corners, then measures from the base on the last corner", () => {
    const v = tapeView(tape({ from: "A1", pts: [[2, 2, 0], [2, 4, 0], [5, 2, 0]], to: "B1" }), opAt);
    expect(v.legs[0].len).toBe(2);
    expect(v.legs[2].len).toBeCloseTo(3 - 2 * R, 9);
    expect(v.legs[2].edge).toBe(true);
  });
  it("uses the straight line in 3D to a base on another floor", () => {
    const v = tapeView(tape({ from: "A1", pts: [[2, 2, 0]], to: "B2" }), opAt);
    expect(v.total).toBeCloseTo(Math.hypot(4 - 2 * R, 3), 9);
    expect(v.ghost).toBe(null);           // can't stand "touching" a base on another floor
  });
  it("puts the walking base on the end of a free tape", () => {
    const v = tapeView(tape({ from: "A1", pts: [[2, 2, 0], [5, 6, 0]] }), opAt);
    expect(v.total).toBe(5);
    expect(v.ghost).toEqual({ x: 5, y: 6, z: 0, r: R });
  });
  it("snaps the live end to the operative under the pointer, but not to its own", () => {
    const live = { from: "A1", pts: [[2, 2, 0]], to: null, done: false };
    expect(tapeView({ ...live, cur: { x: 7.9, y: 2.1, z: 0, op: "B1" } }, opAt).toId).toBe("B1");
    const self = tapeView({ ...live, cur: { x: 2.2, y: 2, z: 0, op: "A1" } }, opAt);
    expect(self.toId).toBe(null);
    expect(self.total).toBeCloseTo(0.2, 9);
  });
  it("forgets an operative that is gone", () => {
    const v = tapeView(tape({ from: "A9", pts: [[2, 2, 0], [5, 2, 0]], to: "B9" }), opAt);
    expect(v.from).toBe(null);
    expect(v.to).toBe(null);
    expect(v.total).toBe(3);
    expect(v.ghost).toBe(null);
  });
  it("keeps the live end when the operative under the pointer is gone", () => {
    const v = tapeView({ from: null, to: null, done: false, pts: [[2, 2, 0]], cur: { x: 5, y: 2, z: 0, op: "B9" } }, opAt);
    expect(v.toId).toBe(null);
    expect(v.legs.length).toBe(1);
    expect(v.total).toBe(3);
  });
});

describe("a tape whose operative moved", () => {
  it("starts where the operative stands now, not where it was first clicked", () => {
    // clicked at (0, 2); the operative has since gone back to (2, 2) (an Undo, or a host update)
    const v = tapeView(tape({ from: "A1", pts: [[0, 2, 0], [5, 2, 0]] }), opAt);
    expect(v.pts[0]).toEqual({ x: 2, y: 2, z: 0 });
    expect(v.total).toBe(3);
  });
});
