// Spatial — main entry point. Wires hand tracking, gesture detection, the
// hybrid stage, drawing, object spawning/manipulation, physics, undo/redo,
// persistence, and the HUD into a single render loop.
//
// Keys:
//   H toggle HUD                 D debug landmarks
//   Space pause                  M mirror
//   Ctrl+Z undo / Ctrl+Y redo
//   1-8 pick from the row        S save slot "default"   L load slot "default"
//   ,   settings panel           P or B next one to draw with
//   C   clear the drawing        T change mode (drawing, shapes, both)
//   [   previous shape           ]   next shape
import * as THREE from 'three';
import { AppState } from './AppState.js';
import { CONFIG } from './config.js';
import { SceneManager } from './spatial/SceneManager.js';
import { HandTracker } from './HandTracker.js';
import { DebugOverlay } from './DebugOverlay.js';
import { GestureDetector } from './gestures/GestureDetector.js';
import { GestureBus } from './gestures/GestureBus.js';
import { StrokeStore } from './drawing/StrokeStore.js';
import { StrokeEngine } from './drawing/StrokeEngine.js';
import { ObjectSpawner } from './objects/ObjectSpawner.js';
import { ObjectManipulator } from './objects/ObjectManipulator.js';
import { PhysicsWorld } from './objects/Physics.js';
import { UndoStack } from './io/UndoRedo.js';
import { SceneIO } from './io/SceneIO.js';
import { HUD } from './ui/HUD.js';
import { ColorWheel } from './ui/ColorWheel.js';
import { ModeToggle } from './ui/ModeToggle.js';
import { SettingsPanel, loadPersistedSettings } from './ui/SettingsPanel.js';
import { BRUSH_LIST, BRUSH_LABELS, buildBrushMaterial, castsShadow } from './drawing/BrushPresets.js';
import { LIBRARY } from './objects/ObjectLibrary.js';

window.AppState = AppState;   // debugging

function bindDom() {
  AppState.dom.threeCanvas = document.getElementById('three-canvas');
  AppState.dom.debugCanvas = document.getElementById('debug-canvas');
  AppState.dom.video = document.getElementById('video');
}

function showPermPrompt(onRetry, msg) {
  const el = document.getElementById('perm');
  const m = document.getElementById('perm-msg');
  const btn = document.getElementById('perm-retry');
  el.style.display = 'flex';
  if (msg) m.textContent = msg;
  btn.onclick = () => { el.style.display = 'none'; onRetry(); };
}

