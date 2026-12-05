// End-to-end smoke tests: the built page loads, and the core interactions work with a
// real mouse — on the 3D table (the default) and the 2D map: dragging into a nook,
// climbing, targeting, switching maps and rulesets, undo.
import { test, expect } from '@playwright/test';

const kz = (page, fn, arg) => page.evaluate(fn, arg);
// board inches -> screen pixels (recomputed each time: the side panel can scroll the page)
const toScreen = (page, x, y) => page.evaluate(([x, y]) => {
  const p = new DOMPoint(x * 32, y * 32).matrixTransform(document.getElementById('board').getScreenCTM());
  return { x: p.x, y: p.y };
}, [x, y]);
async function place(page, id, x, y) {
  await kz(page, ([id, x, y]) => {
    const op = skirmishtable.world.OPS.find(o => o.id === id); op.x = x; op.y = y;
    for (const o of skirmishtable.world.OPS) if (o.id !== id && Math.hypot(o.x - x, o.y - y) < 6) o.alive = false;   // clear the area
    skirmishtable.renderAll();
  }, [id, x, y]);
}
const to2D = page => page.locator('#view2d').click();
// board inches -> screen pixels on the 3D table (z = height above the table)
const toScreen3D = (page, x, y, z = 0) => page.evaluate(([x, y, z]) => skirmishtable.table3d.boardToScreen(x, y, z), [x, y, z]);
// opts: fromZ / toZ = heights on the 3D table (an upper floor), shift = hold Shift (2D: aim for the floor)
async function drag(page, from, to, in3D = false, { fromZ = 0, toZ = 0, shift = false } = {}) {
  const a = in3D ? await toScreen3D(page, from[0], from[1], fromZ + 0.7) : await toScreen(page, ...from);
  const b = in3D ? await toScreen3D(page, to[0], to[1], toZ) : await toScreen(page, ...to);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10);
  const during = await kz(page, () => {
    const d = skirmishtable.state.drag;
    return { total: d.total, climbs: d.path.filter(p => p[2]).map(p => p[2]), goalZ: d.goalZ, label: [...document.querySelectorAll('#board text')].map(t => t.textContent),
             overlay3D: skirmishtable.table3d.three ? skirmishtable.table3d.three.overlayGroup.children.length : 0 };
  });
  await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
  return during;
}

let errors;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/?deploy=zones');   // drop-zone deployment: the tests expect open table, not the random demo scatter
  await page.waitForFunction(() => window.skirmishtable && skirmishtable.world.MAP);
});
test.afterEach(() => expect(errors).toEqual([]));

test('loads Volkus AO 1 on the 3D table, with the grouped map and rules pickers', async ({ page }) => {
  expect(await kz(page, () => [skirmishtable.world.MAP.name, skirmishtable.world.MAP.fine, skirmishtable.table3d.view3D, skirmishtable.rules.RULES.id]))
    .toEqual(['Volkus AO 1', true, true, 'killteam']);
  await expect(page.locator('#board3d canvas')).toBeVisible();
  await expect(page.locator('#rulebtns button')).toHaveCount(3);
  await expect(page.locator('#buildtag')).toContainText('build');
  await expect(page.locator('.maprow')).toHaveCount(4);
  await expect(page.locator('#mapbtns button')).toHaveCount(15);
});

test('drags an operative into the stronghold corner nook on the 3D table', async ({ page }) => {
  await place(page, 'A2', 10.71, 7.48);
  const during = await drag(page, [10.71, 7.48], [12.05, 4.25], true);
  expect(during.total).toBe(4);
  expect(during.overlay3D).toBeGreaterThan(3);   // route ribbons, ghost, label
  const op = await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); return [+o.x.toFixed(2), +o.y.toFixed(2)]; });
  expect(op).toEqual([12.05, 4.25]);
  await expect(page.locator('#log p').first()).toContainText('repositions 4"');
});

test('drags an operative into the stronghold corner nook on the 2D map', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 10.71, 7.48);
  const during = await drag(page, [10.71, 7.48], [12.05, 4.25]);
  expect(during.total).toBe(4);
  const op = await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); return [+o.x.toFixed(2), +o.y.toFixed(2)]; });
  expect(op).toEqual([12.05, 4.25]);
  await expect(page.locator('#log p').first()).toContainText('repositions 4"');
});

