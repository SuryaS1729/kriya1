// 100% GPU-driven interactive gold-dust particle reveal for "Partha-Sarathi",
// built on TypeGPU + @typegpu/kit.
//
// Starts suspended in continuous motion across the top half of the screen:
// dragging up pulls ~7,600 ultra-fine gold dust grains + 520 analytic 4-point
// star sparkles inward along swirling Bézier arcs. Releasing below the hybrid
// distance+velocity threshold springs them back into suspension; crossing it
// hands off release velocity into a critically-damped crystallization into
// the crisp painting, then invokes `onFormed`.
import type { Frame } from '@typegpu/kit/frames';
import * as images from '@typegpu/kit/images';
import * as pipelines from '@typegpu/kit/pipelines';
import type * as targets from '@typegpu/kit/targets';
import { randf } from '@typegpu/noise';
import { tgpu, d, std, type TgpuRoot } from 'typegpu';

const GRID_COLS = 112;
const GRID_ROWS = 68;
const DUST_COUNT = GRID_COLS * GRID_ROWS; // 7,616 ultra-fine grains
const SPARKLE_COUNT = 520;
const TWO_PI = 6.2831853;

// Spring tuning for gesture handoffs (100% inside the WebGPU frame loop):
// - Return spring: gentle ~500ms settle back into suspension (zeta ≈ 0.82).
// - Commit spring: critically damped (zeta = 1.0, zero overshoot) so even a
//   brisk flick sweeps into full crystallization gracefully over ~1.5–2.0s.
const RETURN_OMEGA = 8.8;
const RETURN_ZETA = 0.82;
const COMMIT_OMEGA = 2.65;
const FORMED_NOTIFY_PROGRESS = 0.88;
const SHEEN_DELAY_SEC = 0.18;
const SHEEN_DURATION_SEC = 1.95;

// Unit quad corners in [-1, 1]^2 (two CCW triangles).
const QUAD_CORNERS = tgpu.const(d.arrayOf(d.vec2f, 6), [
  d.vec2f(-1, -1),
  d.vec2f(1, -1),
  d.vec2f(1, 1),
  d.vec2f(-1, -1),
  d.vec2f(1, 1),
  d.vec2f(-1, 1),
]);

// Unit UV corners in [0, 1]^2 for the painting quad.
const QUAD_UVS = tgpu.const(d.arrayOf(d.vec2f, 6), [
  d.vec2f(0, 0),
  d.vec2f(1, 0),
  d.vec2f(1, 1),
  d.vec2f(0, 0),
  d.vec2f(1, 1),
  d.vec2f(0, 1),
]);

const LayoutUniform = d.struct({
  canvasSize: d.vec2f, // (width, height) in logical points
  fitOrigin: d.vec2f, // (fitX, fitY) in logical points
  fitSize: d.vec2f, // (fitW, fitH) in logical points
  params: d.vec4f, // (topHalfHeight, borderRadius, finalOpacity, isDarkMode)
});

const FrameUniform = d.struct({
  // (progress in -0.15..1.0, imageOpacity, dustOpacity, sparkleOpacity)
  state: d.vec4f,
  // (elapsedSec continuous clock, sheenProgress in 0..1, 0, 0)
  clock: d.vec4f,
});

const sharedLayout = tgpu.bindGroupLayout({
  layout: { uniform: LayoutUniform },
  frame: { uniform: FrameUniform },
  painting: { texture: d.texture2d(d.f32) },
  smp: { sampler: 'filtering' },
});

// Converts logical points (origin top-left, +y down) into WebGPU NDC.
const toNdc = tgpu.fn(
  [d.vec2f, d.vec2f],
  d.vec2f,
)((pos, canvasSize) => {
  'use gpu';
  const nx = (pos.x / canvasSize.x) * 2.0 - 1.0;
  const ny = 1.0 - (pos.y / canvasSize.y) * 2.0;
  return d.vec2f(nx, ny);
});

// Signed distance to a centered rounded box (negative inside, positive outside).
const sdRoundedBox = tgpu.fn(
  [d.vec2f, d.vec2f, d.f32],
  d.f32,
)((p, halfExtents, radius) => {
  'use gpu';
  const r = std.min(radius, std.min(halfExtents.x, halfExtents.y));
  const q = std.sub(std.abs(p), std.sub(halfExtents, d.vec2f(r, r)));
  const outside = std.length(std.max(q, d.vec2f(0.0, 0.0)));
  const inside = std.min(std.max(q.x, q.y), 0.0);
  return outside + inside - r;
});

