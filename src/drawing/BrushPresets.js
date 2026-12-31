// Brush presets — material + optional sparkle decoration.
//
// Each preset returns:
//   { material, bloom: bool, decorate?: (mesh, stroke) => void }
//
// `decorate` runs after a stroke finishes — it can attach extra children
// (particle systems, etc.) onto the stroke mesh. The sparkle preset uses it
// to scatter twinkling emissive points along the curve.
import * as THREE from 'three';

// The row at the bottom of the screen, in order. 'glow' and 'smoke' still
// draw, for pictures saved with them, but are no longer offered.
export const BRUSH_LIST = ['sparkle', 'flowers', 'hearts', 'bubbles', 'neon', 'ribbon', 'metallic', 'chalk'];
export const BRUSH_LABELS = {
  sparkle: 'Sparkles', flowers: 'Flowers', hearts: 'Hearts', bubbles: 'Bubbles',
  neon: 'Neon', ribbon: 'Ribbon', metallic: 'Metal', chalk: 'Chalk', glow: 'Glow', smoke: 'Smoke',
};

// Chalk matcap — a simple radial gradient baked into a CanvasTexture.
function makeMatcap() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 50, 8, 64, 64, 64);
  g.addColorStop(0, '#f7e7c0');
  g.addColorStop(0.6, '#a69878');
  g.addColorStop(1, '#3a3222');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}
let _matcap = null;
function getMatcap() { if (!_matcap) _matcap = makeMatcap(); return _matcap; }

// --- Pixie-dust sparkles (Disney-Channel wand trail) ---
// Four-point stars that twinkle, drift sideways and fall with mild gravity,
// then fade out and respawn on a per-point phase. Implemented as a custom
// ShaderMaterial on a Points primitive — much cheaper than InstancedMesh at
// this density (up to ~1000 per stroke) and natively billboarded.

// Build a 4-point star sprite (cross with glowing core) in a 128×128 canvas.
// Returns a CanvasTexture used as the Points' map.
function makeStarSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);

  // Soft outer glow — so the rays bleed into the background smoothly
  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 56);
  glow.addColorStop(0, 'rgba(255,255,255,0.75)');
  glow.addColorStop(0.2, 'rgba(255,255,255,0.25)');
  glow.addColorStop(0.6, 'rgba(255,255,255,0.05)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);

  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffffff';
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 10;

  // Long horizontal + vertical rays
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(8, 64);  ctx.lineTo(120, 64); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(64, 8);  ctx.lineTo(64, 120); ctx.stroke();

  // Shorter diagonal rays for the classic 4/8-point hybrid look
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(28, 28); ctx.lineTo(100, 100); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(100, 28); ctx.lineTo(28, 100); ctx.stroke();

  // Hot core dot — keeps star centers readable past the bloom pass
  ctx.shadowBlur = 0;
  const core = ctx.createRadialGradient(64, 64, 0, 64, 64, 9);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, 128, 128);

  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}
let _starSprite = null;
function getStarSprite() { if (!_starSprite) _starSprite = makeStarSprite(); return _starSprite; }

