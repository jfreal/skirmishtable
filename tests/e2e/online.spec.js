// Online play: a host and a guest in two tabs of one browser. `?net=local` swaps the
// WebRTC transport for a BroadcastChannel, so the test needs no public relays; everything
// above the transport (hosting, joining, seats, the host's check, applying state) is real.
import { test, expect } from '@playwright/test';

const opX = (page, id) => page.evaluate(id => skirmishtable.world.OPS.find(o => o.id === id).x, id);
// what landDrag does at the end of a move: change the operative, then render
const nudge = (page, id, dx) => page.evaluate(([id, dx]) => {
  const op = skirmishtable.world.OPS.find(o => o.id === id); op.x += dx; op.used.push("reposition");
  skirmishtable.renderAll();
}, [id, dx]);

test('host and guest share one table', async ({ context }) => {
  const errors = [];
  const host = await context.newPage(), guest = await context.newPage();
  for (const p of [host, guest]) p.on('pageerror', e => errors.push(e.message));

  await host.goto('/?net=local');
  await host.getByRole('button', { name: 'Host a game' }).click();
  const link = await host.locator('#netlink').inputValue();
  expect(link).toMatch(/\?net=local#room=[A-Z0-9]{10}$/);
  await host.locator('#mapbtns button[title="Gallowdark AO1"]').click();

  await guest.goto(link);
  await expect(guest.locator('#netbox')).toContainText('you: Slate');
  await expect(host.locator('#netbox')).toContainText('Slate: ✓');
  // the guest follows the host's map
  await expect.poll(() => guest.evaluate(() => skirmishtable.world.MAP.name)).toBe('Gallowdark AO1');

  // a move on either side shows on the other
  const a1 = await opX(host, 'A1');
  await nudge(host, 'A1', 1);
  await expect.poll(() => opX(guest, 'A1')).toBeCloseTo(a1 + 1, 6);
  const b1 = await opX(guest, 'B1');
  await nudge(guest, 'B1', -1);
  await expect.poll(() => opX(host, 'B1')).toBeCloseTo(b1 - 1, 6);
  await expect(host.locator('#log p').first()).toBeVisible();

  // the guest can't move the host's operatives: the host refuses and the guest snaps back
  await nudge(guest, 'A2', 1);
  await expect(guest.locator('#log p').first()).toContainText("didn't take your last action");
  expect(await opX(guest, 'A2')).toBe(await opX(host, 'A2'));

  // End TP from the guest, then Undo from the guest (the host keeps the one undo stack)
  await guest.locator('#endtp').click();
  await expect(host.locator('#tpv')).toHaveText('2');
  await guest.locator('#undo').click();
  await expect(host.locator('#tpv')).toHaveText('1');
  await expect(guest.locator('#tpv')).toHaveText('1');

  // only the host changes the map
  await guest.locator('#mapbtns button[title="Gallowdark AO2"]').click();
  await expect(guest.locator('#hint')).toContainText('only the host');
  expect(await guest.evaluate(() => skirmishtable.world.MAP.name)).toBe('Gallowdark AO1');

  expect(errors).toEqual([]);
});

test('dice, mission cards, score and markers are shared', async ({ context }) => {
  const errors = [];
  const host = await context.newPage(), guest = await context.newPage();
  for (const p of [host, guest]) p.on('pageerror', e => errors.push(e.message));
  await host.goto('/?net=local');
  await host.getByRole('button', { name: 'Host a game' }).click();
  await guest.goto(await host.locator('#netlink').inputValue());
  await expect(guest.locator('#netbox')).toContainText('you: Slate');

  // the guest plays Slate: its dice box is bottom-right, and Ash's is look-only for it.
  // Its throw lands in the host's Slate box, which opens to show it.
  const tray = (p, s) => p.evaluate(s => skirmishtable.diceTrays[s].dice.join(''), s);
  await guest.locator('#dicedock1 .diceicon').click();
  await guest.locator('#dicemat1 [data-n="4"]').click();
  await guest.locator('#dicemat1 .dmthrow').click();
  await expect.poll(() => tray(guest, 1), { timeout: 10000 }).toHaveLength(4);
  const dice = await tray(guest, 1);
  await expect.poll(() => tray(host, 1)).toBe(dice);
  await expect(host.locator('#dicemat1')).toBeVisible();
  await expect(host.locator('#dicemat1 .dmsum')).toContainText('crit');
  await expect(host.locator('#dicemat1 [data-n="2"]')).toBeDisabled();
  await guest.locator('#dicedock0 .diceicon').click();
  await expect(guest.locator('#dicemat0 [data-n="2"]')).toBeDisabled();

  // the host sets the Crit Op; the guest can't, but picks and scores its own Tac Op
  await host.locator('#opcrit').selectOption({ index: 3 });
  await expect(guest.locator('#opcrit')).toHaveValue('2');
  await expect(guest.locator('#opcrit')).toBeDisabled();
  await expect(guest.locator('.optac[data-s="0"]')).toBeDisabled();
  await guest.locator('.optac[data-s="1"]').selectOption({ index: 2 });
  await expect(host.locator('.optac[data-s="1"]')).toHaveValue('1');
  await guest.locator('.opvp[data-s="1"][data-tp="0"][data-c="1"]').fill('2');
  await guest.locator('.opvp[data-s="1"][data-tp="0"][data-c="1"]').dispatchEvent('change');
  await expect(host.locator('#vpb')).toHaveText('2');

  // a marker placed by the guest shows on the host's table
  await guest.evaluate(() => {
    document.querySelector('#opsbox .tok').click();
    document.getElementById('view2d').click();
  });
  const box = await guest.locator('#board').boundingBox();
  await guest.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(host.locator('#opsbox summary').last()).toContainText('Markers (1)');

  expect(errors).toEqual([]);
});

test("a guest's Undo can't take back the host's roster change", async ({ context }) => {
  const errors = [];
  const host = await context.newPage(), guest = await context.newPage();
  for (const p of [host, guest]) p.on('pageerror', e => errors.push(e.message));
  await host.goto('/?net=local&deploy=zones');
  await host.getByRole('button', { name: 'Host a game' }).click();
  await guest.goto(await host.locator('#netlink').inputValue());
  await expect(guest.locator('#netbox')).toContainText('you: Slate');

  const ids = p => p.evaluate(() => skirmishtable.world.OPS.map(o => o.id).join(','));
  await host.locator('#minis .miniaddbtn[data-side="0"]').click();
  await expect.poll(() => ids(guest)).toContain('A7');
  await guest.locator('#undo').click();
  await expect(guest.locator('#hint')).toContainText("Can't undo");
  expect(await ids(host)).toContain('A7');
  expect(errors).toEqual([]);
});

test("a guest's Undo can't take back the host's Crit Op", async ({ context }) => {
  const errors = [];
  const host = await context.newPage(), guest = await context.newPage();
  for (const p of [host, guest]) p.on('pageerror', e => errors.push(e.message));
  await host.goto('/?net=local&deploy=zones');
  await host.getByRole('button', { name: 'Host a game' }).click();
  await guest.goto(await host.locator('#netlink').inputValue());
  await expect(guest.locator('#netbox')).toContainText('you: Slate');

  await host.locator('#opcrit').selectOption({ index: 3 });
  await expect(guest.locator('#opcrit')).toHaveValue('2');
  await guest.locator('#undo').click();
  await expect(guest.locator('#hint')).toContainText("Can't undo");
  await expect(host.locator('#opcrit')).toHaveValue('2');
  expect(errors).toEqual([]);
});

test('a tape measure shows on the other table, and place by hand moves the model for both', async ({ context }) => {
  const errors = [];
  const host = await context.newPage(), guest = await context.newPage();
  for (const p of [host, guest]) p.on('pageerror', e => errors.push(e.message));
  const click = async (page, x, y) => {
    const p = await page.evaluate(([x, y]) => { const q = new DOMPoint(x * 32, y * 32).matrixTransform(document.getElementById('board').getScreenCTM()); return { x: q.x, y: q.y }; }, [x, y]);
    await page.mouse.click(p.x, p.y);
  };

  await host.goto('/?net=local&deploy=zones');   // drop zones: open table where the test clicks
  await host.getByRole('button', { name: 'Host a game' }).click();
  await guest.goto(await host.locator('#netlink').inputValue());
  await expect(guest.locator('#netbox')).toContainText('you: Slate');
  for (const p of [host, guest]) await p.locator('#view2d').click();

  // the host measures: the guest sees the tape in the host's colour, live
  await host.bringToFront();
  await host.locator('#rulerbtn').click();
  await click(host, 10, 12); await click(host, 14, 12);
  await expect(guest.locator('#board g[data-tape="peer"] text[data-tape-total]')).toHaveAttribute('data-tape-total', '4.0');
  await expect(guest.locator('#board g[data-tape="mine"]')).toHaveCount(0);
  // it is not part of the game: nothing to undo, and it goes when the host stops measuring
  expect(await host.evaluate(() => 'tape' in skirmishtable.state && !JSON.stringify(skirmishtable.world.OPS).includes('pts'))).toBe(true);
  await host.keyboard.press('Escape');
  await expect(guest.locator('#board g[data-tape="peer"]')).toHaveCount(0);

  // the guest places its own operative by hand: the host's table follows, and the log says how
  await guest.bringToFront();
  await guest.locator('#rulerbtn').click();
  await click(guest, 24.8, 1.2);                 // B1, in its drop zone
  await click(guest, 27.5, 1.5);
  await guest.keyboard.press('Enter');
  await expect(host.locator('#board g[data-tape="peer"] circle[data-tape-ghost]')).toHaveCount(1);
  await guest.locator('#placebtn').click();
  await expect.poll(() => opX(host, 'B1')).toBeCloseTo(27.5, 1);
  await expect(host.locator('#log')).toContainText('placed by hand');
  await expect(host.locator('#board g[data-tape="peer"]')).toHaveCount(0);
  // the host can't place the guest's operative
  await host.bringToFront();
  await host.locator('#rulerbtn').click();
  await click(host, 27.5, 1.5); await click(host, 27.5, 4);
  await host.keyboard.press('Enter');
  await expect(host.locator('#board text[data-tape-total]')).toHaveAttribute('data-tape-total', '2.5');
  await expect(host.locator('#placebtn')).toBeHidden();

  expect(errors).toEqual([]);
});