// ─── Pipeline 1: Crisp Rounded Painting Quad ─────────────────────────
const paintingVertex = tgpu.vertexFn({
  in: { vid: d.builtin.vertexIndex },
  out: { pos: d.builtin.position, uv: d.vec2f },
})(({ vid }) => {
  'use gpu';
  const uv = QUAD_UVS.$[vid];
  const origin = sharedLayout.$.layout.fitOrigin;
  const size = sharedLayout.$.layout.fitSize;
  const canvasSize = sharedLayout.$.layout.canvasSize;
  const px = std.add(origin, std.mul(uv, size));
  const ndc = toNdc(px, canvasSize);
  return { pos: d.vec4f(ndc.x, ndc.y, 0.0, 1.0), uv };
});

const paintingFragment = tgpu.fragmentFn({
  in: { uv: d.vec2f },
  out: d.vec4f,
})(({ uv }) => {
  'use gpu';
  const size = sharedLayout.$.layout.fitSize;
  const radius = sharedLayout.$.layout.params.y;
  const isDark = sharedLayout.$.layout.params.w;
  const imageOpacity = sharedLayout.$.frame.state.y;
  const sheenT = sharedLayout.$.frame.clock.y;
  const tex = std.textureSample(sharedLayout.$.painting, sharedLayout.$.smp, uv);

  let rgb = d.vec3f(tex.x, tex.y, tex.z);

  // Pristine diagonal light sheen sweeping once across the painting after formation.
  if (sheenT > 0.0 && sheenT < 1.0) {
    // Smooth ease-in-out glide across the diagonal (top-left -> bottom-right).
    const eased = sheenT * sheenT * (3.0 - 2.0 * sheenT);
    const sweepCenter = std.mix(-0.32, 1.38, eased);
    const diag = uv.x * 0.78 + uv.y * 0.28;
    const delta = diag - sweepCenter;

    // Slender warm-ivory veil + crisp razor-thin specular highlight ridge.
    const broad = std.exp(-(delta * delta) / 0.0065) * 0.14;
    const ridgeDelta = delta - 0.015;
    const ridge = std.exp(-(ridgeDelta * ridgeDelta) / 0.00075) * 0.34;

    // Fade gently at entry & exit so the beam never pops.
    const envelope =
      std.smoothstep(0.0, 0.14, sheenT) * std.smoothstep(1.0, 0.82, sheenT);

    // Preserve deep shadow richness while making midtones & gold highlights gleam.
    const luma = 0.2126 * rgb.x + 0.7152 * rgb.y + 0.0722 * rgb.z;
    const sheenStrength = (broad + ridge) * envelope * (0.62 + 0.58 * luma);
    const sheenTint = std.mix(
      d.vec3f(1.0, 0.99, 0.95),
      d.vec3f(1.0, 0.96, 0.86),
      isDark,
    );
    const boost = std.mix(1.15, 1.0, isDark);

    rgb = std.min(
      d.vec3f(1.0, 1.0, 1.0),
      std.add(rgb, std.mul(sheenTint, sheenStrength * boost)),
    );
  }

  const localPx = std.sub(std.mul(uv, size), std.mul(size, 0.5));
  const dist = sdRoundedBox(localPx, std.mul(size, 0.5), radius);
  const edgeMask = std.smoothstep(0.75, -0.75, dist);
  const alpha = tex.w * edgeMask * imageOpacity;

  return d.vec4f(rgb.x * alpha, rgb.y * alpha, rgb.z * alpha, alpha);
});

