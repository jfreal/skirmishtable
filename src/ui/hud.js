/**
 * The board overlay (HUD): a thin ribbon across the top of the table with one square per
 * operative for each side (ready, activating, expended, injured, incapacitated), and a small
 * score bug at the bottom (VP, CP, turning point) that opens the score sheet.
 *
 *   - hover a square: the operative's name, profile and weapons
 *   - click a square: select that operative and flash a pillar of light on it
 *   - click the score bug: Crit / Tac / Kill VP per turning point, CP, and kills so far
 * It reads and writes the same state as the Battle tray and the Ops & score panel.
 */
import { state } from '../state.js';
import { TEAMCOL, TEAMCOL_LT, TEAMNAME, WPN } from '../config.js';
import { effHit, effMove, isInjured } from '../engine/dice.js';
import { counterForecast, killGrade, killThresholds, tieGoesTo } from '../engine/turn.js';
import { OPS } from '../engine/world.js';
import { mayControl, mayPlay, online } from '../net/sync.js';
import { RULES, fmtIn } from '../rules/index.js';
import { flashOp3D } from '../view3d/table3d.js';
import { modelIndex, teamOf } from '../view3d/units.js';
import { flashOp2D, renderAll } from './board.js';
import { capName, logLine } from './dom.js';
import { cancelMode, clearInitiative, defaultMoveType, endActivation, endCounteract, passCounteract, setCounterConceal, setInitiative, snapshot,
         startCounteract, tray, turnNow } from './panels.js';
import { diceTrays, onDiceRender, setRoll } from './dicetray.js';
import { mayScore, opsState, scoreTotal, setScore } from './ops.js';
import { renderStatusCards } from './statuscards.js';
import { openOpMenu } from './opmenu.js';

const COLS = ["Crit", "Tac", "Kill"];
let sheetOpen = false;

const teamName = s => (teamOf(s) && teamOf(s).name) || TEAMNAME[s];
const modelName = op => {
  const t = teamOf(op.team);
  return t && t.models.length ? t.models[modelIndex(op, t.models.length)].name : null;
};
// activating: selected and still ready, or part-way through its actions
const activating = op => op.alive && (tray.ctr === op.id || op.ready && ((state.sel && state.sel.id === op.id) || op.used.length > 0));
const status = op => !op.alive ? "dead" : activating(op) ? "active" : op.ready ? "ready" : "spent";
const STATUS_LABEL = { ready: "Ready", active: "Activating", spent: "Expended", dead: "Incapacitated" };
const kills = s => OPS.filter(o => o.team !== s && !o.alive).length;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/* ---------- top ribbon ---------- */
// a circle per operative: a pie of its wounds left (a sliver at the least while it stands),
// in the team colour while ready, grey once expended; a soft cross once it's down
const SOFT_X = '<svg class="hx" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 3l4 4M7 3l-4 4"/></svg>';
function square(op) {
  const st = status(op), hp = op.alive ? Math.max(0.08, op.wounds / op.maxW) : 0;
  return `<button class="hsq ${st}${state.sel && state.sel.id === op.id ? " sel" : ""}" data-oid="${op.id}" ` +
    `style="--tc:${TEAMCOL[op.team]};--hp:${hp.toFixed(3)}" ` +
    `aria-label="${esc(`${op.id} ${op.name}, ${STATUS_LABEL[st]}${op.alive ? `, ${op.wounds}/${op.maxW} wounds` : ""}`)}">` +
    (st === "dead" ? SOFT_X : "") + `</button>`;
}
function side(s) {
  const ops = OPS.filter(o => o.team === s), left = ops.filter(o => o.alive && o.ready).length;
  return `<div class="hside s${s}"><span class="hname" style="color:${TEAMCOL_LT[s]}">${esc(teamName(s))}</span>` +
    `<span class="hsqs">${ops.map(square).join("")}</span><span class="hleft">${left} left</span></div>`;
}

