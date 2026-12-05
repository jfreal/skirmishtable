/**
 * Map loading (UI side), the map picker, tray buttons and the TTS import button.
 */
import { state } from '../state.js';
import { TEAMNAME } from '../config.js';
import { px } from '../engine/geometry.js';
import { FEATS } from '../engine/grid.js';
import { freshTray, killGrade, startCP } from '../engine/turn.js';
import { BH, BW, MAP, MAPS, OPS, TERRAIN, buildWorld, rosterDefs, scatterRoster } from '../engine/world.js';
import { convertGallowdark, convertVolkusBag, findVolkusBags, parseBSON } from '../import/tts.js';
import { buildStatic, renderAll, renderTray } from './board.js';
import { HINT0, hint, logEl, logLine, svg } from './dom.js';
import { cancelMode, doUndo, snapshot, tray, undoStack } from './panels.js';
import { forgetRollOff } from './hud.js';
import { build3DScene, three } from '../view3d/table3d.js';
import { syncBases } from '../view3d/units.js';
import { RULES, RULESETS, fmtIn, setRuleset } from '../rules/index.js';
import { mayPlay, maySetUp, pump, requestUndo } from '../net/sync.js';
import { TAPE_HINT, placeByHand } from './tape.js';
import { restartRecording } from '../net/replayer.js';

// online, only the host sets up the table and only the two players act
const REPLAYING = "You're watching a replay — press Play on from here, or Leave replay.";
const setupOnly = () => { if (maySetUp()) return false; hint(state.replay ? REPLAYING : "Online, only the host changes the map, rules or resets."); return true; };
const playOnly = () => { if (mayPlay()) return false; hint(state.replay ? REPLAYING : "You're watching — only the two players can do that."); return true; };

// Demo set-up (for now): most operatives start scattered over the board, mostly near
// cover, instead of in their drop zones. ?deploy=zones in the address turns it off.
const demoScatter = typeof location === "undefined" || !/[?&]deploy=zones\b/.test(location.search);

export function loadMap(keyOrMap) {
  buildWorld(typeof keyOrMap === "string" ? MAPS[keyOrMap] : keyOrMap, rosterDefs());   // the same operatives, fresh
  syncBases();                    // the new roster stands on its miniatures' bases
  if (demoScatter) scatterRoster();
  svg.setAttribute("viewBox", `0 0 ${px(BW)} ${px(BH)}`);
  state.sel = null; state.target = null; state.lastShot = null; state.drag = null;
  undoStack.length = 0;
  restartRecording();             // a new table is a new game to record
  Object.assign(tray, freshTray(startCP(RULES.turn)));
  forgetRollOff();                // dice left in the boxes are not this game's roll-off
  cancelMode();
  buildStatic();
  renderAll();
  renderMapButtons();
  if (three) build3DScene();
  const walls = TERRAIN.filter(t => t.kind === "wall").length;
  const hatches = Math.round(TERRAIN.filter(t => t.hatch).length / 2);
  const deploy = MAP.dropEdge === "long" ? 'long-edge deployment, 3" zones' : 'short-edge deployment, ' + (MAP.dropDepth || 6) + '" zones';
  document.getElementById("mapnote").textContent = MAP.fine
    ? `${MAP.name} · ${BW}"×${BH}" · ${deploy} · ${FEATS.length - 1} terrain pieces, footprints traced from the TTS scans at 0.1" — ` +
      `bases fit any doorway, alcove or nook they really fit; blue hatch = upper floor you can stand under or climb onto (Shift-drag)` +
      (MAP.source ? ` · ${MAP.source}` : "")
    : `${MAP.name} · ${BW}"×${BH}" · ${deploy} · ${walls} wall pieces` +
      (hatches ? ` · ${hatches} hatchways (lighter stubs = open access points)` : "") +
      (MAP.source ? ` · ${MAP.source}` : "");
  logLine(`<b>Killzone loaded:</b> ${MAP.name}${MAP.source ? ` <span class="dice">(${MAP.source})</span>` : ""}.`);
}
// Rules picker: switching rules restarts the current map (base size, climbing costs and
// movement change the routing data).
export function useRuleset(id, announce = true) {
  setRuleset(id);
  renderRuleButtons();
  if (announce) logLine(`<b>Rules:</b> ${RULES.name} — ${RULES.blurb}`);
  if (MAP) loadMap(MAP);
}
export function renderRuleButtons() {
  const box = document.getElementById("rulebtns");
  box.innerHTML = "";
  for (const r of Object.values(RULESETS)) {
    const b = document.createElement("button");
    b.className = "mini" + (RULES === r ? " active" : "");
    b.textContent = r.short;
    b.title = r.name;
    b.onclick = () => { if (RULES !== r && !setupOnly()) useRuleset(r.id); };
    box.appendChild(b);
  }
  document.getElementById("rulenote").textContent =
    `${RULES.name} · ${RULES.baseMm}mm bases · control range ${fmtIn(RULES.controlRange)}″ · ${RULES.blurb}`;
}
// Map picker: one compact row per family (Volkus 2024, Volkus 2025, Gallowdark, …)
function renderMapButtons() {
  const box = document.getElementById("mapbtns");
  box.innerHTML = "";
  const rows = new Map();
  for (const [key, m] of Object.entries(MAPS)) {
    if (!m) continue;
    const group = m.group || "Imported";
    if (!rows.has(group)) {
      const row = document.createElement("div"); row.className = "maprow";
      const lab = document.createElement("span"); lab.className = "mapgroup"; lab.textContent = group;
      row.appendChild(lab); box.appendChild(row); rows.set(group, row);
    }
    const b = document.createElement("button");
    b.className = "mini" + (MAP === m ? " active" : "");
    b.textContent = m.short || m.name;
    b.title = m.name;
    b.onclick = () => { if (!setupOnly()) loadMap(key); };
    rows.get(group).appendChild(b);
  }
}
async function importTTSFile(file) {
  const buf = await file.arrayBuffer();
  let saveDoc;
  const dv = new DataView(buf);
  if (buf.byteLength > 5 && dv.getInt32(0, true) === buf.byteLength) saveDoc = parseBSON(buf);
  else saveDoc = JSON.parse(new TextDecoder().decode(buf));
  // Volkus first: a save can hold several Approved Ops layout bags — import them all
  const vbags = findVolkusBags(saveDoc);
  if (vbags.length) {
    let first = null, n = 0;
    for (const b of vbags.slice(0, 12)) {
      try {
        const key = "imp" + (n + 1);
        MAPS[key] = convertVolkusBag(b, b.Nickname || "Imported " + (n + 1));
        n++; if (!first) first = key;
      } catch (e) {}
    }
    if (first) {
      loadMap(first);
      if (n > 1) logLine(`Imported <b>${n}</b> Volkus layouts from this save — they're all in the killzone list.`);
      return;
    }
  }
  const label = ((saveDoc && saveDoc.SaveName) || file.name || "TTS import").replace(/\.[^.]+$/, "");
  MAPS.import = convertGallowdark(saveDoc, label);
  loadMap("import");
}