// ─── Pipeline 2: 7,616 Ultra-Fine Gold Dust Grains ───────────────────
const dustVertex = tgpu.vertexFn({
  in: { vid: d.builtin.vertexIndex, iid: d.builtin.instanceIndex },
  out: {
    pos: d.builtin.position,
    localPos: d.vec2f,
    color: d.vec3f,
    alpha: d.f32,
  },
})(({ vid, iid }) => {
  'use gpu';
  const idxF = d.f32(iid);
  const colsF = d.f32(GRID_COLS);
  const rowsF = d.f32(GRID_ROWS);
  const rowF = std.floor(idxF / colsF);
  const colF = idxF - rowF * colsF;

  const canvasSize = sharedLayout.$.layout.canvasSize;
  const fitOrigin = sharedLayout.$.layout.fitOrigin;
  const fitSize = sharedLayout.$.layout.fitSize;
  const borderRadius = sharedLayout.$.layout.params.y;
  const isDark = sharedLayout.$.layout.params.w;

  const rawT = sharedLayout.$.frame.state.x;
  const t = std.clamp(rawT, 0.0, 1.0);
  const pullBack = std.max(0.0, -rawT);
  const dustOpacity = sharedLayout.$.frame.state.z;
  const timeSec = sharedLayout.$.frame.clock.x;

  // Deterministic per-grain randomness on the GPU.
  randf.seed2(d.vec2f(colF * 1.13 + 3.7, rowF * 1.71 + 11.3));
  const rJitterX = randf.sample();
  const rJitterY = randf.sample();
  const rMode = randf.sample();
  const rStartA = randf.sample();
  const rStartB = randf.sample();
  const rArcMag = randf.sample();
  const rArcFlip = randf.sample();
  const rArcLift = randf.sample();
  const rDelay = randf.sample();
  const rSpan = randf.sample();
  const rDepth = randf.sample();
  const rPhase = randf.sample();
  const rDrift = randf.sample();
  const rGoldTone = randf.sample();
  const rFreq = randf.sample();

  const cellW = fitSize.x / colsF;
  const cellH = fitSize.y / rowsF;
  const uCoord = (colF + 0.5 + (rJitterX - 0.5) * 0.55) / colsF;
  const vCoord = (rowF + 0.5 + (rJitterY - 0.5) * 0.55) / rowsF;
  const uv = d.vec2f(std.clamp(uCoord, 0.002, 0.998), std.clamp(vCoord, 0.002, 0.998));

  const tx = fitOrigin.x + uv.x * fitSize.x;
  const ty = fitOrigin.y + uv.y * fitSize.y;

  // Cull grains outside the painting's rounded corners (clip outside NDC z).
  const halfFit = std.mul(fitSize, 0.5);
  const center = std.add(fitOrigin, halfFit);
  const relTarget = d.vec2f(tx - center.x, ty - center.y);
  const cornerDist = sdRoundedBox(relTarget, halfFit, borderRadius);
  if (cornerDist > 0.0) {
    return {
      pos: d.vec4f(0.0, 0.0, 2.0, 1.0),
      localPos: d.vec2f(0.0, 0.0),
      color: d.vec3f(0.0, 0.0, 0.0),
      alpha: 0.0,
    };
  }

  // Sample exact painting pixel directly on the GPU.
  const texSample = std.textureSampleLevel(
    sharedLayout.$.painting,
    sharedLayout.$.smp,
    uv,
    0,
  );

  // Scatter suspended starting positions:
  // - 0%..50%: lush, even gold dust + painting halo (exact earlier top-half density)
  // - 50%..70%: continuous spillover tail (triangular PDF: matches top-half density
  //   at 50% with zero seam, thins steadily to 0% density at 70%).
  const halfY = canvasSize.y * 0.50;
  const spillEndY = canvasSize.y * 0.70;
  let sx = d.f32(0);
  let sy = d.f32(0);
  if (rMode < 0.62) {
    sx = -8.0 + rStartA * (canvasSize.x + 16.0);
    sy = 6.0 + std.pow(rStartB, 0.92) * (halfY - 6.0);
  } else if (rMode < 0.84) {
    const ang = rStartA * TWO_PI;
    const spread = (0.28 + rStartB * 0.95) * std.max(fitSize.x * 0.55, halfY * 0.86);
    sx = std.clamp(center.x + std.cos(ang) * spread, -12.0, canvasSize.x + 12.0);
    sy = std.clamp(center.y + std.sin(ang) * spread * 0.74 - 20.0, 6.0, halfY + canvasSize.y * 0.05);
  } else {
    const spillU = 1.0 - std.sqrt(std.max(0.0, 1.0 - rStartB));
    sx = -8.0 + rStartA * (canvasSize.x + 16.0);
    sy = halfY + spillU * (spillEndY - halfY);
  }

  // Pulling slightly downward softly breathes the suspended cloud outward.
  const outX = sx - center.x;
  const outY = sy - center.y;
  const outLen = std.max(std.sqrt(outX * outX + outY * outY), 1.0);
  const expandPx = pullBack * 54.0 * (0.45 + rDepth * 0.85);
  sx = sx + (outX / outLen) * expandPx;
  sy = sy + (outY / outLen) * expandPx + pullBack * 18.0;

  // Gentle inward swirl quadratic Bézier control point.
  const vx = tx - sx;
  const vy = ty - sy;
  const dist = std.max(std.sqrt(vx * vx + vy * vy), 1.0);
  const nx = -vy / dist;
  const ny = vx / dist;
  const baseSign = std.select(d.f32(-1), d.f32(1), sx < center.x);
  const swirlSign = std.select(-baseSign, baseSign, rArcFlip < 0.78);
  const arcOffset = dist * (0.14 + rArcMag * 0.24) * swirlSign;
  const cx = (sx + tx) * 0.5 + nx * arcOffset;
  const cy = (sy + ty) * 0.5 + ny * arcOffset - (8.0 + rArcLift * 20.0);

  // Center-first radial emergence + organic stagger.
  // Begins responding immediately at t > 0 so the user feels 1:1 pull from the first pixel.
  const maxCenterDist = std.max(std.length(halfFit), 1.0);
  const rNorm = std.length(relTarget) / maxCenterDist;
  const delay = rNorm * 0.16 + rDelay * 0.14;
  const span = 0.48 + rSpan * 0.14;
  const u = std.clamp((t - delay) / span, 0.0, 1.0);

  // Smooth liftoff out of suspension + long silky deceleration into exact pixel.
  const g = u * (1.6 - 0.6 * u);
  const p = g * g * (3.0 - 2.0 * g);
  const inv = 1.0 - p;

  // Continuous weightless drift driven by `timeSec`, damping smoothly to 0 on arrival.
  const phase = rPhase * TWO_PI;
  const driftAmp = 4.5 + rDrift * 9.5;
  const driftScale = inv * inv;
  const driftAngle = phase + timeSec * 0.75;
  const startX = sx + std.sin(driftAngle) * driftAmp * driftScale;
  const startY = sy + std.cos(driftAngle * 0.83) * driftAmp * 0.72 * driftScale;

  const px = inv * inv * startX + 2.0 * inv * p * cx + p * p * tx;
  const py = inv * inv * startY + 2.0 * inv * p * cy + p * p * ty;

  // Continuous twinkling micro-glints while suspended & swirling.
  const tw = std.max(0.0, std.sin(phase * 1.9 + timeSec * (2.6 + rFreq * 3.4)));
  const tw2 = tw * tw;
  const glint = tw2 * tw2;

  // Ultra-fine dust grain size in flight (0.55–1.55pt), expanding right near landing.
  const startR = 0.55 + rDepth * rDepth * rDepth * 1.15;
  const targetR = std.max(cellW, cellH) * 0.95;
  const p3 = p * p * p;
  const radius = (startR + (targetR - startR) * p3) * (1.0 + 0.55 * glint * inv);

  // Dynamic GPU color alchemy: gleaming gold dust while suspended -> true painting pigment on arrival.
  const darkGoldA = d.vec3f(1.0, 0.94, 0.72);
  const darkGoldB = d.vec3f(0.95, 0.75, 0.30);
  const lightGoldA = d.vec3f(0.94, 0.73, 0.22);
  const lightGoldB = d.vec3f(0.76, 0.52, 0.14);
  const goldDark = std.mix(darkGoldB, darkGoldA, rGoldTone);
  const goldLight = std.mix(lightGoldB, lightGoldA, rGoldTone);
  const goldTint = std.mix(goldLight, goldDark, isDark);

  const luma = 0.2126 * texSample.x + 0.7152 * texSample.y + 0.0722 * texSample.z;
  const goldInFlight = std.mul(goldTint, 0.72 + luma * 0.45);
  const paintColor = d.vec3f(texSample.x, texSample.y, texSample.z);

  const goldWeight = std.mix(0.88, 0.08, p * p);
  let finalColor = std.mix(paintColor, goldInFlight, goldWeight);
  const flashColor = std.mix(d.vec3f(1.0, 0.88, 0.45), d.vec3f(1.0, 0.98, 0.88), isDark);
  finalColor = std.mix(finalColor, flashColor, glint * 0.65 * inv);

  const corner = QUAD_CORNERS.$[vid];
  const worldPos = d.vec2f(px + corner.x * radius, py + corner.y * radius);
  const ndc = toNdc(worldPos, canvasSize);

  const lowerFade = 1.0 - std.smoothstep(halfY + canvasSize.y * 0.02, spillEndY, sy) * 0.9 * inv;
  const grainAlpha = dustOpacity * texSample.w * (0.78 + 0.22 * glint * inv) * lowerFade;

  return {
    pos: d.vec4f(ndc.x, ndc.y, 0.0, 1.0),
    localPos: corner,
    color: finalColor,
    alpha: grainAlpha,
  };
});