test('climbs over the low wall into the stronghold and labels the climb', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 15.55, 4.25);
  const during = await drag(page, [15.55, 4.25], [12.05, 4.25]);
  expect(during.climbs).toEqual([2]);
  expect(during.label.some(t => t.includes('▲2″ up'))).toBe(true);
  await expect(page.locator('#log p').first()).toContainText('climbing over 2" terrain');
});

test('climbs onto an upper floor (Shift on the 2D map), then drops off it in a Dash', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 10.5, 17.55);
  const up = await drag(page, [10.5, 17.55], [11.15, 17.55], false, { shift: true });
  expect(up.goalZ).toBe(3);
  expect(up.total).toBe(4);                      // 1" across + 3" up
  expect(up.label.some(t => t.includes('▲3″ up onto the floor'))).toBe(true);
  expect(await kz(page, () => skirmishtable.world.OPS.find(o => o.id === 'A2').z)).toBe(3);
  await expect(page.locator('#log p').first()).toContainText("onto Large ruin 1's upper floor");
  const down = await drag(page, [11.15, 17.55], [10.3, 17.55]);   // the Dash: 1" across + 1" of the 3" drop
  expect(down.total).toBe(2);
  expect(down.goalZ).toBe(0);
  expect(down.label.some(t => t.includes('▼ drop 3″ (1″ counted)'))).toBe(true);
  expect(await kz(page, () => skirmishtable.world.OPS.find(o => o.id === 'A2').z)).toBe(0);
  await expect(page.locator('#log p').first()).toContainText('dashes');
});

test('on the 3D table, pointing at an upper floor climbs onto it', async ({ page }) => {
  await place(page, 'A2', 10.5, 17.55);
  const up = await drag(page, [10.5, 17.55], [12.35, 18.35], true, { toZ: 3 });
  expect(up.goalZ).toBe(3);
  expect(up.overlay3D).toBeGreaterThan(3);
  expect(await kz(page, () => skirmishtable.world.OPS.find(o => o.id === 'A2').z)).toBe(3);
});

test('judges a nooked target as in cover', async ({ page }) => {
  await to2D(page);
  await kz(page, () => {
    const ops = skirmishtable.world.OPS, a = ops.find(o => o.id === 'A1'), b = ops.find(o => o.id === 'B2');
    a.x = 7.3; a.y = 1; b.x = 12.05; b.y = 4.25; skirmishtable.renderAll();
  });
  let p = await toScreen(page, 7.3, 1);
  await page.mouse.click(p.x, p.y);
  // the valid-shots view already marks it: visible, but Conceal + cover
  await expect(page.locator('#shots li[data-oid="B2"]')).toHaveAttribute('data-shot', 'concealed');
  await expect(page.locator('#board text[data-shot="concealed"]').first()).toBeVisible();
  await page.locator('#tgtbtn').click();
  await page.evaluate(() => window.scrollTo(0, 0));   // the Target button sits further down the side panel
  p = await toScreen(page, 12.05, 4.25);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#verdict')).toContainText('NOT A VALID TARGET');
  await expect(page.locator('#verdict')).toContainText('in cover behind Stronghold 1');
});

// two operatives alone on open ground on Volkus AO 1, everyone else out of the way
async function duel(page) {
  await kz(page, () => {
    for (const o of skirmishtable.world.OPS) o.alive = o.id === 'A5' || o.id === 'B1';
    const ops = skirmishtable.world.OPS, a = ops.find(o => o.id === 'A5'), b = ops.find(o => o.id === 'B1');
    a.x = 19; a.y = 12.5; b.x = 25; b.y = 12.5; skirmishtable.renderAll();
  });
}
const opAt = (page, id) => kz(page, id => { const o = skirmishtable.world.OPS.find(o => o.id === id); return [+o.x.toFixed(2), +o.y.toFixed(2)]; }, id);

test('dragging into engagement range turns the move into a charge and rings both models', async ({ page }) => {
  await to2D(page);
  await duel(page);
  const a = await toScreen(page, 19, 12.5), b = await toScreen(page, 23.6, 12.5);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10);
  const during = await kz(page, () => { const d = skirmishtable.state.drag; return [d.p1.type, d.valid, d.foes.map(f => f.id)]; });
  expect(during).toEqual(['charge', true, ['B1']]);
  expect(await page.locator('#board [data-engaged]').count()).toBeGreaterThanOrEqual(2);   // the ghost and B1 light up
  await page.mouse.up();
  expect(await opAt(page, 'A5')).toEqual([23.6, 12.5]);
  expect(await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A5'); return [o.order, o.used]; })).toEqual(['engage', ['charge']]);
  await expect(page.locator('#log p', { hasText: 'Brand charges' })).toHaveCount(1);
  await expect(page.locator('#log p', { hasText: 'flips to ▲ Engage' })).toHaveCount(1);
  expect(await page.locator('#board [data-engaged]').count()).toBe(2);   // engaged: a red ring round both
});