/* ---------- the turn bar: the Strategy phase's question, then whose go it is ---------- */
// the Kill Op: enemy operatives down, of how many the enemy started with
const enemyStart = s => OPS.filter(o => o.team !== s).length;
const grade = s => killGrade(kills(s), enemyStart(s), RULES.killOp);
const killScored = s => opsState.score[s].reduce((a, r) => a + r[2], 0);
let oldRoll = { tp: 0, n: [0, 0] };
// a new game: the dice lying in the boxes are from the last one, even in the same turning point
export function forgetRollOff() { oldRoll = { tp: 0, n: [0, 0] }; }
function turnBar() {
  const st = turnNow();
  if (!st) return "";
  const nm = s => `<b style="color:${TEAMCOL_LT[s]}">${esc(teamName(s))}</b>`, dis = ok => ok ? "" : " disabled";
  const wrap = (go, html) => `<div class="hturn${go === 0 || go === 1 ? " go" + go : ""}">${html}</div>`;
  // counteracts still to come this turning point, so nobody has to count them aloud
  const fcText = (fc, name) => !fc ? "no counteracts to come"
    : fc.can ? `up to ${fc.can} counteract${fc.can > 1 ? "s" : ""} to come for ${name(fc.side)}` + (fc.can < fc.goes ? ` (${fc.goes} goes, ${fc.can} able)` : "")
    : `no counteracts to come for ${name(fc.side)} (${fc.goes} go${fc.goes > 1 ? "es" : ""}, nobody able)`;
  const fcTip = "If the sides keep taking turns from here: each go that comes to a side with nobody ready is a chance to counteract. An operative counteracts once.";
  const fc = () => `<span class="htfc" title="${fcTip}">${fcText(counterForecast(OPS, tray, !!RULES.orders), nm)}</span>`;
  if (st.phase === "strategy") {
    // a die in each dice box is the roll-off: show it, and leave the winner to the players
    // (cards and abilities the app doesn't know can change the roll). The one thing it
    // does say is who a tie goes to.
    // (dice already lying there when this turning point began are an old roll: each tray
    // counts its rolls, so the same faces rolled again are still a new roll)
    const a = diceTrays[0].dice, b = diceTrays[1].dice, n = diceTrays.map(t => t.n | 0);
    if (oldRoll.tp !== tray.tp) oldRoll = { tp: tray.tp, n };
    let roll = "";
    const tie = tieGoesTo(tray.prev);
    if (a.length === 1 && b.length === 1 && n[0] !== oldRoll.n[0] && n[1] !== oldRoll.n[1])
      roll = `<span class="htroll" title="The dice as rolled. Add your own modifiers and re-rolls, then pick who has initiative.">rolled ${nm(0)} ${a[0]} v ${b[0]} ${nm(1)}, before modifiers</span>`;
    if (tie !== null) roll += `<span class="httie">a tie goes to ${nm(tie)}</span>`;
    return wrap(null, `<span>TP ${tray.tp} · Strategy phase · who has initiative?</span>${roll}` +
      (online() ? "" : `<button class="mini" data-turn="roll" title="Roll one die a side"${dis(mayPlay())}>Roll off</button>`) +
      [0, 1].map(s => `<button class="mini" data-turn="init" data-s="${s}" title="${esc(teamName(s))} has initiative and activates first` +
        `${tray.tp > 1 ? `; the other side gains ${RULES.turn.cp.other}CP this turning point, not ${RULES.turn.cp.init}` : ""}` +
        `; then ${esc(fcText(counterForecast(OPS, tray, !!RULES.orders, s), teamName))}"${dis(mayPlay())}>${esc(teamName(s))}</button>`).join(""));
  }
  // a team rule the players tick: this side counteracts on Conceal too
  const cc = s => !RULES.orders ? "" : `<label class="htcc" title="By default only an operative on Engage is offered a counteract. Tick this if ${esc(teamName(s))}'s team may counteract on Conceal too.">` +
    `<input type="checkbox" data-turn="cc" data-s="${s}"${tray.cc && tray.cc[s] ? " checked" : ""}${dis(mayControl({ team: s }))}> ${esc(teamName(s))} counteracts on Conceal too</label>`;
  const init = `<button class="htinit" data-turn="reinit" title="${esc(teamName(tray.init))} has initiative this turning point. Click to decide it again."${dis(mayPlay())}>★ ${esc(teamName(tray.init))}</button>`;
  if (st.phase === "end") {
    const more = tray.tp < RULES.turn.points;
    return wrap(null, `<span>TP ${tray.tp} · everyone is expended · score it${more ? ", then" : ": the battle is over"}</span>` +
      `<button class="mini" data-turn="endtp"${dis(mayPlay())}>${more ? "End TP" : "Final score"}</button>`);
  }
  if (st.kind === "counteracting")
    return wrap(st.side, `${init}<span>${nm(st.side)} counteracts with <b>${esc(st.op.name)}</b>: one action, moving ${fmtIn(RULES.turn.counteract.move)}″ at most</span>` +
      `<button class="mini" data-turn="ctrdone" data-oid="${st.op.id}"${dis(mayControl(st.op))}>Done</button>` + fc());
  if (st.kind === "counteract")
    return wrap(st.side, `${init}<span>${nm(st.side)} has nobody ready (${st.left[1 - st.side]} to come) · counteract with</span>` +
      st.can.slice(0, 8).map(o => `<button class="mini" data-turn="ctr" data-oid="${o.id}" title="${esc(o.name)}: one 1AP action for free, once this turning point"${dis(mayControl(o))}>${esc(o.id)} ${esc(o.name)}</button>`).join("") +
      `<button class="mini" data-turn="pass" data-s="${st.side}"${dis(mayControl({ team: st.side }))}>Pass</button>` + fc() + cc(st.side));
  const act = OPS.find(o => o.alive && o.ready && o.used.length > 0);
  return wrap(st.side, `${init}<span>▶ ${nm(st.side)} to activate · ${st.left[0]} v ${st.left[1]} ready</span>` +
    (act ? `<button class="mini" data-turn="end" data-oid="${act.id}"${dis(mayControl(act))}>End ${esc(act.name)}'s activation</button>` : "") + fc() +
    (st.held === 0 || st.held === 1 ? `<span class="httie">${nm(st.held)} has nobody on Engage to counteract with</span>` + cc(st.held) : ""));
}
function turnClick(b) {
  const k = b.dataset.turn, op = b.dataset.oid ? OPS.find(o => o.id === b.dataset.oid) : null;
  if (k === "init") setInitiative(+b.dataset.s);
  else if (k === "reinit") clearInitiative();
  else if (k === "roll" && !online() && mayPlay()) { for (const s of [0, 1]) setRoll([1 + Math.floor(Math.random() * 6)], s, "initiative"); renderAll(); }
  else if (k === "end" && op) endActivation(op);
  else if (k === "ctr" && op) startCounteract(op);
  else if (k === "ctrdone" && op) endCounteract(op);
  else if (k === "pass") passCounteract(+b.dataset.s);
  else if (k === "cc") setCounterConceal(+b.dataset.s, b.checked);
  else if (k === "endtp") document.getElementById("endtp").click();
}

