// Full-bleed WebGPU / TypeGPU "Sacred Water Caustics & Sparse Gold Motes"
// scene for Kriya's welcome screen + "Breath & Focus Pull" transition into
// the feature slides. After the transition, it settles seamlessly into a
// whisper-quiet ambient water-and-gold-dust backdrop that visually bookends
// the Partha-Sarathi gold-dust finale in LoadingScreen.
import type { Frame } from '@typegpu/kit/frames';
import * as pipelines from '@typegpu/kit/pipelines';
import type * as targets from '@typegpu/kit/targets';
import { perlin3d, randf } from '@typegpu/noise';
import { tgpu, d, std, type TgpuRoot } from 'typegpu';

const MOTE_COUNT = 96;
const TWO_PI = 6.2831853;
const FOCUS_PULL_DURATION_SEC = 0.64;
const WAVE_DURATION_SEC = 0.68;
const RIPPLE_LIFETIME_SEC = 1.55;

const QUAD_CORNERS = tgpu.const(d.arrayOf(d.vec2f, 6), [
  d.vec2f(-1, -1),
  d.vec2f(1, -1),
  d.vec2f(1, 1),
  d.vec2f(-1, -1),
  d.vec2f(1, 1),
  d.vec2f(-1, 1),
]);

const QUAD_UVS = tgpu.const(d.arrayOf(d.vec2f, 6), [
  d.vec2f(0, 0),
  d.vec2f(1, 0),
  d.vec2f(1, 1),
  d.vec2f(0, 0),
  d.vec2f(1, 1),
  d.vec2f(0, 1),
]);

const LayoutUniform = d.struct({
  // (canvasWidth, canvasHeight, isDarkMode, 0)
  canvas: d.vec4f,
  // (ctaCenterX, ctaCenterY, waveOriginX, waveOriginY)
  anchors: d.vec4f,
});

const FrameUniform = d.struct({
  // (elapsedSec, focusPull 0..1, waveProgress 0..1, pressEnergy 0..1)
  motion: d.vec4f,
  // (mountFade 0..1, ambientCalm 0..1, slideDim 0..1, flowTime)
  presence: d.vec4f,
  // Four interactive touch ripples: (xPx, yPx, ageSec, strength)
  ripple0: d.vec4f,
  ripple1: d.vec4f,
  ripple2: d.vec4f,
  ripple3: d.vec4f,
});

const sharedLayout = tgpu.bindGroupLayout({
  layout: { uniform: LayoutUniform },
  frame: { uniform: FrameUniform },
});

const toNdc = tgpu.fn(
  [d.vec2f, d.vec2f],
  d.vec2f,
)((pos, canvasSize) => {
  'use gpu';
  const nx = (pos.x / canvasSize.x) * 2.0 - 1.0;
  const ny = 1.0 - (pos.y / canvasSize.y) * 2.0;
  return d.vec2f(nx, ny);
});

// Computes radial refraction displacement (xy) and subtle luminous crest (z)
// for one expanding water ripple.
const evalRipple = tgpu.fn(
  [d.vec2f, d.vec4f],
  d.vec3f,
)((screenPx, rip) => {
  'use gpu';
  const age = rip.z;
  const strength = rip.w;
  if (strength <= 0.001 || age <= 0.0 || age >= RIPPLE_LIFETIME_SEC) {
    return d.vec3f(0.0, 0.0, 0.0);
  }
  const diff = std.sub(screenPx, d.vec2f(rip.x, rip.y));
  const dist = std.max(std.length(diff), 0.5);
  const normAge = age / RIPPLE_LIFETIME_SEC;
  const radius = age * 220.0;
  const delta = dist - radius;
  const band = std.exp(-(delta * delta) / 950.0);
  const decay = (1.0 - normAge) * (1.0 - normAge) * strength;
  const wave = std.sin(delta * 0.095) * band * decay;
  const crest = std.exp(-(delta * delta) / 190.0) * decay;
  const dirX = diff.x / dist;
  const dirY = diff.y / dist;
  return d.vec3f(dirX * wave, dirY * wave, crest);
});