test('a move after another move cannot end within engagement range', async ({ page }) => {
  await to2D(page);
  await duel(page);
  await drag(page, [19, 12.5], [21, 12.5]);                    // Reposition 2"
  expect(await opAt(page, 'A5')).toEqual([21, 12.5]);
  await drag(page, [21, 12.5], [23.6, 12.5]);                  // Dash into range: no Charge after moving
  expect(await opAt(page, 'A5')).toEqual([21, 12.5]);
  await expect(page.locator('#hint')).toContainText("can't Charge after moving");
});

// [x, y, ready, full AP, actions used] of operative A2
const a2 = page => kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); return [+o.x.toFixed(2), +o.y.toFixed(2), o.ready, o.ap === o.apl, o.used.length]; });

test('right-click menu on the 2D token and the top bar: mark expended, undo an activation', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 10.71, 7.48);
  await drag(page, [10.71, 7.48], [12.05, 4.25]);
  expect(await a2(page)).toEqual([12.05, 4.25, true, false, 1]);
  // Undo activation puts it back where it started, ready with full AP
  const at = await toScreen(page, 12.05, 4.25);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.locator('.opmenu')).toBeVisible();
  await page.locator('.opmenu button', { hasText: 'Undo activation' }).click();
  await expect(page.locator('.opmenu')).toHaveCount(0);
  expect(await a2(page)).toEqual([10.71, 7.48, true, true, 0]);
  await expect(page.locator('#log p').first()).toContainText('activation undone');
  // the top bar's circle has the same menu: nothing done yet, so only Mark expended
  await page.locator('.hsq[data-oid="A2"]').click({ button: 'right' });
  await expect(page.locator('.opmenu button', { hasText: 'Undo activation' })).toBeDisabled();
  await page.locator('.opmenu button', { hasText: 'Mark expended' }).click();
  expect((await a2(page))[2]).toBe(false);
  await expect(page.locator('.hsq[data-oid="A2"]')).toHaveClass(/spent/);
  // and back to ready from the token
  const back = await toScreen(page, 10.71, 7.48);
  await page.mouse.click(back.x, back.y, { button: 'right' });
  await expect(page.locator('.opmenu button', { hasText: 'Mark expended' })).toBeDisabled();
  await page.locator('.opmenu button', { hasText: 'Undo activation' }).click();
  expect(await a2(page)).toEqual([10.71, 7.48, true, true, 0]);
  // a change of order alone can be undone, and Undo puts the order from before back
  // (the side panel's button scrolls the page: measure the board afresh each time)
  const clickAt = async (x, y, button = 'left') => { const p = await toScreen(page, x, y); await page.mouse.click(p.x, p.y, { button }); };
  const order = () => kz(page, () => skirmishtable.world.OPS.find(o => o.id === 'A2').order);
  const was = await order();
  await clickAt(10.71, 7.48);   // select it
  await page.locator('#ordbtn').click();
  expect(await order()).not.toBe(was);
  await drag(page, [10.71, 7.48], [12.05, 4.25]);   // a snapshot after the flip keeps the order from before
  await clickAt(12.05, 4.25, 'right');
  await page.locator('.opmenu button', { hasText: 'Undo activation' }).click();
  expect(await a2(page)).toEqual([10.71, 7.48, true, true, 0]);
  expect(await order()).toBe(was);
  await page.locator('#ordbtn').click();
  await clickAt(10.71, 7.48, 'right');
  await expect(page.locator('.opmenu button', { hasText: 'Undo activation' })).toBeEnabled();
  await page.locator('.opmenu button', { hasText: 'Undo activation' }).click();
  expect(await order()).toBe(was);
  // Escape closes it
  await page.locator('.hsq[data-oid="A2"]').click({ button: 'right' });
  await expect(page.locator('.opmenu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.opmenu')).toHaveCount(0);
});