/* ---------- hover card: who it is and its rules ---------- */
function tipHTML(op) {
  const st = status(op), model = modelName(op), inj = op.alive && isInjured(op);
  const stats = [["APL", op.apl], ["Move", fmtIn(RULES.moves.primary.allow(op)) + "″"], ["Save", op.save + "+"], ["Wounds", `${op.wounds}/${op.maxW}`]];
  const weapons = op.weapons.map(k => {
    const w = WPN[k];
    return `<div class="tw"><span>${w.type === "R" ? "⌖" : "⚔"} ${esc(w.name)}</span>` +
      `<span>${w.atk}A ${effHit(op, w)}+ ${w.dmgN}/${w.dmgC}${w.rules.length ? " · " + esc(w.rules.join(", ")) : ""}</span></div>`;
  }).join("");
  const notes = [];
  if (RULES.orders && op.alive) notes.push(op.order === "conceal" ? "◖ Conceal: can't Shoot or Charge; safe in cover" : "▲ Engage: can Shoot and Charge");
  if (inj) notes.push(`Injured (under half wounds): move ${fmtIn(effMove(op))}″, worse hit rolls`);
  if (op.alive && op.used.length) notes.push("Used: " + op.used.map(capName).join(", "));
  return `<div class="tn" style="color:${TEAMCOL_LT[op.team]}">${esc(op.id)} · ${esc(op.name)}</div>` +
    `<div class="tk">${esc(model || capName(op.kind))}${model ? " · " + esc(op.kind) : ""} · <b class="${st}">${STATUS_LABEL[st]}</b></div>` +
    `<div class="ts">${stats.map(([k, v]) => `<span><b>${v}</b> ${k}</span>`).join("")}</div>${weapons}` +
    (notes.length ? `<div class="tnote">${notes.map(esc).join("<br>")}</div>` : "");
}
function showTip(btn) {
  const op = OPS.find(o => o.id === btn.dataset.oid), tip = document.getElementById("hudtip");
  if (!op || !tip) return;
  tip.innerHTML = tipHTML(op);
  tip.hidden = false;
  const stage = tip.parentElement.getBoundingClientRect(), b = btn.getBoundingClientRect();
  const x = Math.max(4, Math.min(stage.width - tip.offsetWidth - 4, b.left - stage.left + b.width / 2 - tip.offsetWidth / 2));
  tip.style.left = x + "px";
  tip.style.top = (b.bottom - stage.top + 6) + "px";
}
const hideTip = () => { const t = document.getElementById("hudtip"); if (t) t.hidden = true; };