// ─── Pipeline 1: Sacred Water Caustics & Golden Focus-Pull Wave ──────
const causticsVertex = tgpu.vertexFn({
  in: { vid: d.builtin.vertexIndex },
  out: { pos: d.builtin.position, screenPx: d.vec2f },
})(({ vid }) => {
  'use gpu';
  const uv = QUAD_UVS.$[vid];
  const w = sharedLayout.$.layout.canvas.x;
  const h = sharedLayout.$.layout.canvas.y;
  const nx = uv.x * 2.0 - 1.0;
  const ny = 1.0 - uv.y * 2.0;
  return {
    pos: d.vec4f(nx, ny, 0.0, 1.0),
    screenPx: d.vec2f(uv.x * w, uv.y * h),
  };
});

const causticsFragment = tgpu.fragmentFn({
  in: { screenPx: d.vec2f },
  out: d.vec4f,
})(({ screenPx }) => {
  'use gpu';
  const canvasW = sharedLayout.$.layout.canvas.x;
  const canvasH = sharedLayout.$.layout.canvas.y;
  const isDark = sharedLayout.$.layout.canvas.z;
  const ctaOrigin = d.vec2f(
    sharedLayout.$.layout.anchors.x,
    sharedLayout.$.layout.anchors.y,
  );
  const waveOrigin = d.vec2f(
    sharedLayout.$.layout.anchors.z,
    sharedLayout.$.layout.anchors.w,
  );

  const time = sharedLayout.$.frame.motion.x;
  const focusPull = sharedLayout.$.frame.motion.y;
  const waveT = sharedLayout.$.frame.motion.z;
  const press = sharedLayout.$.frame.motion.w;

  const mountFade = sharedLayout.$.frame.presence.x;
  const ambientCalm = sharedLayout.$.frame.presence.y;
  const slideDim = sharedLayout.$.frame.presence.z;
  const tFlow = sharedLayout.$.frame.presence.w;

  const minDim = std.max(std.min(canvasW, canvasH), 1.0);
  const center = d.vec2f(canvasW * 0.5, canvasH * 0.42);
  const breath = std.sin(time * 0.85) * 0.5 + 0.5;

  // Accumulate up to 4 quiet interactive water ripples.
  const r0 = evalRipple(screenPx, sharedLayout.$.frame.ripple0);
  const r1 = evalRipple(screenPx, sharedLayout.$.frame.ripple1);
  const r2 = evalRipple(screenPx, sharedLayout.$.frame.ripple2);
  const r3 = evalRipple(screenPx, sharedLayout.$.frame.ripple3);
  const ripDispX = (r0.x + r1.x + r2.x + r3.x) * 0.065;
  const ripDispY = (r0.y + r1.y + r2.y + r3.y) * 0.065;
  const ripCrest = std.clamp((r0.z + r1.z + r2.z + r3.z) * 0.16, 0.0, 0.24);

  // Subtle exhale swell through the water on commit (no flashy shockwave ring).
  let focusWaveGlow = d.f32(0.0);
  let focusWaveDispX = d.f32(0.0);
  let focusWaveDispY = d.f32(0.0);
  if (waveT > 0.0 && waveT < 1.0) {
    const waveEase = 1.0 - std.pow(1.0 - waveT, 2.4);
    const maxDiag = std.length(d.vec2f(canvasW, canvasH)) * 1.04;
    const waveR = waveEase * maxDiag;
    const toPx = std.sub(screenPx, waveOrigin);
    const distW = std.max(std.length(toPx), 0.5);
    const dWave = distW - waveR;
    const bandWidth = std.mix(80.0, 160.0, waveEase);
    const broadBand = std.exp(-(dWave * dWave) / (bandWidth * bandWidth));
    const env =
      std.smoothstep(0.0, 0.14, waveT) * std.smoothstep(1.0, 0.42, waveT);
    focusWaveGlow = broadBand * env * 0.09;
    const push = std.sin(dWave * 0.028) * broadBand * env * 0.045;
    focusWaveDispX = (toPx.x / distW) * push;
    focusWaveDispY = (toPx.y / distW) * push;
  }

  // Whisper-light Z-axis drift into the water plane during the transition.
  const zoom = 1.0 - focusPull * 0.045;
  const q = d.vec2f(
    ((screenPx.x - center.x) / minDim) * zoom + ripDispX + focusWaveDispX,
    ((screenPx.y - center.y) / minDim) * zoom + ripDispY + focusWaveDispY,
  );

  // Calm, fluid domain-warped 3D Perlin water caustics (tFlow is integrated per frame on CPU
  // so slowing from welcome -> ambient never rewinds phase after a long stay on Welcome).
  const w1 = perlin3d.sample(
    d.vec3f(q.x * 1.25 + tFlow * 0.52, q.y * 1.25 - tFlow * 0.34, tFlow * 0.72),
  );
  const w2 = perlin3d.sample(
    d.vec3f(
      q.x * 1.25 + tFlow * 0.32 + 4.3,
      q.y * 1.25 + tFlow * 0.44 + 2.1,
      tFlow * 0.72 + 3.7,
    ),
  );
  const warpAmp = 0.29 + breath * 0.04 + press * 0.025;
  const wp = d.vec2f(q.x + w1 * warpAmp, q.y + w2 * warpAmp);

  // Smooth dual-octave water filaments gliding gently in a coherent current.
  const nA = perlin3d.sample(
    d.vec3f(wp.x * 1.85 + tFlow * 0.56, wp.y * 1.85 + tFlow * 0.32, tFlow * 0.92),
  );
  const nB = perlin3d.sample(
    d.vec3f(
      wp.x * 2.85 - tFlow * 0.42 + 7.1,
      wp.y * 2.85 + tFlow * 0.44 - 3.4,
      tFlow * 1.08 + 5.2,
    ),
  );

  const ridgeA = std.pow(std.clamp(1.0 - std.abs(nA) * 1.40, 0.0, 1.0), 2.9);
  const ridgeB = std.pow(std.clamp(1.0 - std.abs(nB) * 1.46, 0.0, 1.0), 3.5);
  const causticWeb = ridgeA * 0.58 + ridgeB * 0.32 + ridgeA * ridgeB * 0.40;

  // Soft vertical + radial framing so caustics feel calm and airy without cluttering edges.
  const uvY = screenPx.y / std.max(canvasH, 1.0);
  const uvX = screenPx.x / std.max(canvasW, 1.0);
  const dxCenter = (uvX - 0.5) * 1.35;
  const dyHero = (uvY - 0.33) * 1.25;
  const heroFalloff = std.exp(-(dxCenter * dxCenter + dyHero * dyHero) * 1.25);
  const verticalVeil =
    std.smoothstep(0.0, 0.16, uvY) * std.smoothstep(1.0, 0.78, uvY);

  // Subtle cool-pearl sanctum luminance behind `kriya`.
  const welcomePresence = 1.0 - ambientCalm;
  const heroGlow =
    std.exp(-(dxCenter * dxCenter + dyHero * dyHero) * 3.2) *
    (0.045 + 0.02 * breath + 0.025 * press) *
    welcomePresence;

  // Quiet anticipation glow rising softly beneath the CTA when pressed.
  const toCta = std.sub(screenPx, ctaOrigin);
  const ctaDist = std.length(toCta) / minDim;
  const ctaGlow =
    std.exp(-(ctaDist * ctaDist) * 14.0) *
    (0.02 + 0.07 * press) *
    welcomePresence;

  // Caustic intensity calms smoothly from Welcome -> whisper-quiet ambient backdrop behind slides.
  const ambientLevel = std.mix(1.0, std.mix(0.24, 0.10, slideDim), ambientCalm);
  const causticEnergy =
    causticWeb *
    (0.28 + 0.72 * heroFalloff) *
    (0.50 + 0.50 * verticalVeil) *
    (0.90 + 0.10 * breath + 0.06 * press) *
    ambientLevel;

  // ─── Understated moonlit-water palette (cool aqua-pearl, barest warm-ivory highlight) ───
  const darkWater = d.vec3f(0.46, 0.80, 0.84);
  const darkPearl = d.vec3f(0.86, 0.94, 0.94);
  const darkWarmHint = d.vec3f(0.96, 0.94, 0.88);

  const lightWater = d.vec3f(0.20, 0.48, 0.58);
  const lightPearl = d.vec3f(0.42, 0.64, 0.72);
  const lightWarmHint = d.vec3f(0.76, 0.78, 0.74);

  const waterTint = std.mix(lightWater, darkWater, isDark);
  const pearlTint = std.mix(lightPearl, darkPearl, isDark);
  const warmHint = std.mix(lightWarmHint, darkWarmHint, isDark);

  const pearlMix = std.clamp(
    0.25 + ridgeA * 0.45 + ripCrest * 0.5 + focusWaveGlow * 1.4,
    0.0,
    1.0,
  );
  let rgb = std.mix(waterTint, pearlTint, pearlMix);
  // Only the sharpest caustic intersections pick up a faint ivory warmth — never yellow-gold.
  const ivoryKnot = std.clamp(ridgeA * ridgeB * 0.65 + ctaGlow * 1.5, 0.0, 0.45);
  rgb = std.mix(rgb, warmHint, ivoryKnot);

  const themeStrength = std.mix(0.42, 0.54, isDark);
  const rawAlpha =
    causticEnergy * 0.36 * themeStrength +
    (heroGlow + ctaGlow) * std.mix(0.35, 0.75, isDark) +
    ripCrest * 0.18 * themeStrength +
    focusWaveGlow * std.mix(0.45, 0.65, isDark);

  const outA = std.clamp(rawAlpha * mountFade, 0.0, 0.42);
  return d.vec4f(rgb.x * outA, rgb.y * outA, rgb.z * outA, outA);
});