async function main() {
  bindDom();

  // Restore persisted settings BEFORE constructing anything that reads CONFIG.
  const saved = loadPersistedSettings();
  for (const [k, v] of Object.entries(saved)) {
    if (k in CONFIG) CONFIG[k] = v;
    else if (k.endsWith('_OVERRIDE') || k === 'GESTURE_ENABLED') CONFIG[k] = v;
  }

  const sceneMgr = new SceneManager();
  sceneMgr.init();

  const bus = new GestureBus();
  const detector = new GestureDetector(bus);
  const debugOverlay = new DebugOverlay();

  const strokeStore = new StrokeStore(sceneMgr.scene, sceneMgr);
  const physics = new PhysicsWorld();
  const undo = new UndoStack({ strokeStore, spawner: null, sceneMgr });
  const spawner = new ObjectSpawner({ sceneMgr, bus, physics, undoStack: undo });
  undo.spawner = spawner;
  const manipulator = new ObjectManipulator({ spawner, physics, bus, strokeStore });

  const strokeEngine = new StrokeEngine({ sceneMgr, strokeStore, undoStack: undo, bus });

  const sceneIO = new SceneIO({ strokeStore, spawner, sceneMgr });
  const hud = new HUD();

  // --- what you draw with, and which shape you place ---
  const pickStyle = (i) => {
    const n = BRUSH_LIST.length;
    CONFIG.BRUSH_PRESET = BRUSH_LIST[((i % n) + n) % n];
    hud.flashSave('drawing with ' + (BRUSH_LABELS[CONFIG.BRUSH_PRESET] || CONFIG.BRUSH_PRESET).toLowerCase());
  };
  const pickShape = (i) => {
    spawner.setLibraryIndex(i);
    hud.flashSave('shape: ' + LIBRARY[CONFIG.OBJECT_LIBRARY_INDEX].name.toLowerCase());
  };
  // The row at the bottom is shapes only while the mode is set to shapes.
  const pick = (i) => (CONFIG.FOCUS_MODE === 'object' ? pickShape(i) : pickStyle(i));
  const pickNext = () => (CONFIG.FOCUS_MODE === 'object'
    ? pickShape(CONFIG.OBJECT_LIBRARY_INDEX + 1)
    : pickStyle(BRUSH_LIST.indexOf(CONFIG.BRUSH_PRESET) + 1));
  hud.onPick = pick;

  // A peace sign moves to the next one in the row: once each time the sign is
  // made, and only after it has been held for a moment, so a stray finger
  // while drawing does not change it.
  const peace = { since: 0, last: 0, fired: false };
  bus.on('PEACE', () => {
    const now = performance.now();
    if (now - peace.last > 300) { peace.since = now; peace.fired = false; }
    peace.last = now;
    if (!peace.fired && now - peace.since > 250) { peace.fired = true; pickNext(); }
  });
  const colorWheel = new ColorWheel({ bus });
  const modeToggle = new ModeToggle({ spawner });
  const settings = new SettingsPanel({ sceneIO, handTracker: null });

  // An open hand swiped across the picture clears it. Holding an open hand
  // still does nothing, so it is a safe way to rest. Ctrl+Z brings it back.
  const SWIPE_TRAVEL = 0.28;      // share of the picture's width the hand must cross
  const SWIPE_WINDOW_MS = 450;    // and how quickly
  const swipes = {};
  let lastClearAt = 0;
  const clearEverything = () => {
    strokeEngine.cancel();
    if (undo.clearAll()) hud.flashSave('cleared');
  };
  bus.on('OPEN_PALM_ERASE', (e) => {
    const p = e.extra?.palm2D;
    if (!p) return;
    const now = performance.now();
    const s = swipes[e.hand] || (swipes[e.hand] = []);
    if (s.length && now - s[s.length - 1].t > 300) s.length = 0;
    s.push({ t: now, x: p.x, y: p.y });
    while (s.length && now - s[0].t > SWIPE_WINDOW_MS) s.shift();
    if (s.length < 4 || now - lastClearAt < 1200) return;
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const q of s) {
      if (q.x < minX) minX = q.x;
      if (q.x > maxX) maxX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.y > maxY) maxY = q.y;
    }
    const dx = maxX - minX, dy = maxY - minY;
    if (dx > SWIPE_TRAVEL && dx > dy * 1.4) {
      lastClearAt = now;
      s.length = 0;
      clearEverything();
    }
  });

  // TWO_HAND_FRAME: save screenshot
  bus.on('TWO_HAND_FRAME', () => {
    sceneMgr.render();        // ensure latest frame is drawn
    const data = sceneMgr.renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = data;
    a.download = `spatial-${Date.now()}.png`;
    a.click();
    hud.flashSave('screenshot');
  });

  // CLAP -> undo, SPREAD -> redo
  bus.on('CLAP', () => undo.do());
  bus.on('SPREAD', () => undo.redoCmd());

  // Physics attachment on spawn
  spawner.onSpawned = (mesh) => {
    if (CONFIG.PHYSICS_ENABLED) physics.attach(mesh);
  };

  // --- camera / tracking ---
  const handTracker = new HandTracker({
    onReady: () => console.info('[hands] ready'),
    onError: (err) => {
      console.error('[hands] error', err);
      showPermPrompt(() => handTracker.start(), `Camera unavailable: ${err?.message || err}`);
    },
  });
  settings.handTracker = handTracker;
  handTracker.setSmoothingParams({
    minCutoff: CONFIG.ONE_EURO_MIN_CUTOFF,
    beta: CONFIG.ONE_EURO_BETA,
  });

  // Camera access requires user gesture in some browsers. Auto-try; fall back
  // to the perm prompt if it fails.
  handTracker.start().catch((err) => {
    showPermPrompt(() => handTracker.start(), err?.message);
  });

  // --- keyboard ---
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

    // Settings panel intercepts its own keys
    if (e.key === ',') { e.preventDefault(); settings.toggle(); return; }

    if (settings.isOpen() && e.key === 'Escape') { settings.hide(); return; }

    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo.do(); return; }
    if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault(); undo.redoCmd(); return;
    }

    switch (e.key.toLowerCase()) {
      case 'h': hud.toggle(); break;
      case 'd': AppState.debugOverlay = !AppState.debugOverlay; break;
      case 'm': {
        AppState.mirror = !AppState.mirror;
        sceneMgr.setMirror(AppState.mirror);
        break;
      }
      case ' ': AppState.paused = !AppState.paused; break;
      case 't': modeToggle.cycle(); break;
      case 'p':
      case 'b': pickStyle(BRUSH_LIST.indexOf(CONFIG.BRUSH_PRESET) + 1); break;
      case 'c': clearEverything(); break;
      case 's': {
        sceneIO.saveSlot('default').then(() => hud.flashSave());
        break;
      }
      case 'l': {
        sceneIO.loadSlot('default').then(() => hud.flashSave('loaded')).catch(() => {});
        break;
      }
      case '[': spawner._cycleLibrary(-1); break;
      case ']': spawner._cycleLibrary(+1); break;
    }
    // 1..8 pick from the row at the bottom
    const n = parseInt(e.key, 10);
    const slots = CONFIG.FOCUS_MODE === 'object' ? LIBRARY.length : BRUSH_LIST.length;
    if (Number.isInteger(n) && n >= 1 && n <= slots) pick(n - 1);
  });

  // --- no-camera preview: add ?demo to the address to see a sample scene,
  // or ?demo=flowers (any name from the row) to see that one ---
  const demoStyle = new URLSearchParams(location.search).get('demo');
  if (demoStyle !== null) {
    const pts = [[-0.5, -0.1, -1.3], [-0.2, 0.25, -1.0], [0.15, 0.0, -1.5], [0.4, 0.2, -1.1], [0.1, -0.15, -0.9]];
    const lines = BRUSH_LIST.includes(demoStyle)
      ? [[demoStyle, 0xff7a3d, 0], [demoStyle, 0x9d7bff, 0.25]]
      : [['neon', 0xff7a3d, 0], ['metallic', 0x9d7bff, 0.25]];
    for (const [brush, color, dx] of lines) {
      const moved = pts.map(([x, y, z]) => new THREE.Vector3(x + dx, y, z - dx));
      const curve = new THREE.CatmullRomCurve3(moved, false, 'catmullrom', 0.35);
      const { material, bloom, decorate } = buildBrushMaterial(brush, color);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.022, 10, false), material);
      tube.castShadow = castsShadow(material);
      if (bloom) sceneMgr.markBloom(tube);
      AppState.stageGroup.add(tube);
      const along = curve.getSpacedPoints(40);
      decorate?.(tube, { points: along, radius: 0.022 }, sceneMgr);
      const entry = strokeStore.add({
        id: null, points: along.map(p => p.toArray()), thicknesses: [], brush, colorHex: color, radius: 0.022, mesh: tube,
      });
      undo.push({ type: 'addStroke', id: entry.id });
    }
    [[0, -0.55, -1.4], [2, 0.6, -1.9], [3, -0.1, -2.4]].forEach(([i, x, z]) => {
      const o = LIBRARY[i].build();
      const lift = -new THREE.Box3().setFromObject(o).min.y;
      o.position.set(x, CONFIG.FLOOR_Y + lift, z);
      o.traverse(n => { if (n.isMesh) n.castShadow = true; });
      AppState.stageGroup.add(o);
    });
    window.__spatial = { bus, undo, strokeStore, hud, manipulator };
  }

  // --- render loop ---
  let lastT = performance.now();
  let fpsAccum = 0, fpsCount = 0, fpsLastT = lastT;
  function frame() {
    const t = performance.now();
    const dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;

    if (!AppState.paused) {
      detector.detect(sceneMgr.camera);
      strokeEngine.tick();
      physics.update(dt);
      // sync dynamic body positions back to their meshes
      for (const obj of spawner.getObjects()) physics.syncToMesh(obj);
      sceneMgr.update(dt);
    }

    sceneMgr.render();
    debugOverlay.render();
    hud.update();

    fpsAccum += 1; fpsCount += 1;
    if (t - fpsLastT >= 500) {
      AppState.fps = (fpsAccum / ((t - fpsLastT) / 1000));
      fpsAccum = 0; fpsLastT = t;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(err => {
  console.error(err);
  showPermPrompt(() => location.reload(), `Fatal: ${err?.message}`);
});