/* ---------- bottom score bug and sheet ---------- */
function bug() {
  return `<button class="hbug" id="hudbug" aria-expanded="${sheetOpen}" title="Score sheet: Crit, Tac and Kill VP per turning point, and CP">` +
    `<span class="hcp">${tray.cp[0]} CP</span>` +
    `<span class="hvp"><b style="color:${TEAMCOL_LT[0]}">${tray.vp[0]}</b><i>–</i><b style="color:${TEAMCOL_LT[1]}">${tray.vp[1]}</b></span>` +
    `<span class="hcp">${tray.cp[1]} CP</span><span class="htp">TP ${tray.tp}</span></button>`;
}
function sheet() {
  const dis = ok => ok ? "" : " disabled";
  const head = s => COLS.map(c => `<th>${c}</th>`).join("");
  const rows = [0, 1, 2, 3].map(tp => `<tr class="${tp + 1 === tray.tp ? "now" : ""}"><th>TP${tp + 1}</th>${[0, 1].map(s => COLS.map((_, c) =>
    `<td><input type="number" min="0" max="9" class="hudvp" data-s="${s}" data-tp="${tp}" data-c="${c}" value="${opsState.score[s][tp][c] || ""}"${dis(mayScore(s))}></td>`).join("")).join("")}</tr>`).join("");
  const cp = s => `<div class="hcpctl"><span style="color:${TEAMCOL_LT[s]}">${esc(teamName(s))}</span>` +
    `<button class="mini" data-cp="${s}" data-d="-1" aria-label="Spend 1 CP"${dis(mayPlay())}>−</button><b>${tray.cp[s]} CP</b>` +
    `<button class="mini" data-cp="${s}" data-d="1" aria-label="Gain 1 CP"${dis(mayPlay())}>+</button>` +
    `<span class="hkills" title="Enemy operatives incapacitated (the Kill Op counts these)">✕ ${kills(s)} kill${kills(s) === 1 ? "" : "s"}</span>${kg(s)}</div>`;
  // the Kill Op's grade for those kills, and a button for VP the sheet doesn't have yet
  const kg = s => {
    if (!RULES.killOp) return "";
    const g = grade(s), th = killThresholds(enemyStart(s), RULES.killOp), owed = g - killScored(s);
    return `<span class="hkills" title="Kill grade: 1VP each. Grades at ${th.join(", ")} of the enemy's ${enemyStart(s)} operatives down.">grade ${g}` +
      `${g < th.length ? ` · next at ${th[g]}` : ""}</span>` +
      (owed > 0 ? `<button class="mini" data-kg="${s}" title="Put the Kill Op VP for grade ${g} on the score sheet, in this turning point's row"${dis(mayScore(s))}>+${owed} VP</button>` : "");
  };
  return `<div class="hsheethead"><b>Score sheet</b><button class="mini" id="hudclose" aria-label="Close">×</button></div>
    <div class="hcprow">${cp(0)}${cp(1)}</div>
    <table class="hscore"><thead>
      <tr><th></th><th colspan="3" style="color:${TEAMCOL_LT[0]}">${esc(teamName(0))}</th><th colspan="3" style="color:${TEAMCOL_LT[1]}">${esc(teamName(1))}</th></tr>
      <tr><th></th>${head(0)}${head(1)}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th>VP</th><td colspan="3"><b>${scoreTotal(0)}</b></td><td colspan="3"><b>${scoreTotal(1)}</b></td></tr></tfoot></table>
    <div class="hint">${RULES.killOp ? `Kill Op: 1 VP per kill grade, and ${RULES.killOp.bonus} more at the end for the higher grade. Check the numbers against your Kill Op card.`
      : "Kill VP from the Kill Op card; the ✕ count above is enemy operatives down so far."}</div>`;
}