// ─── Pipeline 2: ~216 Sparse Drifting Gold Dust Motes & Micro-Sparkles ──
const moteVertex = tgpu.vertexFn({
  in: { vid: d.builtin.vertexIndex, iid: d.builtin.instanceIndex },
  out: {
    pos: d.builtin.position,
    localPos: d.vec2f,
    color: d.vec3f,
    alpha: d.f32,
    isStar: d.f32,
  },
})(({ vid, iid }) => {
  'use gpu';
  const idxF = d.f32(iid);
  const canvasW = sharedLayout.$.layout.canvas.x;
  const canvasH = sharedLayout.$.layout.canvas.y;
  const isDark = sharedLayout.$.layout.canvas.z;

  const time = sharedLayout.$.frame.motion.x;
  const focusPull = sharedLayout.$.frame.motion.y;
  const press = sharedLayout.$.frame.motion.w;

  const mountFade = sharedLayout.$.frame.presence.x;
  const ambientCalm = sharedLayout.$.frame.presence.y;
  const slideDim = sharedLayout.$.frame.presence.z;

  randf.seed2(d.vec2f(idxF * 1.37 + 5.1, idxF * 0.89 + 29.7));
  const rX = randf.sample();
  const rY = randf.sample();
  const rDepth = randf.sample();
  const rPhase = randf.sample();
  const rSpeed = randf.sample();
  const rSway = randf.sample();
  const rTone = randf.sample();
  const rStar = randf.sample();

  const phase = rPhase * TWO_PI;
  // Gentle buoyant drift wrapping seamlessly across the screen height.
  const riseRate = (0.0085 + rSpeed * 0.012) * (0.65 + rDepth * 0.7);
  const yNorm = std.fract(rY - time * riseRate + 100.0);
  const swayPx =
    std.sin(phase + time * (0.30 + rSway * 0.32)) * (8.5 + rDepth * 14.0);
  const baseX = rX * canvasW + swayPx;
  const baseY = yNorm * canvasH;

  // Gentle Z-drift parallax during transition — subtle, never explosive.
  const centerX = canvasW * 0.5;
  const centerY = canvasH * 0.44;
  const outX = baseX - centerX;
  const outY = baseY - centerY;
  const parallaxBoost = focusPull * (0.05 + rDepth * 0.09);
  const px = baseX + outX * parallaxBoost;
  const py = baseY + outY * parallaxBoost - focusPull * (6.0 + rDepth * 10.0);

  // Ultra-subtle dust motes; only ~7% carry a quiet micro-glint.
  const starFlag = std.select(d.f32(0.0), d.f32(1.0), rStar > 0.93);
  const tw = std.max(0.0, std.sin(phase * 1.7 + time * (1.1 + rSpeed * 1.5)));
  const tw2 = tw * tw;
  const glint = tw2 * tw2;

  const baseR = std.select(
    0.65 + rDepth * rDepth * 1.15,
    1.6 + rDepth * 1.6,
    starFlag > 0.5,
  );
  const radius = baseR * (0.85 + 0.38 * glint + press * 0.08);

  // Rotate rare micro-glints softly.
  const rot = phase + time * 0.25;
  const cosR = std.cos(rot);
  const sinR = std.sin(rot);
  const corner = QUAD_CORNERS.$[vid];
  const rx = (corner.x * cosR - corner.y * sinR) * radius;
  const ry = (corner.x * sinR + corner.y * cosR) * radius;
  const ndc = toNdc(d.vec2f(px + rx, py + ry), d.vec2f(canvasW, canvasH));

  // In ambient slide mode, softly clear the center video zone so motes stay peripheral.
  const normCenterDist =
    std.length(d.vec2f(outX / std.max(canvasW * 0.5, 1.0), outY / std.max(canvasH * 0.5, 1.0)));
  const slideEdgeMask = std.mix(
    1.0,
    0.18 + 0.82 * std.smoothstep(0.38, 0.95, normCenterDist),
    ambientCalm,
  );
  const ambientMoteScale = std.mix(
    1.0,
    std.mix(0.45, 0.30, slideDim),
    ambientCalm,
  );

  // Soft vertical edge wrap fade so motes never pop at top/bottom bounds.
  const wrapFade =
    std.smoothstep(0.0, 0.08, yNorm) * std.smoothstep(1.0, 0.90, yNorm);

  // Muted warm-ivory & pale-champagne dust (quiet, never saturated yellow).
  const darkMoteA = d.vec3f(0.96, 0.95, 0.89);
  const darkMoteB = d.vec3f(0.90, 0.84, 0.68);
  const lightMoteA = d.vec3f(0.44, 0.56, 0.62);
  const lightMoteB = d.vec3f(0.62, 0.56, 0.42);
  const moteColor = std.mix(
    std.mix(lightMoteB, lightMoteA, rTone),
    std.mix(darkMoteB, darkMoteA, rTone),
    isDark,
  );

  const alpha =
    mountFade *
    wrapFade *
    slideEdgeMask *
    ambientMoteScale *
    (0.22 + 0.32 * glint) *
    (0.40 + 0.60 * rDepth) *
    std.mix(0.46, 0.58, isDark);

  return {
    pos: d.vec4f(ndc.x, ndc.y, 0.0, 1.0),
    localPos: corner,
    color: moteColor,
    alpha,
    isStar: starFlag,
  };
});