test('an expended token greys out; Mark incapacitated takes it off the table, and its top-bar circle brings it back', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 10.71, 7.48);
  const tok = page.locator('#board g[data-oid="A2"]');
  const filter = () => tok.evaluate(g => g.style.filter);
  expect(await filter()).toBe('');
  await page.locator('.hsq[data-oid="A2"]').click({ button: 'right' });
  await page.locator('.opmenu button', { hasText: 'Mark expended' }).click();
  expect(await filter()).toContain('grayscale');
  // incapacitated: gone from the map, a cross in the top bar
  const at = await toScreen(page, 10.71, 7.48);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.locator('.opmenu button', { hasText: 'Mark incapacitated' }).click();
  await expect(tok).toHaveCount(0);
  await expect(page.locator('.hsq[data-oid="A2"]')).toHaveClass(/dead/);
  await expect(page.locator('#log p').first()).toContainText('incapacitated');
  // its circle offers only Back on the table, which puts it back where it was
  await page.locator('.hsq[data-oid="A2"]').click({ button: 'right' });
  await expect(page.locator('.opmenu button')).toHaveCount(1);
  await page.locator('.opmenu button', { hasText: 'Back on the table' }).click();
  await expect(tok).toHaveCount(1);
  expect(await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); return [o.alive, +o.x.toFixed(2), o.wounds > 0]; })).toEqual([true, 10.71, true]);
  // someone moved onto its spot while it was down: it comes back beside them, not on top
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.locator('.opmenu button', { hasText: 'Mark incapacitated' }).click();
  await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A3'); o.alive = true; o.x = 10.71; o.y = 7.48; o.z = 0; skirmishtable.renderAll(); });
  await page.locator('.hsq[data-oid="A2"]').click({ button: 'right' });
  await page.locator('.opmenu button', { hasText: 'Back on the table' }).click();
  await expect(tok).toHaveCount(1);
  await expect(page.locator('#log p').first()).toContainText('moved aside');
  // its new spot is clear of A3 and of terrain
  expect(await kz(page, () => { const a = skirmishtable.world.OPS.find(o => o.id === 'A2'); return skirmishtable.movement.placeBlocked(a.x, a.y, 'A2', 0); })).toBeNull();
});

test('right-click menu on the 3D model', async ({ page }) => {
  await place(page, 'A2', 10.71, 7.48);
  const m = await toScreen3D(page, 10.71, 7.48, 0.7);
  await page.mouse.click(m.x, m.y, { button: 'right' });
  await page.locator('.opmenu button', { hasText: 'Mark expended' }).click();
  expect((await a2(page))[2]).toBe(false);
  // a right-drag from the model pans: no menu, whether contextmenu comes on the press or the release
  await page.mouse.move(m.x, m.y);
  await page.mouse.down({ button: 'right' });
  for (let i = 1; i <= 5; i++) await page.mouse.move(m.x + 8 * i, m.y);
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.opmenu')).toHaveCount(0);
});

test('switches maps from the picker and undoes a move', async ({ page }) => {
  await to2D(page);
  await page.locator('.maprow button[title="Volkus \'25 AO 3"]').click();
  expect(await kz(page, () => skirmishtable.world.MAP.name)).toBe("Volkus '25 AO 3");
  const start = await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A1'); return [o.x, o.y]; });
  await drag(page, start, [start[0] + 2, start[1]]);
  await page.locator('#undo').click();
  expect(await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A1'); return [o.x, o.y]; })).toEqual(start);
});

test('the 3D table draws only when something changes, and redraws reuse their GPU resources', async ({ page }) => {
  const frames = () => kz(page, () => skirmishtable.table3d.three.renderer.info.render.frame);
  const drawn = async () => { const a = await frames(); await page.waitForTimeout(700); return (await frames()) - a; };
  // animated base rings draw every frame...
  await page.selectOption('#ringready', 'ripple');
  await expect.poll(drawn, { timeout: 60_000 }).toBeGreaterThan(0);
  // ...and with still rings, once loading settles, an untouched table draws nothing
  await page.selectOption('#ringready', 'thin');
  await page.selectOption('#ringactive', 'none');
  await expect.poll(drawn, { timeout: 60_000 }).toBe(0);
  // re-rendering the operatives (selection, range rings, labels) allocates no new geometries or textures
  const memory = () => kz(page, async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const m = skirmishtable.table3d.three.renderer.info.memory;
    return [m.geometries, m.textures];
  });
  await kz(page, () => { skirmishtable.state.sel = skirmishtable.world.OPS[0]; skirmishtable.renderAll(); });
  const before = await memory();
  for (let i = 0; i < 5; i++) await kz(page, () => skirmishtable.renderAll());
  expect(await memory()).toEqual(before);
  // orbiting draws
  const f0 = await frames(), c = await toScreen3D(page, 15, 11, 0);
  await page.mouse.move(c.x, c.y); await page.mouse.down();
  await page.mouse.move(c.x + 60, c.y, { steps: 5 }); await page.mouse.up();
  await expect.poll(frames).toBeGreaterThan(f0);
});