/* ---------- render and wiring ---------- */
function renderTurnBar() {
  const turn = document.getElementById("hudturn");
  if (!turn || !OPS.length) return;
  const tb = turnBar();
  if (turn._html !== tb) { turn.innerHTML = tb; turn._html = tb; }
}
export function renderHud() {
  const top = document.getElementById("hudtop"), bot = document.getElementById("hudbot"), sh = document.getElementById("hudsheet");
  if (!top) return;
  // only rewrite what changed, so a hover or a focused score box isn't lost on every render
  const t = `${side(0)}<span class="hmid">TP ${tray.tp}</span>${side(1)}`;
  if (top._html !== t) { top.innerHTML = t; top._html = t; }
  const b = bug();
  if (bot._html !== b) { bot.innerHTML = b; bot._html = b; }
  renderTurnBar();
  sh.hidden = !sheetOpen;
  if (sheetOpen && !sh.contains(document.activeElement)) sh.innerHTML = sheet();
  renderStatusCards();
}
// pick an operative from the ribbon, as clicking it on the table does, and show where it is
function pick(oid) {
  const op = OPS.find(o => o.id === oid);
  if (!op) return;
  if (op.alive) {
    state.sel = op; state.target = null; state.lastShot = null; state.moveType = defaultMoveType(op); cancelMode();
    renderAll();
  }
  flashOp(op);
}
export function flashOp(op) { flashOp2D(op); flashOp3D(op); }

export function wireHud() {
  const top = document.getElementById("hudtop"), bot = document.getElementById("hudbot"), sh = document.getElementById("hudsheet");
  top.addEventListener("click", ev => { const b = ev.target.closest(".hsq"); if (b) pick(b.dataset.oid); });
  top.addEventListener("contextmenu", ev => {
    const b = ev.target.closest(".hsq");
    if (!b) return;
    ev.preventDefault(); hideTip();
    openOpMenu(OPS.find(o => o.id === b.dataset.oid), ev.clientX, ev.clientY);
  });
  top.addEventListener("pointerover", ev => { const b = ev.target.closest(".hsq"); if (b) showTip(b); });
  top.addEventListener("pointerout", ev => { if (ev.target.closest(".hsq")) hideTip(); });
  top.addEventListener("focusin", ev => { const b = ev.target.closest(".hsq"); if (b) showTip(b); });
  top.addEventListener("focusout", hideTip);
  bot.addEventListener("click", ev => { if (ev.target.closest("#hudbug")) { sheetOpen = !sheetOpen; renderHud(); } });
  onDiceRender(renderTurnBar);   // a die in each dice box is the initiative roll-off
  document.getElementById("hudturn").addEventListener("click", ev => { const b = ev.target.closest("[data-turn]"); if (b && !b.disabled) turnClick(b); });
  sh.addEventListener("click", ev => {
    if (ev.target.closest("#hudclose")) { sheetOpen = false; renderHud(); return; }
    const k = ev.target.closest("[data-kg]");
    if (k && !k.disabled && RULES.killOp) {   // score the kill grade: what the sheet lacks goes in this turning point's row
      const s = +k.dataset.kg, owed = grade(s) - killScored(s), row = Math.min(4, tray.tp) - 1;
      if (owed > 0) { setScore(s, row, 2, opsState.score[s][row][2] + owed); sh.innerHTML = sheet(); }
      return;
    }
    const b = ev.target.closest("[data-cp]");
    if (!b || !mayPlay()) return;
    const s = +b.dataset.cp, d = +b.dataset.d;
    if (tray.cp[s] + d < 0) return;
    snapshot(); tray.cp[s] += d;
    logLine(`<b>${esc(teamName(s))}</b> ${d > 0 ? "gains" : "spends"} 1CP (${tray.cp[s]} left).`);
    sh.innerHTML = sheet(); renderAll();
  });
  sh.addEventListener("change", ev => {
    const e = ev.target.closest(".hudvp");
    if (!e) return;
    setScore(+e.dataset.s, +e.dataset.tp, +e.dataset.c, e.value);
    sh.innerHTML = sheet();
  });
  document.addEventListener("keydown", ev => { if (ev.key === "Escape" && sheetOpen) { sheetOpen = false; renderHud(); } });
}