const moteFragment = tgpu.fragmentFn({
  in: {
    localPos: d.vec2f,
    color: d.vec3f,
    alpha: d.f32,
    isStar: d.f32,
  },
  out: d.vec4f,
})(({ localPos, color, alpha, isStar }) => {
  'use gpu';
  const dist = std.length(localPos);
  if (dist >= 1.0) {
    return d.vec4f(0.0, 0.0, 0.0, 0.0);
  }
  const inv = 1.0 - dist;
  let shape = inv * inv * (2.4 - 1.4 * inv);

  if (isStar > 0.5) {
    const ax = std.abs(localPos.x);
    const ay = std.abs(localPos.y);
    const coreT = std.max(0.0, 1.0 - dist * 2.5);
    const core = coreT * coreT * 1.2;
    const rayH = std.max(0.0, 1.0 - ax) * std.exp(-ay * 14.0);
    const rayV = std.max(0.0, 1.0 - ay) * std.exp(-ax * 14.0);
    const glow = inv * inv * inv * 0.35;
    shape = std.min(1.0, core + (rayH + rayV) * inv + glow);
  }

  const outA = std.clamp(alpha * shape, 0.0, 1.0);
  return d.vec4f(color.x * outA, color.y * outA, color.z * outA, outA);
});

// ─── Scene Factory ────────────────────────────────────────────────────
export interface WelcomeCausticsSceneOptions {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly ctaCenterX: number;
  readonly ctaCenterY: number;
  readonly isDarkMode: boolean;
  readonly onFocusPullComplete?: () => void;
}