// Wiring: event listeners and button handlers (called once from main.js).
export function wireControls() {

  /* ---------- tray buttons ---------- */
  document.getElementById("endtp").onclick = () => {
    if (playOnly()) return;
    const T = RULES.turn, last = T ? T.points : 4;
    if (tray.tp >= last) {
      let line = `<b>Battle ends after turning point ${last}.</b> Count your VP!`;
      if (RULES.killOp) {   // the Kill Op's last VP goes to the higher kill grade
        const g = [0, 1].map(s => killGrade(OPS.filter(o => o.team !== s && !o.alive).length, OPS.filter(o => o.team !== s).length, RULES.killOp));
        line += ` Kill grades: ${TEAMNAME[0]} ${g[0]}, ${TEAMNAME[1]} ${g[1]}` +
          (g[0] !== g[1] ? ` — ${TEAMNAME[g[0] > g[1] ? 0 : 1]} scores ${RULES.killOp.bonus} more Kill VP for the higher grade.` : " — level, no bonus.");
      }
      logLine(line); return;
    }
    snapshot();
    const gain = T ? T.cp.init : 1;
    tray.tp += 1; tray.cp[0] += gain; tray.cp[1] += gain;
    Object.assign(tray, { prev: tray.init, init: null, turn: null, ca: [], ctr: null });   // a new Strategy phase
    OPS.forEach(o => { o.ready = true; o.ap = o.apl; o.used = []; });
    logLine(T
      ? `<b>Turning point ${tray.tp}.</b> All operatives readied, +${gain}CP each. Roll off for initiative: the side without it gains ${T.cp.other - T.cp.init}CP more.`
      : `<b>Turning point ${tray.tp}.</b> All operatives readied, +1CP each.`);
    renderAll();
  };
  document.getElementById("undo").onclick = () => { if (!playOnly() && !requestUndo()) doUndo(); };
  document.getElementById("reset").onclick = () => { if (setupOnly()) return; logEl.innerHTML = ""; loadMap(MAP); };
  // the tape measure (ui/tape.js): works on the 2D map and the 3D table
  document.getElementById("rulerbtn").onclick = () => {
    state.mode = state.mode === "ruler" ? null : "ruler"; state.tape = null; state.drag = null;
    hint(state.mode === "ruler" ? TAPE_HINT : HINT0);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // so Enter finishes the tape, not this button
    renderAll();
  };
  document.getElementById("placebtn").onclick = placeByHand;
  for (const [id, team, key] of [["cpa",0,"cp"],["cpb",1,"cp"],["vpa",0,"vp"],["vpb",1,"vp"]]) {
    document.getElementById(id).style.cursor = "pointer";
    document.getElementById(id).title = "click +1 · shift-click −1";
    document.getElementById(id).onclick = ev => {
      if (playOnly()) return;
      tray[key][team] = Math.max(0, tray[key][team] + (ev.shiftKey ? -1 : 1)); renderTray(); pump();
    };
  }
  document.getElementById("importbtn").onclick = () => { if (!setupOnly()) document.getElementById("importfile").click(); };
  document.getElementById("importfile").addEventListener("change", async ev => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    try { await importTTSFile(f); }
    catch (e) {
      logLine(`<span class="crit">Import failed:</span> ${String(e && e.message || e)}`);
      hint("Couldn't read that file as a Tabletop Simulator save.");
    }
    ev.target.value = "";
  });
}
