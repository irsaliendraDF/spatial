// HandTracker — MediaPipe wrapper + camera acquisition + One-Euro smoothing.
// Emits AppState.handsDetected every frame with smoothed landmarks in [0,1]
// video-space. DepthMapper turns those into world coords.
//
// MediaPipe is loaded via classic <script> tags in index.html, setting
// window.Hands and window.Camera. Importing from '@mediapipe/hands' as ESM
// does not work under Vite — the package ships as a global-writing script.

import { AppState } from './AppState.js';
import { CONFIG } from './config.js';
import { HandSmoother } from './utils/OneEuroFilter.js';

// 640x480 gives the tracker about 1.8 times the pixels of 480x360 on each
// hand, which is what steadies the fingertips when the hand is small or far
// from the camera. 480x360 stays as the fallback.
const CAMERA_CANDIDATES = [
  { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  { width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 30 } },
  {},
];

// The full model places fingertips more accurately than the lite one and costs
// more to run. Start on it, measure how many results a second this machine
// gets, and fall back to the lite model once if it cannot keep up.
const SPEED_CHECK_AFTER_MS = 4000;   // let the model load and warm up first
const SPEED_CHECK_WINDOW_MS = 4000;
const MIN_RESULTS_PER_SEC = 18;

async function acquireStream(video) {
  for (const c of CAMERA_CANDIDATES) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', ...c },
        audio: false,
      });
      video.srcObject = stream;
      await new Promise(res => { video.onloadedmetadata = () => res(); });
      await video.play();
      const s = stream.getVideoTracks()[0].getSettings();
      return { stream, resolution: { width: s.width, height: s.height, fps: s.frameRate } };
    } catch (err) {
      console.debug('[camera] candidate failed', c, err?.name);
    }
  }
  throw new Error('No camera constraints worked');
}

export class HandTracker {
  constructor({ onReady, onError } = {}) {
    this.onReady = onReady;
    this.onError = onError;
    this.hands = null;
    this.camera = null;
    this.smoothers = {
      Left: new HandSmoother({ minCutoff: CONFIG.ONE_EURO_MIN_CUTOFF, beta: CONFIG.ONE_EURO_BETA }),
      Right: new HandSmoother({ minCutoff: CONFIG.ONE_EURO_MIN_CUTOFF, beta: CONFIG.ONE_EURO_BETA }),
    };
    this._lastSeen = { Left: 0, Right: 0 };
    this._speed = { firstAt: 0, windowAt: 0, lastAt: 0, count: 0, done: false };
  }

  // Counts results while the tab is visible. One slow window drops to the
  // lite model; after that the choice is left alone.
  _checkSpeed(now) {
    const s = this._speed;
    if (s.done) return;
    // A long gap means the game was paused or off screen, not slow: start the
    // measurement again.
    const gap = s.lastAt ? now - s.lastAt : 0;
    s.lastAt = now;
    if (document.hidden || gap > 700) { s.windowAt = 0; return; }
    if (!s.firstAt) { s.firstAt = now; return; }
    if (now - s.firstAt < SPEED_CHECK_AFTER_MS) return;
    if (!s.windowAt) { s.windowAt = now; s.count = 0; return; }
    s.count++;
    const span = now - s.windowAt;
    if (span < SPEED_CHECK_WINDOW_MS) return;
    s.done = true;
    const rate = s.count / (span / 1000);
    AppState.camera = AppState.camera || {};
    AppState.camera.trackingRate = rate;
    if (rate < MIN_RESULTS_PER_SEC) {
      try {
        this.hands.setOptions({ modelComplexity: 0 });
        AppState.camera.model = 'lite';
        console.info('[hands] ' + rate.toFixed(1) + ' results a second, switched to the lite model');
      } catch (err) {
        console.debug('[hands] could not switch model', err);
      }
    }
  }

  setSmoothingEnabled(on) {
    this.smoothers.Left.setEnabled(on);
    this.smoothers.Right.setEnabled(on);
  }
  setSmoothingParams(opts) {
    this.smoothers.Left.setParams(opts);
    this.smoothers.Right.setParams(opts);
  }

  async start() {
    const video = AppState.dom.video;
    if (!window.Hands || !window.Camera) {
      this.onError?.(new Error('MediaPipe scripts not loaded (check network/CDN)'));
      return;
    }
    try { await acquireStream(video); }
    catch (err) { this.onError?.(err); return; }

    this.hands = new window.Hands({
      locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`,
    });
    this.hands.setOptions({
      maxNumHands: 2,
      // Model 1 (full) first; _checkSpeed drops to model 0 (lite) on a
      // machine that cannot keep up.
      modelComplexity: 1,
      minDetectionConfidence: 0.55,
      minTrackingConfidence: 0.55,
      selfieMode: false,
    });
    this.hands.onResults(r => this._onResults(r));

    this.camera = new window.Camera(video, {
      onFrame: async () => { await this.hands.send({ image: video }); },
      width: video.videoWidth || 1280,
      height: video.videoHeight || 720,
    });
    this.camera.start();
    this.onReady?.();
  }

  _onResults(res) {
    this._checkSpeed(performance.now());
    const tSec = performance.now() / 1000;
    const hands = [];
    const seenThisFrame = { Left: false, Right: false };

    // Name each hand. The model sometimes calls both hands 'Left' or both
    // 'Right'; the two were then treated as one hand and nothing that needs
    // two hands could work. When that happens they are named by side instead.
    const count = res.multiHandLandmarks ? res.multiHandLandmarks.length : 0;
    const names = [];
    for (let i = 0; i < count; i++) {
      const handedness = res.multiHandedness?.[i]?.label || 'Right';
      names.push(AppState.mirror ? (handedness === 'Left' ? 'Right' : 'Left') : handedness);
    }
    if (count === 2 && names[0] === names[1]) {
      const firstIsLeft = res.multiHandLandmarks[0][0].x < res.multiHandLandmarks[1][0].x;
      names[0] = firstIsLeft ? 'Left' : 'Right';
      names[1] = firstIsLeft ? 'Right' : 'Left';
    }

    if (res.multiHandLandmarks) {
      for (let i = 0; i < res.multiHandLandmarks.length; i++) {
        const raw = res.multiHandLandmarks[i];
        const hand = names[i];
        seenThisFrame[hand] = true;

        const lastSeen = this._lastSeen[hand];
        if (lastSeen && (tSec - lastSeen) > 0.3) this.smoothers[hand].reset();
        this._lastSeen[hand] = tSec;

        const lm = CONFIG.ONE_EURO_ENABLED
          ? this.smoothers[hand].smooth(raw, tSec)
          : raw;

        hands.push({
          landmarks: lm,
          worldLandmarks: res.multiHandWorldLandmarks?.[i] || null,
          hand,
          score: res.multiHandedness?.[i]?.score || 0.5,
        });
      }
    }
    for (const k of ['Left', 'Right']) {
      if (!seenThisFrame[k]) this.smoothers[k].reset();
    }

    AppState.handsDetected = hands;
    AppState.lastHandsTs = performance.now();
  }
}