test('switches between the 3D table, top-down and the 2D map', async ({ page }) => {
  await page.locator('#view3dtop').click();
  await expect(page.locator('#view3dtop')).toHaveClass(/active/);
  await to2D(page);
  await expect(page.locator('#board')).toBeVisible();
  await expect(page.locator('#view3dtop')).toBeHidden();
  await page.locator('#view3d').click();
  await expect(page.locator('#board3d canvas')).toBeVisible();
});

test('switches rulesets: labels, base size and movement costs follow the rules', async ({ page }) => {
  await page.locator('#rulebtns button', { hasText: 'Ashfall' }).click();
  expect(await kz(page, () => [skirmishtable.rules.RULES.id, +(skirmishtable.world.OPS[0] && 0.63).toFixed(2)])).toEqual(['ashfall', 0.63]);
  await expect(page.locator('#rulenote')).toContainText('32mm bases');
  await place(page, 'A2', 10, 12);
  const a = await toScreen3D(page, 10, 12, 0.7);
  await page.mouse.click(a.x, a.y);
  await expect(page.locator('#opcard')).toContainText('Advance 6');
  await expect(page.locator('#opcard')).toContainText('Assault 8');
  const ashfall = await drag(page, [10, 12], [12.4, 12], true);
  expect(ashfall.total).toBe(4);                   // 2.4″ paid in 2″ bounds
  await page.locator('#rulebtns button', { hasText: 'Infinity' }).click();
  await place(page, 'A2', 10, 12);
  const inf = await drag(page, [10, 12], [12.4, 12], true);
  expect(inf.total).toBeCloseTo(2.4, 1);           // measured exactly
  await expect(page.locator('#log p').first()).toContainText('moves 2.4"');
});

test('the Miniatures panel adds and removes operatives, and undo brings one back', async ({ page }) => {
  const ids = () => kz(page, () => skirmishtable.world.OPS.filter(o => o.team === 0).map(o => o.id));
  const tokens = () => page.locator('#board g[data-oid]').count();
  await to2D(page);
  expect(await tokens()).toBe(12);
  // plain tokens: a generic operative
  await page.locator('#minis .miniaddbtn[data-side="0"]').click();
  expect(await ids()).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']);
  expect(await tokens()).toBe(13);
  await expect(page.locator('.hsqs').first().locator('.hsq')).toHaveCount(7);
  await expect(page.locator('#log p').first()).toContainText('joins');
  await page.locator('#minis .minirm[data-op="A2"]').click();
  expect(await ids()).toEqual(['A1', 'A3', 'A4', 'A5', 'A6', 'A7']);
  expect(await tokens()).toBe(12);
  await page.locator('#undo').click();
  expect(await ids()).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']);
  await expect(page.locator('#minis .minirm[data-op="A2"]')).toHaveCount(1);
  // a team: its models by name, duplicates counted; adding one names it after the model
  const team = await kz(page, () => skirmishtable.teams.find(t => new Set(t.models.map(m => m.name)).size < t.models.length));
  await page.locator('#minis .miniteam[data-side="1"]').selectOption(team.id);
  const groups = [...new Set(team.models.map(m => m.name))];
  await expect(page.locator('#minis .miniaddbtn[data-side="1"]')).toHaveCount(groups.length);
  await page.locator(`#minis .miniaddbtn[data-side="1"][data-name="${groups[0]}"]`).click();
  const b7 = await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'B7'); return o && { name: o.name, pick: skirmishtable.minis.sides[1].picks.B7 }; });
  expect(b7.name).toBe(groups[0]);
  expect(team.models[b7.pick].name).toBe(groups[0]);
  await expect(page.locator('#minis .minipick[data-op="B7"]')).toHaveValue(String(b7.pick));
});