// --- Other things a line can be made of: flowers, hearts, bubbles ---
// Each sprite is drawn white so every one can take its own colour in the
// shader. The blue channel says how much: the yellow middle of a flower has
// little blue, so it stays yellow whatever colour the petals are.
function spriteCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  return [c, c.getContext('2d')];
}
function finishSprite(c) {
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}
function makeFlowerSprite() {
  const [c, ctx] = spriteCanvas();
  ctx.translate(64, 64);
  for (let k = 0; k < 5; k++) {
    ctx.save();
    ctx.rotate((k / 5) * Math.PI * 2);
    const g = ctx.createRadialGradient(0, -34, 2, 0, -30, 30);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#d4d4d4');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, -32, 19, 28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#ffc928';
  ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e89a10';
  ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
  return finishSprite(c);
}
function makeHeartSprite() {
  const [c, ctx] = spriteCanvas();
  const g = ctx.createRadialGradient(48, 42, 4, 64, 64, 62);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#cfcfcf');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(64, 112);
  ctx.bezierCurveTo(6, 72, 12, 18, 42, 18);
  ctx.bezierCurveTo(55, 18, 64, 28, 64, 40);
  ctx.bezierCurveTo(64, 28, 73, 18, 86, 18);
  ctx.bezierCurveTo(116, 18, 122, 72, 64, 112);
  ctx.fill();
  return finishSprite(c);
}
function makeBubbleSprite() {
  const [c, ctx] = spriteCanvas();
  const g = ctx.createRadialGradient(64, 64, 28, 64, 64, 58);
  g.addColorStop(0, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.78, 'rgba(255,255,255,0.22)');
  g.addColorStop(0.93, 'rgba(255,255,255,0.95)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(64, 64, 40, Math.PI * 1.15, Math.PI * 1.45); ctx.stroke();
  return finishSprite(c);
}
const _sprites = {};
function getSprite(kind) {
  if (!_sprites[kind]) {
    _sprites[kind] = kind === 'flowers' ? makeFlowerSprite()
      : kind === 'hearts' ? makeHeartSprite()
      : kind === 'bubbles' ? makeBubbleSprite()
      : getStarSprite();
  }
  return _sprites[kind];
}

// How each kind is scattered along a line. Sizes are in line-widths.
//   fade 1: each one fades in, drifts and fades out, over and over (sparkles).
//   fade 0: they stay where they are and only sway (flowers).
const SCATTER = {
  sparkle: { perPoint: 14,  min: 140, max: 900, sizeMin: 3, sizeMax: 28, spread: 2.0, gravity: 0.12,  wander: 0.04,  life: 3.2, twinkle: 1,    spin: 0,      fade: 1, additive: true },
  flowers: { perPoint: 0.9, min: 8,   max: 110, sizeMin: 5, sizeMax: 11, spread: 1.6, gravity: 0,     wander: 0.006, life: 6.0, twinkle: 0.12, spin: 6.2832, fade: 0, additive: false },
  hearts:  { perPoint: 1.8, min: 10,  max: 180, sizeMin: 4, sizeMax: 10, spread: 2.2, gravity: -0.07, wander: 0.02,  life: 4.5, twinkle: 0.15, spin: 0.6,    fade: 1, additive: false },
  bubbles: { perPoint: 2.4, min: 14,  max: 240, sizeMin: 3, sizeMax: 12, spread: 2.6, gravity: -0.16, wander: 0.035, life: 4.5, twinkle: 0.1,  spin: 0,      fade: 1, additive: true },
};

function scatterColor(kind, base, out) {
  const roll = Math.random();
  if (kind === 'flowers') {
    if (roll < 0.15) return out.setRGB(1, 1, 1);
    const hsl = {};
    base.getHSL(hsl);
    return out.setHSL((hsl.h + (Math.random() - 0.5) * 0.22 + 1) % 1, Math.max(0.65, hsl.s), 0.56 + Math.random() * 0.2);
  }
  if (kind === 'hearts') {
    const hsl = {};
    base.getHSL(hsl);
    return out.setHSL(hsl.h, Math.max(0.7, hsl.s), 0.5 + Math.random() * 0.25);
  }
  if (kind === 'bubbles') return out.setRGB(1, 1, 1).lerp(base, 0.2 + Math.random() * 0.4);
  // sparkles: half warm white, a quarter pure white, a quarter the chosen colour
  const warmWhite = _warm;
  if (roll < 0.25) return out.setRGB(1, 1, 1);
  if (roll < 0.75) return out.copy(warmWhite).lerp(base, 0.15);
  return out.copy(base).lerp(warmWhite, 0.45);
}
const _warm = new THREE.Color(0xfff4d0);   // gold-tinted white

function buildScatter(stroke, colorHex, kind = 'sparkle') {
  const ptsInput = stroke.points;
  if (!ptsInput || ptsInput.length < 2) return null;
  const k = SCATTER[kind] || SCATTER.sparkle;

  const curve = new THREE.CatmullRomCurve3(ptsInput, false, 'catmullrom', 0.35);
  const density = Math.round(Math.max(k.min, Math.min(k.max, ptsInput.length * k.perPoint)));
  const samples = curve.getSpacedPoints(density);

  const base = new THREE.Color(colorHex);
  const count = samples.length;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  const colors = new Float32Array(count * 3);

  const baseR = stroke.radius ?? 0.02;
  const spreadR = baseR * k.spread;
  const minSize = baseR * k.sizeMin;
  const maxSize = baseR * k.sizeMax;

  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const p = samples[i];
    const u = Math.random(), v = Math.random();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const r = spreadR * Math.pow(Math.random(), 0.7);
    positions[i*3+0] = p.x + r * Math.sin(phi) * Math.cos(theta);
    positions[i*3+1] = p.y + r * Math.sin(phi) * Math.sin(theta);
    positions[i*3+2] = p.z + r * Math.cos(phi);

    seeds[i] = Math.random();
    // sparkles are mostly small with a few big ones; the others are more even
    const sizeBias = Math.pow(Math.random(), k.additive && kind === 'sparkle' ? 2.0 : 1.0);
    sizes[i] = minSize + sizeBias * (maxSize - minSize);

    scatterColor(kind, base, c);
    colors[i*3+0] = c.r;
    colors[i*3+1] = c.g;
    colors[i*3+2] = c.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed',    new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('aSize',    new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aColor',   new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMap:  { value: getSprite(kind) },
      uGravity:  { value: k.gravity },   // how far each one falls (or rises, when negative) in one life
      uWander:   { value: k.wander },    // sideways sway
      uLifeSec:  { value: k.life },
      uTwinkle:  { value: k.twinkle },   // 1 = flickers like a star, 0 = steady
      uSpin:     { value: k.spin },      // how much each one is turned, so flowers do not all face one way
      uFade:     { value: k.fade },
    },
    vertexShader: /* glsl */`
      attribute float aSeed;
      attribute float aSize;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uGravity;
      uniform float uWander;
      uniform float uLifeSec;
      uniform float uTwinkle;
      uniform float uSpin;
      uniform float uFade;
      varying float vLife;
      varying float vTwinkle;
      varying float vRot;
      varying vec3  vColor;

      void main() {
        float phase = aSeed;
        float t = mod(uTime / uLifeSec + phase, 1.0);
        vLife = t;

        float along = mix(1.0, t, uFade);
        vec3 drift = vec3(
          sin(uTime * 1.1 + phase * 6.2831) * uWander * along,
          -uGravity * t * t * uFade,
          cos(uTime * 0.8 + phase * 7.91)   * uWander * along
        );
        vec3 wp = position + drift;

        float s1 = sin(uTime * 3.2 + phase * 6.2831);
        float s2 = sin(uTime * 5.4 + phase * 11.3);
        float twinkle = 0.3 + 0.7 * pow(0.5 + 0.5 * (s1 * 0.55 + s2 * 0.45), 2.0);
        twinkle = mix(1.0, twinkle, uTwinkle);
        vTwinkle = twinkle;

        float fadeIn  = smoothstep(0.0, 0.12, t);
        float fadeOut = 1.0 - smoothstep(0.70, 1.0, t);
        float fade = mix(1.0, fadeIn * fadeOut, uFade);

        vRot = (phase - 0.5) * uSpin + sin(uTime * 0.9 + phase * 20.0) * 0.12 * step(0.001, uSpin);

        vec4 mv = modelViewMatrix * vec4(wp, 1.0);
        gl_PointSize = aSize * twinkle * fade * (420.0 / max(0.15, -mv.z));
        gl_Position = projectionMatrix * mv;

        vColor = aColor;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      uniform float uTwinkle;
      uniform float uFade;
      varying float vLife;
      varying float vTwinkle;
      varying float vRot;
      varying vec3  vColor;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float cs = cos(vRot);
        float sn = sin(vRot);
        uv = vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs) + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
        vec4 tex = texture2D(uMap, uv);
        float fadeIn  = smoothstep(0.0, 0.12, vLife);
        float fadeOut = 1.0 - smoothstep(0.70, 1.0, vLife);
        float alpha = tex.a * mix(1.0, fadeIn * fadeOut, uFade);
        if (alpha < 0.01) discard;
        vec3 tint = mix(vec3(1.0), vColor, tex.b);
        vec3 col = tex.rgb * tint * mix(1.0, 0.5 + 0.5 * vTwinkle, uTwinkle);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: k.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: false,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.onBeforeRender = () => {
    mat.uniforms.uTime.value = performance.now() * 0.001;
  };
  return points;
}

// Light trails (the additive brushes) are light, so they cast no shadow.
export function castsShadow(material) {
  return material.blending !== THREE.AdditiveBlending && !material.transparent;
}

export function buildBrushMaterial(presetName, colorHex) {
  const col = new THREE.Color(colorHex);
  switch (presetName) {
    case 'sparkle': {
      // Disney-Channel wand trail: during drawing, a warm-white bloomed ribbon
      // follows the fingertip (the "wand streak"). On release, that ribbon
      // fades into a dim trail and a dense cloud of twinkling 4-point stars
      // is released along the path — each drifting/falling with its own phase.
      const warm = new THREE.Color(0xfff4d0);   // Disney gold tint
      const streak = col.clone().lerp(warm, 0.55);
      const material = new THREE.MeshBasicMaterial({
        color: streak,
        transparent: true,
        opacity: 0.55,                // bright enough to read as a wand streak
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      return {
        material,
        bloom: true,                  // the wand streak glows too
        decorate(mesh, stroke, sceneMgr) {
          const cluster = buildScatter(stroke, colorHex, 'sparkle');
          if (cluster) {
            mesh.add(cluster);
            sceneMgr?.markBloom?.(cluster);
          }
          // Streak fades to a quiet residue once the stars do the work
          mesh.material.opacity = 0.15;
          mesh.material.needsUpdate = true;
        },
      };
    }

    case 'flowers':
      return {
        // a green stem with flowers along it
        material: new THREE.MeshStandardMaterial({ color: 0x58c070, roughness: 0.7, metalness: 0 }),
        bloom: false,
        decorate(mesh, stroke) {
          const cluster = buildScatter(stroke, colorHex, 'flowers');
          if (cluster) mesh.add(cluster);
        },
      };

    case 'hearts':
    case 'bubbles': {
      // a faint line, with hearts or bubbles rising off it
      const material = new THREE.MeshBasicMaterial({
        color: col, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false,
        blending: THREE.AdditiveBlending,
      });
      return {
        material,
        bloom: false,
        decorate(mesh, stroke, sceneMgr) {
          const cluster = buildScatter(stroke, colorHex, presetName);
          if (cluster) {
            mesh.add(cluster);
            if (presetName === 'bubbles') sceneMgr?.markBloom?.(cluster);
          }
          mesh.material.opacity = 0.14;
          mesh.material.needsUpdate = true;
        },
      };
    }

    case 'neon':
      return {
        // Lit as well as glowing, so the tube reads as round, not as a flat line.
        material: new THREE.MeshStandardMaterial({
          color: col.clone().multiplyScalar(0.55),
          emissive: col, emissiveIntensity: 0.7,
          roughness: 0.3, metalness: 0.0, toneMapped: false,
        }),
        bloom: true,
      };
    case 'chalk':
      return {
        material: new THREE.MeshMatcapMaterial({
          color: col.clone().multiplyScalar(1.2),
          matcap: getMatcap(),
        }),
        bloom: false,
      };
    case 'ribbon':
      return {
        material: new THREE.MeshStandardMaterial({
          color: col, roughness: 0.5, metalness: 0.1,
          side: THREE.DoubleSide, flatShading: true,
        }),
        bloom: false,
      };
    case 'metallic':
      return {
        material: new THREE.MeshPhysicalMaterial({
          color: col, metalness: 1.0, roughness: 0.2, clearcoat: 0.4,
        }),
        bloom: false,
      };
    case 'glow':
      return {
        material: new THREE.MeshBasicMaterial({
          color: col, transparent: true, opacity: 0.95,
          blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        }),
        bloom: true,
      };
    case 'smoke':
      return {
        material: new THREE.MeshStandardMaterial({
          color: col, roughness: 1, metalness: 0,
          transparent: true, opacity: 0.55, depthWrite: false,
        }),
        bloom: false,
      };
    default:
      return buildBrushMaterial('sparkle', colorHex);
  }
}