type CausticsMode = 'welcome' | 'pulling' | 'ambient';

type RippleSlot = {
  x: number;
  y: number;
  age: number;
  strength: number;
};

export async function createWelcomeCausticsScene(
  root: TgpuRoot,
  surface: targets.Surface,
  options: WelcomeCausticsSceneOptions,
) {
  let canvasWidth = options.canvasWidth;
  let canvasHeight = options.canvasHeight;
  let ctaCenterX = options.ctaCenterX;
  let ctaCenterY = options.ctaCenterY;
  let waveOriginX = options.ctaCenterX;
  let waveOriginY = options.ctaCenterY;
  let isDarkMode = options.isDarkMode;

  const layoutUniform = root.createUniform(LayoutUniform, {
    canvas: d.vec4f(canvasWidth, canvasHeight, isDarkMode ? 1 : 0, 0),
    anchors: d.vec4f(ctaCenterX, ctaCenterY, waveOriginX, waveOriginY),
  });

  const frameUniform = root.createUniform(FrameUniform, {
    motion: d.vec4f(0, 0, 0, 0),
    presence: d.vec4f(0, 0, 0, 0),
    ripple0: d.vec4f(0, 0, 99, 0),
    ripple1: d.vec4f(0, 0, 99, 0),
    ripple2: d.vec4f(0, 0, 99, 0),
    ripple3: d.vec4f(0, 0, 99, 0),
  });

  const bindGroup = root.createBindGroup(sharedLayout, {
    layout: layoutUniform,
    frame: frameUniform,
  });

  const causticsPipeline = root.createRenderPipeline({
    vertex: causticsVertex,
    fragment: causticsFragment,
    targets: {
      format: surface.format,
      blend: pipelines.blend.over,
    },
  });

  const motePipeline = root.createRenderPipeline({
    vertex: moteVertex,
    fragment: moteFragment,
    targets: {
      format: surface.format,
      blend: pipelines.blend.over,
    },
  });

  await pipelines.compile([causticsPipeline, motePipeline]);

  let mode: CausticsMode = 'welcome';
  let elapsedSec = 0;
  let flowTime = 0;
  let pullElapsed = 0;
  let pressed = false;
  let pressEnergy = 0;
  let slideDim = 0;
  let slideDimTarget = 0;
  let notifiedComplete = false;

  const ripples: RippleSlot[] = [
    { x: 0, y: 0, age: 99, strength: 0 },
    { x: 0, y: 0, age: 99, strength: 0 },
    { x: 0, y: 0, age: 99, strength: 0 },
    { x: 0, y: 0, age: 99, strength: 0 },
  ];
  let nextRippleIdx = 0;

  function writeLayout() {
    layoutUniform.write({
      canvas: d.vec4f(canvasWidth, canvasHeight, isDarkMode ? 1 : 0, 0),
      anchors: d.vec4f(ctaCenterX, ctaCenterY, waveOriginX, waveOriginY),
    });
  }

  function setPressed(nextPressed: boolean) {
    if (mode !== 'welcome') return;
    pressed = nextPressed;
  }

  function addRipple(x: number, y: number, strength = 0.85) {
    if (mode === 'ambient') return;
    ripples[nextRippleIdx] = { x, y, age: 0.001, strength };
    nextRippleIdx = (nextRippleIdx + 1) % ripples.length;
  }

  function beginFocusPull(originX?: number, originY?: number) {
    if (mode !== 'welcome') return;
    mode = 'pulling';
    pressed = false;
    pullElapsed = 0;
    waveOriginX = originX ?? ctaCenterX;
    waveOriginY = originY ?? ctaCenterY;
    writeLayout();
  }

  function setSlideProgress(progress: number) {
    slideDimTarget = Math.max(0, Math.min(1, progress));
  }

  function updateLayout(
    nextWidth: number,
    nextHeight: number,
    nextCtaX: number,
    nextCtaY: number,
    nextIsDark: boolean,
  ) {
    canvasWidth = nextWidth;
    canvasHeight = nextHeight;
    ctaCenterX = nextCtaX;
    ctaCenterY = nextCtaY;
    if (mode === 'welcome') {
      waveOriginX = nextCtaX;
      waveOriginY = nextCtaY;
    }
    isDarkMode = nextIsDark;
    writeLayout();
  }

  const clearValue = { r: 0, g: 0, b: 0, a: 0 };

  function frame(f: Frame) {
    const dt = Math.min(f.dt, 1 / 20);
    elapsedSec += dt;

    // Advance interactive ripples.
    for (let i = 0; i < ripples.length; i++) {
      if (ripples[i].strength > 0 && ripples[i].age < RIPPLE_LIFETIME_SEC) {
        ripples[i].age += dt;
      }
    }

    // Smooth press anticipation glow.
    const pressGoal = mode === 'welcome' && pressed ? 1 : 0;
    const pressRate = pressGoal > pressEnergy ? 14 : 7;
    pressEnergy += (pressGoal - pressEnergy) * (1 - Math.exp(-pressRate * dt));

    // Smoothly track horizontal pager dimming once in ambient slide mode.
    slideDim += (slideDimTarget - slideDim) * (1 - Math.exp(-8 * dt));

    // Gentle 750ms bloom on initial mount.
    const mountU = Math.min(1, elapsedSec / 0.75);
    const mountFade = 1 - (1 - mountU) * (1 - mountU);

    let focusPull = 0;
    let waveProgress = 0;
    let ambientCalm = 0;

    if (mode === 'pulling') {
      pullElapsed += dt;
      const pullU = Math.min(1, pullElapsed / FOCUS_PULL_DURATION_SEC);
      focusPull = 1 - Math.pow(1 - pullU, 3);
      ambientCalm = pullU * pullU * (3 - 2 * pullU);
      waveProgress = Math.min(1, pullElapsed / WAVE_DURATION_SEC);

      if (pullElapsed >= WAVE_DURATION_SEC) {
        mode = 'ambient';
        focusPull = 1;
        ambientCalm = 1;
        waveProgress = 1;
        if (!notifiedComplete) {
          notifiedComplete = true;
          options.onFocusPullComplete?.();
        }
      }
    } else if (mode === 'ambient') {
      focusPull = 1;
      ambientCalm = 1;
      waveProgress = 1;
    }

    flowTime += dt * (0.095 - ambientCalm * 0.025);

    frameUniform.write({
      motion: d.vec4f(elapsedSec, focusPull, waveProgress, pressEnergy),
      presence: d.vec4f(mountFade, ambientCalm, slideDim, flowTime),
      ripple0: d.vec4f(ripples[0].x, ripples[0].y, ripples[0].age, ripples[0].strength),
      ripple1: d.vec4f(ripples[1].x, ripples[1].y, ripples[1].age, ripples[1].strength),
      ripple2: d.vec4f(ripples[2].x, ripples[2].y, ripples[2].age, ripples[2].strength),
      ripple3: d.vec4f(ripples[3].x, ripples[3].y, ripples[3].age, ripples[3].strength),
    });

    const pass = f.encoder.beginRenderPass({
      colorAttachments: {
        view: surface.view(f),
        clearValue,
        loadOp: 'clear',
        storeOp: 'store',
      },
    });

    pass.setBindGroup(bindGroup);
    pass.setPipeline(causticsPipeline);
    pass.draw(6);

    pass.setPipeline(motePipeline);
    pass.draw(6, MOTE_COUNT);

    pass.end();
  }

  function destroy() {
    layoutUniform.buffer.destroy();
    frameUniform.buffer.destroy();
  }

  return {
    setPressed,
    addRipple,
    beginFocusPull,
    setSlideProgress,
    updateLayout,
    frame,
    destroy,
  };
}

export type WelcomeCausticsScene = Awaited<
  ReturnType<typeof createWelcomeCausticsScene>
>;