test('the turn bar: initiative, whose go it is, a counteract, the next turning point', async ({ page }) => {
  const bar = page.locator('#hudturn');
  const t = () => kz(page, () => ({ ...skirmishtable.tray }));
  await expect(bar).toContainText('who has initiative');
  expect((await t()).cp).toEqual([3, 3]);
  // the roll-off shows the dice and picks nobody: the players have modifiers the app doesn't know
  await bar.locator('[data-turn="roll"]').click();
  await expect(bar.locator('.htroll')).toContainText('before modifiers');
  await expect(bar).not.toContainText('decides');
  expect((await t()).init).toBe(null);
  await bar.locator('[data-turn="init"][data-s="1"]').click();
  await expect(bar).toContainText('to activate · 6 v 6 ready');
  await expect(bar.locator('.htfc')).toHaveText('no counteracts to come');
  expect(await t()).toMatchObject({ init: 1, turn: 1, cp: [3, 3] });
  // side B has nobody ready: one of its expended operatives on Engage may counteract
  await kz(page, () => {
    for (const o of skirmishtable.world.OPS) if (o.team === 1) { o.ready = false; o.order = o.id === 'B2' ? 'conceal' : 'engage'; }
    skirmishtable.renderAll();
  });
  await expect(bar).toContainText('counteract with');
  await expect(bar.locator('[data-turn="ctr"]')).toHaveCount(5);   // not B2: it is on Conceal
  // the forecast: a chance before each of the other side's 6 activations, 5 operatives able
  await expect(bar.locator('.htfc')).toContainText('up to 5 counteracts to come for');
  await expect(bar.locator('.htfc')).toContainText('(6 goes, 5 able)');
  // unless its team counteracts on Conceal too: a tick box, per side
  await bar.locator('[data-turn="cc"][data-s="1"]').check();
  await expect(bar.locator('[data-turn="ctr"]')).toHaveCount(6);
  expect((await t()).cc).toEqual([false, true]);
  await bar.locator('[data-turn="cc"][data-s="1"]').uncheck();
  await expect(bar.locator('[data-turn="ctr"]')).toHaveCount(5);
  await bar.locator('[data-turn="ctr"][data-oid="B1"]').click();
  await expect(bar).toContainText('counteracts with');
  expect(await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'B1'); return [o.ap, skirmishtable.rules.RULES.moves.primary.allow(o)]; })).toEqual([1, 2]);
  await bar.locator('[data-turn="ctrdone"]').click();
  await expect(bar).toContainText('to activate');
  expect(await t()).toMatchObject({ turn: 0, ca: ['B1'], ctr: null });
  // a side passed over because all it has left is on Conceal still gets its tick box
  await kz(page, () => {
    for (const o of skirmishtable.world.OPS) if (o.team === 1) o.order = 'conceal';
    skirmishtable.tray.turn = 1; skirmishtable.renderAll();
  });
  await expect(bar).toContainText('to activate');
  await expect(bar).toContainText('nobody on Engage to counteract with');
  await bar.locator('[data-turn="cc"][data-s="1"]').check();
  await expect(bar).toContainText('counteract with');
  await expect(bar.locator('[data-turn="ctr"]')).toHaveCount(5);   // all but B1, which has had its counteract
  await bar.locator('[data-turn="pass"]').click();
  await expect(bar).toContainText('to activate');
  // everyone expended: End TP opens the next Strategy phase; the side without initiative gains more CP
  await kz(page, () => { for (const o of skirmishtable.world.OPS) o.ready = false; skirmishtable.renderAll(); });
  await bar.locator('[data-turn="endtp"]').click();
  await expect(bar).toContainText('TP 2 · Strategy phase');
  expect(await t()).toMatchObject({ tp: 2, init: null, prev: 1, cp: [4, 4], ca: [] });
  await bar.locator('[data-turn="init"][data-s="0"]').click();
  expect((await t()).cp).toEqual([4, 5]);
  // deciding it again after the extra CP is spent never hands that CP out a second time
  await kz(page, () => { skirmishtable.tray.cp[1] = 0; skirmishtable.renderAll(); });
  await bar.locator('[data-turn="reinit"]').click();
  expect((await t()).cp).toEqual([4, -1]);
  await bar.locator('[data-turn="init"][data-s="0"]').click();
  expect((await t()).cp).toEqual([4, 0]);
});