const dustFragment = tgpu.fragmentFn({
  in: { localPos: d.vec2f, color: d.vec3f, alpha: d.f32 },
  out: d.vec4f,
})(({ localPos, color, alpha }) => {
  'use gpu';
  const dist = std.length(localPos);
  if (dist >= 1.0) {
    return d.vec4f(0.0, 0.0, 0.0, 0.0);
  }
  const inv = 1.0 - dist;
  const profile = std.min(1.0, inv * inv * (2.5 - 1.5 * inv));
  const outA = alpha * profile;
  return d.vec4f(color.x * outA, color.y * outA, color.z * outA, outA);
});

// ─── Pipeline 3: 520 Crystalline 4-Point Gold Star Sparkles ──────────
const sparkleVertex = tgpu.vertexFn({
  in: { vid: d.builtin.vertexIndex, iid: d.builtin.instanceIndex },
  out: {
    pos: d.builtin.position,
    localPos: d.vec2f,
    color: d.vec3f,
    alpha: d.f32,
  },
})(({ vid, iid }) => {
  'use gpu';
  const idxF = d.f32(iid);
  const canvasSize = sharedLayout.$.layout.canvasSize;
  const fitOrigin = sharedLayout.$.layout.fitOrigin;
  const fitSize = sharedLayout.$.layout.fitSize;
  const isDark = sharedLayout.$.layout.params.w;

  const rawT = sharedLayout.$.frame.state.x;
  const t = std.clamp(rawT, 0.0, 1.0);
  const pullBack = std.max(0.0, -rawT);
  const sparkleOpacity = sharedLayout.$.frame.state.w;
  const timeSec = sharedLayout.$.frame.clock.x;

  randf.seed2(d.vec2f(idxF * 2.17 + 19.3, idxF * 0.73 + 83.1));
  const rU = randf.sample();
  const rV = randf.sample();
  const rStartX = randf.sample();
  const rStartY = randf.sample();
  const rArcMag = randf.sample();
  const rArcFlip = randf.sample();
  const rArcLift = randf.sample();
  const rDelay = randf.sample();
  const rSpan = randf.sample();
  const rSize = randf.sample();
  const rPhase = randf.sample();
  const rDrift = randf.sample();
  const rFreq = randf.sample();
  const rTone = randf.sample();

  const uv = d.vec2f(0.04 + rU * 0.92, 0.04 + rV * 0.92);
  const tx = fitOrigin.x + uv.x * fitSize.x;
  const ty = fitOrigin.y + uv.y * fitSize.y;

  const texSample = std.textureSampleLevel(
    sharedLayout.$.painting,
    sharedLayout.$.smp,
    uv,
    0,
  );
  const luma = 0.2126 * texSample.x + 0.7152 * texSample.y + 0.0722 * texSample.z;

  const halfFit = std.mul(fitSize, 0.5);
  const center = std.add(fitOrigin, halfFit);
  const halfY = canvasSize.y * 0.50;
  const spillEndY = canvasSize.y * 0.70;

  let sx = -6.0 + rStartX * (canvasSize.x + 12.0);
  let sy = d.f32(0);
  if (rStartY < 0.84) {
    const topR = rStartY / 0.84;
    sy = 6.0 + std.pow(topR, 0.88) * (halfY - 6.0);
  } else {
    const spillR = (rStartY - 0.84) / 0.16;
    const spillU = 1.0 - std.sqrt(std.max(0.0, 1.0 - spillR));
    sy = halfY + spillU * (spillEndY - halfY);
  }

  const outX = sx - center.x;
  const outY = sy - center.y;
  const outLen = std.max(std.sqrt(outX * outX + outY * outY), 1.0);
  const expandPx = pullBack * 64.0 * (0.5 + rSize * 0.7);
  sx = sx + (outX / outLen) * expandPx;
  sy = sy + (outY / outLen) * expandPx + pullBack * 20.0;

  const vx = tx - sx;
  const vy = ty - sy;
  const dist = std.max(std.sqrt(vx * vx + vy * vy), 1.0);
  const nx = -vy / dist;
  const ny = vx / dist;
  const baseSign = std.select(d.f32(-1), d.f32(1), sx < center.x);
  const swirlSign = std.select(-baseSign, baseSign, rArcFlip < 0.8);
  const arcOffset = dist * (0.16 + rArcMag * 0.26) * swirlSign;
  const cx = (sx + tx) * 0.5 + nx * arcOffset;
  const cy = (sy + ty) * 0.5 + ny * arcOffset - (10.0 + rArcLift * 22.0);

  const maxCenterDist = std.max(std.length(halfFit), 1.0);
  const rNorm = std.length(d.vec2f(tx - center.x, ty - center.y)) / maxCenterDist;
  const delay = rNorm * 0.16 + rDelay * 0.15;
  const span = 0.48 + rSpan * 0.16;
  const u = std.clamp((t - delay) / span, 0.0, 1.0);

  const g = u * (1.55 - 0.55 * u);
  const p = g * g * (3.0 - 2.0 * g);
  const inv = 1.0 - p;

  const phase = rPhase * TWO_PI;
  const driftAmp = 6.0 + rDrift * 11.0;
  const driftScale = inv * inv;
  const driftAngle = phase + timeSec * 0.9;
  const startX = sx + std.sin(driftAngle) * driftAmp * driftScale;
  const startY = sy + std.cos(driftAngle * 0.79) * driftAmp * 0.75 * driftScale;

  const px = inv * inv * startX + 2.0 * inv * p * cx + p * p * tx;
  const py = inv * inv * startY + 2.0 * inv * p * cy + p * p * ty;

  // Continuous staccato s^6 specular flash while suspended & swirling.
  const freq = 2.8 + rFreq * 4.2;
  const s = std.max(0.0, std.sin(phase + timeSec * freq));
  const s2 = s * s;
  const flash = s2 * s2 * s2;

  const baseR = 1.2 + rSize * 2.1;
  const radius = baseR * (0.35 + 2.6 * flash);

  const rot = phase + timeSec * 0.45;
  const cosR = std.cos(rot);
  const sinR = std.sin(rot);
  const corner = QUAD_CORNERS.$[vid];
  const rx = (corner.x * cosR - corner.y * sinR) * radius;
  const ry = (corner.x * sinR + corner.y * cosR) * radius;
  const ndc = toNdc(d.vec2f(px + rx, py + ry), canvasSize);

  const darkSpark = std.mix(d.vec3f(1.0, 0.84, 0.42), d.vec3f(1.0, 0.98, 0.88), rTone);
  const lightSpark = std.mix(d.vec3f(0.84, 0.58, 0.14), d.vec3f(1.0, 0.84, 0.34), rTone);
  const color = std.mix(lightSpark, darkSpark, isDark);

  const lowerFade = 1.0 - std.smoothstep(halfY + canvasSize.y * 0.02, spillEndY, sy) * 0.9 * inv;
  const sparkAlpha = sparkleOpacity * (0.32 + 0.68 * flash) * (0.65 + 0.35 * luma) * lowerFade;

  return {
    pos: d.vec4f(ndc.x, ndc.y, 0.0, 1.0),
    localPos: corner,
    color,
    alpha: sparkAlpha,
  };
});

