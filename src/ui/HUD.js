// HUD: the small panels around the screen, refreshed every frame.
// Top left: the hand pose being read. Top right: what the hand is doing, what
// you are drawing with and the colour. Bottom middle: the row you pick from,
// which is what you draw with (sparkles, flowers and so on), or the shapes
// when the mode is set to shapes. Bottom right: counts.
import { CONFIG } from '../config.js';
import { AppState } from '../AppState.js';
import { LIBRARY } from '../objects/ObjectLibrary.js';
import { BRUSH_LIST, BRUSH_LABELS } from '../drawing/BrushPresets.js';

export class HUD {
  constructor() {
    this.gestureEl = document.getElementById('gesture-name');
    this.confEl = document.getElementById('conf-fill');
    this.fpsEl = document.getElementById('fps');
    this.handsEl = document.getElementById('hands-n');
    this.toolEl = document.getElementById('tool-label');
    this.brushEl = document.getElementById('brush-label');
    this.swatchEl = document.getElementById('color-swatch');
    this.strokeEl = document.getElementById('stroke-count');
    this.objectEl = document.getElementById('object-count');
    this.undoEl = document.getElementById('undo-count');
    this.redoEl = document.getElementById('redo-count');
    this.libEl = document.getElementById('hud-library');

    this.saveToast = document.getElementById('save-toast');

    this.visible = true;
    this.onPick = null;      // set by main: called with the number of the slot picked
    this._barKey = null;
    this._buildBar();
  }

  _showsShapes() { return CONFIG.FOCUS_MODE === 'object'; }

  _buildBar() {
    const shapes = this._showsShapes();
    this._barKey = shapes ? 'shapes' : 'styles';
    const names = shapes ? LIBRARY.map(t => t.name) : BRUSH_LIST.map(b => BRUSH_LABELS[b] || b);
    this.libEl.innerHTML = '';
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = shapes ? 'place a' : 'draw with';
    this.libEl.appendChild(cap);
    names.forEach((name, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'slot';
      el.dataset.index = i;
      el.innerHTML = `<span class="num">${i + 1}</span><span>${name}</span>`;
      el.addEventListener('click', () => { el.blur(); this.onPick?.(i); });
      this.libEl.appendChild(el);
    });
  }

  toggle() {
    this.visible = !this.visible;
    document.querySelectorAll('#hud-top-left, #hud-top-right, #hud-bottom-right, #hud-library, #mode-badge')
      .forEach(el => el.style.display = this.visible ? '' : 'none');
  }

  flashSave(label = 'saved') {
    this.saveToast.textContent = label;
    this.saveToast.style.display = 'block';
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => this.saveToast.style.display = 'none', 1400);
  }

  // Per-frame refresh.
  update() {
    const events = AppState.gestureEvents;
    let primary = null;
    for (const e of events) {
      if (!primary || (e.confidence > primary.confidence)) primary = e;
    }
    if (primary) {
      this.gestureEl.textContent = `${primary.name} · ${primary.hand}`;
      this.confEl.style.width = `${Math.round(primary.confidence * 100)}%`;
    } else {
      this.gestureEl.textContent = '';
      this.confEl.style.width = '0%';
    }

    this.fpsEl.textContent = AppState.fps.toFixed(0);
    this.handsEl.textContent = String(AppState.handsDetected.length);

    this.toolEl.textContent = this._toolFromGesture(primary);
    this.brushEl.textContent = this._styleName();
    this.swatchEl.style.background = '#' + CONFIG.BRUSH_COLOR.toString(16).padStart(6, '0');

    this.strokeEl.textContent = String(AppState.strokeCount);
    this.objectEl.textContent = String(AppState.objectCount);
    this.undoEl.textContent = String(AppState.undoDepth);
    this.redoEl.textContent = String(AppState.redoDepth);

    // The row follows the mode, and lights up the one in use.
    if ((this._showsShapes() ? 'shapes' : 'styles') !== this._barKey) this._buildBar();
    const active = this._showsShapes()
      ? CONFIG.OBJECT_LIBRARY_INDEX
      : BRUSH_LIST.indexOf(CONFIG.BRUSH_PRESET);
    this.libEl.querySelectorAll('.slot').forEach((el, i) => {
      el.classList.toggle('active', i === active);
    });
  }

  _styleName() {
    return (BRUSH_LABELS[CONFIG.BRUSH_PRESET] || CONFIG.BRUSH_PRESET).toLowerCase();
  }

  _toolFromGesture(evt) {
    if (!evt) return 'Idle';
    switch (evt.name) {
      case 'POINT_DRAW':
      case 'PINCH_DRAW':
        return `Drawing with ${this._styleName()}`;
      case 'GUN_SHAPE':
        return `Aiming a ${LIBRARY[CONFIG.OBJECT_LIBRARY_INDEX].name.toLowerCase()}`;
      case 'OPEN_PALM_ERASE':
        return 'Swipe to clear';
      case 'FIST':
        return 'Paused';
      case 'THUMBS_UP':
        return 'Confirm';
      case 'L_SHAPE':
        return 'Colour wheel';
      case 'PEACE':
        return 'Next one in the row';
      case 'TWO_HAND_PINCH_GRAB':
        return 'Move, turn, resize';
      case 'TWO_HAND_FRAME':
        return 'Screenshot';
      default:
        return evt.name;
    }
  }
}