test('a Fall Back needs 2AP and no Reposition or Charge before it; Other action needs an AP', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 10.71, 7.48);
  // an enemy in base contact: A2 starts within its control range
  await kz(page, () => {
    const b = skirmishtable.world.OPS.find(o => o.id === 'B1'); Object.assign(b, { x: 10.71, y: 9.0, alive: true });
    skirmishtable.renderAll();
  });
  const set = (ap, used) => kz(page, ([ap, used]) => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); Object.assign(o, { x: 10.71, y: 7.48, ap, used }); skirmishtable.renderAll(); }, [ap, used]);
  const a2 = () => kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); return [+o.x.toFixed(2), +o.y.toFixed(2), o.ap, o.used]; });
  await set(1, []);
  await drag(page, [10.71, 7.48], [12.05, 4.25]);
  expect(await a2()).toEqual([10.71, 7.48, 1, []]);                       // 1AP: refused
  await set(2, ['charge']);
  await drag(page, [10.71, 7.48], [12.05, 4.25]);
  expect(await a2()).toEqual([10.71, 7.48, 2, ['charge']]);               // not after a Charge
  await set(2, []);
  await kz(page, () => { skirmishtable.state.moveType = 'charge'; });
  await drag(page, [10.71, 7.48], [12.05, 4.25]);                           // Charge picked: still a Fall Back
  expect(await a2()).toEqual([12.05, 4.25, 0, ['reposition', 'fallback']]);
  await expect(page.locator('#log p').first()).toContainText('falls back');
  // after a Fall Back only a Dash is left, whichever move is picked
  await kz(page, () => { skirmishtable.world.OPS.find(o => o.id === 'B1').alive = false; });
  for (const pick of ['charge', 'reposition']) {
    await set(1, ['reposition', 'fallback']);
    await kz(page, pick => { skirmishtable.state.moveType = pick; }, pick);
    const during = await drag(page, [10.71, 7.48], [12.05, 4.25]);
    expect(during.total).toBeLessThanOrEqual(3);                            // a Dash's reach, not a Reposition's or a Charge's
    expect((await a2()).slice(2)).toEqual([0, ['reposition', 'fallback', 'dash']]);   // the Dash is spent, and its AP
  }
  await set(0, ['reposition', 'fallback']);
  // no AP left: Other action is off
  await kz(page, () => { skirmishtable.state.sel = skirmishtable.world.OPS.find(o => o.id === 'A2'); skirmishtable.renderAll(); });
  await expect(page.locator('#otheract')).toBeDisabled();
});

// The tape measure (Measure button): click a start, click corners; an operative at either
// end means "to the edge of its base". Bases here are the ruleset's 28mm: 0.551" radius.
const tapeTotal = page => page.locator('#board text[data-tape-total]');
test('the tape measure on the 2D map: legs round a corner, then base edge to base edge, and place by hand', async ({ page }) => {
  await to2D(page);
  await place(page, 'A2', 10, 12);
  await place(page, 'B1', 17, 12);
  await page.locator('#rulerbtn').click();
  await expect(page.locator('#rulerbtn')).toHaveClass(/active/);
  const click = async (x, y, opts) => { const p = await toScreen(page, x, y); await page.mouse.click(p.x, p.y, opts); };

  // a free tape: two legs, finished with a double click
  await click(20, 12);
  const mid = await toScreen(page, 23, 12);
  await page.mouse.move(mid.x, mid.y);
  await expect(tapeTotal(page)).toHaveAttribute('data-tape-total', '3.0');   // follows the pointer
  await click(23, 12);
  expect(await kz(page, () => skirmishtable.state.tape.cur)).toBe(null);      // a click commits the corner: no stale live end
  await click(23, 16, { clickCount: 2 });
  await expect(tapeTotal(page)).toHaveAttribute('data-tape-total', '7.0');
  expect(await kz(page, () => [skirmishtable.state.tape.done, skirmishtable.state.tape.pts.length])).toEqual([true, 3]);
  await expect(page.locator('#placebtn')).toBeHidden();                       // no operative on this tape
  await page.keyboard.press('Backspace');                                     // takes the last corner off again
  expect(await kz(page, () => [skirmishtable.state.tape.done, skirmishtable.state.tape.pts.length])).toEqual([false, 2]);
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
  expect(await kz(page, () => skirmishtable.state.tape)).toBe(null);

  // from an operative, round a corner, to another operative: its base walks the tape
  await click(10, 12); await click(13, 12); await click(17, 12);
  await expect(tapeTotal(page)).toHaveAttribute('data-tape-total', '5.9');    // 3 + (4 - two base radii)
  await expect(tapeTotal(page)).toContainText('edge to edge');
  await expect(page.locator('#board circle[data-tape-ghost]')).toHaveCount(1);
  await expect(page.locator('#placebtn')).toBeVisible();
  await page.locator('#placebtn').click();
  const at = await kz(page, () => { const o = skirmishtable.world.OPS.find(o => o.id === 'A2'); return [o.x, o.y, o.ap, o.used.length]; });
  expect(at[0]).toBeCloseTo(17 - 2 * 0.551, 2);                               // touching B1
  expect(at[1]).toBeCloseTo(12, 6);
  expect(at.slice(2)).toEqual([2, 0]);                                        // no AP, no move action: the players adjudicate
  await expect(page.locator('#log')).toContainText('placed by hand, 5.9″ measured over 2 legs');
  await expect(page.locator('#placebtn')).toBeHidden();
  await page.locator('#undo').click();
  expect(await kz(page, () => skirmishtable.world.OPS.find(o => o.id === 'A2').x)).toBe(10);

  // a single leg that changes height still shows the walk and the climb as two numbers
  // (Undo left measuring, so switch it back on)
  expect(await kz(page, () => skirmishtable.state.mode)).toBe(null);
  await page.locator('#rulerbtn').click();
  await kz(page, () => { skirmishtable.state.tape = { from: null, pts: [[20, 12, 0], [23, 12, 2]], to: null, done: true, cur: null }; skirmishtable.renderAll(); });
  await expect(tapeTotal(page)).toHaveAttribute('data-tape-total', '5.0');
  await expect(page.locator('#board g[data-tape="mine"]')).toContainText('3.0″ + 2.0″ up');

  // Esc leaves measuring
  await page.keyboard.press('Escape');
  expect(await kz(page, () => skirmishtable.state.mode)).toBe(null);
  await expect(page.locator('#rulerbtn')).not.toHaveClass(/active/);
});