// Analytic Retina-sharp 4-point diffraction star sparkle.
const sparkleFragment = tgpu.fragmentFn({
  in: { localPos: d.vec2f, color: d.vec3f, alpha: d.f32 },
  out: d.vec4f,
})(({ localPos, color, alpha }) => {
  'use gpu';
  const dist = std.length(localPos);
  if (dist >= 1.0) {
    return d.vec4f(0.0, 0.0, 0.0, 0.0);
  }
  const edgeMask = 1.0 - dist;
  const ax = std.abs(localPos.x);
  const ay = std.abs(localPos.y);

  const coreT = std.max(0.0, 1.0 - dist * 2.6);
  const core = coreT * coreT * 1.25;
  const rayH = std.max(0.0, 1.0 - ax) * std.exp(-ay * 15.0);
  const rayV = std.max(0.0, 1.0 - ay) * std.exp(-ax * 15.0);
  const diag =
    std.max(0.0, 1.0 - dist * 1.9) *
    0.24 *
    (std.exp(-std.abs(localPos.x - localPos.y) * 13.0) +
      std.exp(-std.abs(localPos.x + localPos.y) * 13.0));
  const glowT = std.max(0.0, 1.0 - dist * 1.35);
  const glow = glowT * glowT * glowT * 0.4;

  const shape = std.min(1.0, core + (rayH + rayV) * edgeMask + diag + glow);
  const outA = std.clamp(alpha * shape, 0.0, 1.0);
  return d.vec4f(color.x * outA, color.y * outA, color.z * outA, outA);
});