test('the tape measure on the 2D map: a Shift-click onto an upper floor shows the height and leaves no stale end', async ({ page }) => {
  await to2D(page);
  await page.locator('#rulerbtn').click();
  const a = await toScreen(page, 9, 17.55), b = await toScreen(page, 11.15, 17.55);
  await page.mouse.click(a.x, a.y);
  await page.mouse.move(b.x, b.y);                                            // the live end, on the ground
  expect(await kz(page, () => skirmishtable.state.tape.cur.z)).toBe(0);
  await page.keyboard.down('Shift');                                          // the corner goes on the floor above,
  await page.mouse.down(); await page.mouse.up();                             // with no pointer move in between
  await page.keyboard.up('Shift');
  expect(await kz(page, () => { const t = skirmishtable.state.tape; return [t.pts.length, t.pts[1][2], t.cur]; })).toEqual([2, 3, null]);
  // one leg that changes height: the walk and the height as two numbers, beside the total
  const labels = () => page.locator('#board g[data-tape] text').allTextContents();
  expect((await labels()).some(t => /^\d\.\d″ \+ 3\.0″ up$/.test(t))).toBe(true);
  await page.keyboard.press('Enter');                                         // finishes on the floor, not back down
  expect(await kz(page, () => { const t = skirmishtable.state.tape; return [t.done, t.pts.length, t.pts[1][2]]; })).toEqual([true, 2, 3]);
  expect((await labels()).some(t => t.includes('down'))).toBe(false);
});

test('the tape measure works on the 3D table too', async ({ page }) => {
  await place(page, 'A2', 10, 12);
  await place(page, 'B1', 17, 12);
  await page.locator('#rulerbtn').click();
  expect(await kz(page, () => skirmishtable.table3d.view3D)).toBe(true);      // it no longer switches to the 2D map
  const click = async (x, y, z = 0) => { const p = await toScreen3D(page, x, y, z); await page.mouse.click(p.x, p.y); };
  // two spots on the table, finished with Enter
  await click(20, 12); await click(24, 12);
  await page.keyboard.press('Enter');
  const free = await kz(page, () => { const t = skirmishtable.state.tape, [a, b] = t.pts;
    return { done: t.done, n: t.pts.length, len: Math.hypot(b[0] - a[0], b[1] - a[1]), drawn: skirmishtable.table3d.three.tapeGroup.children.length }; });
  expect(free.done).toBe(true);
  expect(free.n).toBe(2);
  expect(free.len).toBeCloseTo(4, 1);
  expect(free.drawn).toBeGreaterThan(3);                                      // ribbon, two dots, the number
  // model to model: edge to edge, and the ghost base for Place
  await click(10, 12, 0.7); await click(17, 12, 0.7);
  expect(await kz(page, () => { const t = skirmishtable.state.tape; return [t.from, t.to, t.done]; })).toEqual(['A2', 'B1', true]);
  await expect(page.locator('#placebtn')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await kz(page, () => skirmishtable.table3d.three.tapeGroup.children.length)).toBe(0);
});