// ─── Scene Factory ────────────────────────────────────────────────────
export interface ParticleRevealRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ParticleRevealSceneOptions {
  readonly picture: images.Picture;
  readonly targetRect: ParticleRevealRect;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly topHalfHeight: number;
  readonly borderRadius: number;
  readonly finalOpacity: number;
  readonly isDarkMode: boolean;
  readonly onFormed?: () => void;
  readonly onSettled?: () => void;
}

type RevealMode = 'suspended' | 'dragging' | 'returning' | 'committing' | 'formed';

function computeContainRect(
  imgW: number,
  imgH: number,
  slot: ParticleRevealRect,
): ParticleRevealRect {
  if (imgW <= 0 || imgH <= 0 || slot.width <= 0 || slot.height <= 0) {
    return slot;
  }
  const scale = Math.min(slot.width / imgW, slot.height / imgH);
  const width = imgW * scale;
  const height = imgH * scale;
  return {
    x: slot.x + (slot.width - width) * 0.5,
    y: slot.y + (slot.height - height) * 0.5,
    width,
    height,
  };
}

export async function createParticleRevealScene(
  root: TgpuRoot,
  surface: targets.Surface,
  options: ParticleRevealSceneOptions,
) {
  const paintingTex = images.create(root, options.picture, {
    color: 'linear',
    mips: false,
  });
  const linearSampler = images.sampler(root, {
    wrap: 'clamp-to-edge',
    filter: 'linear',
  });

  const [imgW, imgH] = paintingTex.props.size;
  const fit = computeContainRect(imgW, imgH, options.targetRect);

  const layoutUniform = root.createUniform(LayoutUniform, {
    canvasSize: d.vec2f(options.canvasWidth, options.canvasHeight),
    fitOrigin: d.vec2f(fit.x, fit.y),
    fitSize: d.vec2f(fit.width, fit.height),
    params: d.vec4f(
      options.topHalfHeight,
      options.borderRadius,
      options.finalOpacity,
      options.isDarkMode ? 1 : 0,
    ),
  });

  const frameUniform = root.createUniform(FrameUniform, {
    state: d.vec4f(0, 0, 0, 0),
    clock: d.vec4f(0, 0, 0, 0),
  });

  const bindGroup = root.createBindGroup(sharedLayout, {
    layout: layoutUniform,
    frame: frameUniform,
    painting: paintingTex,
    smp: linearSampler,
  });

  const paintingPipeline = root.createRenderPipeline({
    vertex: paintingVertex,
    fragment: paintingFragment,
    targets: {
      format: surface.format,
      blend: pipelines.blend.over,
    },
  });

  const dustPipeline = root.createRenderPipeline({
    vertex: dustVertex,
    fragment: dustFragment,
    targets: {
      format: surface.format,
      blend: pipelines.blend.over,
    },
  });

  const sparklePipeline = root.createRenderPipeline({
    vertex: sparkleVertex,
    fragment: sparkleFragment,
    targets: {
      format: surface.format,
      blend: options.isDarkMode ? pipelines.blend.add : pipelines.blend.over,
    },
  });

  await pipelines.compile([paintingPipeline, dustPipeline, sparklePipeline]);

  const finalOpacity = options.finalOpacity;
  let mode: RevealMode = 'suspended';
  let progress = 0;
  let velocity = 0;
  let targetProgress = 0;
  let elapsedSec = 0;
  let notifiedFormed = false;
  let notifiedSettled = false;
  let sheenClock = -1; // < 0 until formation triggers the pristine sheen sweep

  function beginDrag() {
    if (mode === 'committing' || mode === 'formed') return;
    mode = 'dragging';
    targetProgress = progress;
    velocity = 0;
  }

  function updateDrag(nextTarget: number) {
    if (mode !== 'dragging') return;
    targetProgress = nextTarget;
  }

  function endDrag(releaseVelocity: number, shouldCommit: boolean) {
    if (mode !== 'dragging') return;
    if (shouldCommit) {
      mode = 'committing';
      // Preserve finger flick energy while capping extreme fling speeds so the
      // golden coalescence remains visible and unhurried.
      velocity = Math.min(1.45, Math.max(0.28, releaseVelocity));
    } else {
      mode = 'returning';
      velocity = Math.min(2.0, Math.max(-2.5, releaseVelocity));
    }
  }

  function commit() {
    if (mode === 'committing' || mode === 'formed') return;
    mode = 'committing';
    velocity = Math.max(0.35, velocity);
  }

  function updateLayout(
    nextRect: ParticleRevealRect,
    canvasWidth: number,
    canvasHeight: number,
    topHalfHeight: number,
    isDarkMode: boolean,
  ) {
    const nextFit = computeContainRect(imgW, imgH, nextRect);
    layoutUniform.write({
      canvasSize: d.vec2f(canvasWidth, canvasHeight),
      fitOrigin: d.vec2f(nextFit.x, nextFit.y),
      fitSize: d.vec2f(nextFit.width, nextFit.height),
      params: d.vec4f(
        topHalfHeight,
        options.borderRadius,
        finalOpacity,
        isDarkMode ? 1 : 0,
      ),
    });
  }

  function stepSpring(dt: number, goal: number, omega: number, zeta: number) {
    // 2-step semi-implicit Euler keeps spring integration rock-solid even at 30fps.
    const subDt = dt * 0.5;
    const k = omega * omega;
    const c = 2 * zeta * omega;
    for (let s = 0; s < 2; s++) {
      const accel = k * (goal - progress) - c * velocity;
      velocity += accel * subDt;
      progress += velocity * subDt;
    }
  }

  const clearValue = { r: 0, g: 0, b: 0, a: 0 };

  function frame(f: Frame) {
    const dt = Math.min(f.dt, 1 / 20);
    elapsedSec += dt;

    if (mode === 'dragging') {
      // Ultra-tight 35ms exponential follow eliminates touch jitter while staying glued to finger.
      const follow = 1 - Math.exp(-28 * dt);
      const next = progress + (targetProgress - progress) * follow;
      velocity = dt > 0.0001 ? (next - progress) / dt : 0;
      progress = next;
    } else if (mode === 'returning') {
      stepSpring(dt, 0, RETURN_OMEGA, RETURN_ZETA);
      if (Math.abs(progress) < 0.001 && Math.abs(velocity) < 0.005) {
        progress = 0;
        velocity = 0;
        mode = 'suspended';
      }
    } else if (mode === 'committing') {
      stepSpring(dt, 1, COMMIT_OMEGA, 1.0);
      if (progress > 1) {
        progress = 1;
        velocity = 0;
      }
      if (!notifiedFormed && progress >= FORMED_NOTIFY_PROGRESS) {
        notifiedFormed = true;
        sheenClock = 0;
        options.onFormed?.();
      }
      if (1 - progress < 0.002 && Math.abs(velocity) < 0.004) {
        progress = 1;
        velocity = 0;
        mode = 'formed';
        if (!notifiedFormed) {
          notifiedFormed = true;
          sheenClock = 0;
          options.onFormed?.();
        }
      }
    }

    let sheenProgress = 0;
    if (sheenClock >= 0) {
      sheenClock += dt;
      const activeTime = sheenClock - SHEEN_DELAY_SEC;
      if (activeTime > 0 && activeTime < SHEEN_DURATION_SEC) {
        sheenProgress = activeTime / SHEEN_DURATION_SEC;
      } else if (activeTime >= SHEEN_DURATION_SEC) {
        sheenProgress = 1;
      }
    }

    const t = Math.max(0, Math.min(1, progress));

    // Gentle mount fade-in of the suspended gold dust over the first 500ms.
    const mountU = Math.min(1, elapsedSec / 0.5);
    const mountFade = 1 - (1 - mountU) * (1 - mountU);

    // Crisp painting resolves smoothly as the committed particles lock in [0.56, 0.90].
    let imageOpacity = 0;
    if (t >= 0.90) {
      imageOpacity = finalOpacity;
    } else if (t > 0.56) {
      const u = (t - 0.56) / 0.34;
      imageOpacity = u * u * (3 - 2 * u) * finalOpacity;
    }

    // Fine gold dust holds at full brilliance while suspended/scrubbing, then dissolves [0.72, 0.95].
    let dustOpacity = mountFade;
    if (t >= 0.95) {
      dustOpacity = 0;
    } else if (t > 0.72) {
      const u = (t - 0.72) / 0.23;
      dustOpacity = mountFade * (1 - u * u * (3 - 2 * u));
    }

    // Star sparkles linger slightly longer [0.70, 0.99] for a golden afterglow.
    let sparkleOpacity = mountFade;
    if (t >= 0.99) {
      sparkleOpacity = 0;
    } else if (t > 0.70) {
      const u = (t - 0.70) / 0.29;
      sparkleOpacity = mountFade * (1 - u * u * (3 - 2 * u));
    }

    frameUniform.write({
      state: d.vec4f(progress, imageOpacity, dustOpacity, sparkleOpacity),
      clock: d.vec4f(elapsedSec, sheenProgress, 0, 0),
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

    if (imageOpacity > 0.001) {
      pass.setPipeline(paintingPipeline);
      pass.draw(6);
    }
    if (dustOpacity > 0.001) {
      pass.setPipeline(dustPipeline);
      pass.draw(6, DUST_COUNT);
    }
    if (sparkleOpacity > 0.001) {
      pass.setPipeline(sparklePipeline);
      pass.draw(6, SPARKLE_COUNT);
    }

    pass.end();

    // Once the painting has fully formed and the sheen sweep has completed,
    // nothing in the scene changes anymore — let the host pause rendering.
    if (
      !notifiedSettled &&
      mode === 'formed' &&
      sheenProgress >= 1 &&
      dustOpacity <= 0 &&
      sparkleOpacity <= 0
    ) {
      notifiedSettled = true;
      options.onSettled?.();
    }
  }

  function destroy() {
    paintingTex.destroy();
    layoutUniform.buffer.destroy();
    frameUniform.buffer.destroy();
  }

  return {
    beginDrag,
    updateDrag,
    endDrag,
    commit,
    updateLayout,
    frame,
    destroy,
  };
}

export type ParticleRevealScene = Awaited<
  ReturnType<typeof createParticleRevealScene>
>;
