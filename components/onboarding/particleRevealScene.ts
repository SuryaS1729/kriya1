// 100% GPU-driven gold-dust particle reveal for "Partha-Sarathi", built on
// TypeGPU + @typegpu/kit. Runs ~7,600 fine gold dust grains + 520 analytic
// 4-point star sparkles in a single WebGPU render pass with zero per-particle
// CPU work (only a 16-byte frame uniform written each frame).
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
  // (t in 0..1, imageOpacity, dustOpacity, sparkleOpacity)
  state: d.vec4f,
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
  const imageOpacity = sharedLayout.$.frame.state.y;
  const tex = std.textureSample(sharedLayout.$.painting, sharedLayout.$.smp, uv);

  const localPx = std.sub(std.mul(uv, size), std.mul(size, 0.5));
  const dist = sdRoundedBox(localPx, std.mul(size, 0.5), radius);
  const edgeMask = std.smoothstep(0.75, -0.75, dist);
  const alpha = tex.w * edgeMask * imageOpacity;

  return d.vec4f(tex.x * alpha, tex.y * alpha, tex.z * alpha, alpha);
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
  const topHalfHeight = sharedLayout.$.layout.params.x;
  const borderRadius = sharedLayout.$.layout.params.y;
  const isDark = sharedLayout.$.layout.params.w;

  const t = sharedLayout.$.frame.state.x;
  const dustOpacity = sharedLayout.$.frame.state.z;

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

  // Sample exact painting pixel directly on the GPU!
  const texSample = std.textureSampleLevel(
    sharedLayout.$.painting,
    sharedLayout.$.smp,
    uv,
    0,
  );

  // Scatter suspended starting positions across the entire top half of the screen.
  const scatterMaxY = std.max(topHalfHeight, fitOrigin.y + fitSize.y + 24.0);
  let sx = d.f32(0);
  let sy = d.f32(0);
  if (rMode < 0.76) {
    sx = -8.0 + rStartA * (canvasSize.x + 16.0);
    sy = 6.0 + std.pow(rStartB, 0.9) * (scatterMaxY - 6.0);
  } else {
    const ang = rStartA * TWO_PI;
    const spread = (0.28 + rStartB * 0.98) * std.max(fitSize.x * 0.55, topHalfHeight * 0.48);
    sx = std.clamp(center.x + std.cos(ang) * spread, -12.0, canvasSize.x + 12.0);
    sy = std.clamp(center.y + std.sin(ang) * spread * 0.75 - 24.0, 6.0, scatterMaxY);
  }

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
  const maxCenterDist = std.max(std.length(halfFit), 1.0);
  const rNorm = std.length(relTarget) / maxCenterDist;
  const delay = 0.03 + rNorm * 0.17 + rDelay * 0.14;
  const span = 0.44 + rSpan * 0.14;
  const u = std.clamp((t - delay) / span, 0.0, 1.0);

  // Smooth liftoff out of suspension + long silky deceleration into exact pixel.
  const g = u * (1.6 - 0.6 * u);
  const p = g * g * (3.0 - 2.0 * g);
  const inv = 1.0 - p;

  // Weightless floating drift while suspended, damping smoothly to 0 on arrival.
  const phase = rPhase * TWO_PI;
  const driftAmp = 4.0 + rDrift * 9.5;
  const driftScale = inv * inv;
  const driftAngle = phase + t * 5.4;
  const startX = sx + std.sin(driftAngle) * driftAmp * driftScale;
  const startY = sy + std.cos(driftAngle * 0.83) * driftAmp * 0.72 * driftScale;

  const px = inv * inv * startX + 2.0 * inv * p * cx + p * p * tx;
  const py = inv * inv * startY + 2.0 * inv * p * cy + p * p * ty;

  // Sharp micro-twinkle glint while suspended in air.
  const tw = std.max(0.0, std.sin(phase * 1.9 + t * (14.0 + rFreq * 16.0)));
  const tw2 = tw * tw;
  const glint = tw2 * tw2;

  // Ultra-fine dust grain size in flight (0.55–1.55pt), expanding right near landing.
  const startR = 0.55 + rDepth * rDepth * rDepth * 1.15;
  const targetR = std.max(cellW, cellH) * 0.95;
  const p3 = p * p * p;
  const radius = (startR + (targetR - startR) * p3) * (1.0 + 0.55 * glint * inv);

  // Dynamic GPU color alchemy: gleaming gold dust while suspended -> true painting pigment on arrival!
  const darkGoldA = d.vec3f(1.0, 0.94, 0.72); // champagne gold
  const darkGoldB = d.vec3f(0.95, 0.75, 0.30); // rich temple gold
  const lightGoldA = d.vec3f(0.94, 0.73, 0.22); // sunlit gold
  const lightGoldB = d.vec3f(0.76, 0.52, 0.14); // antique burnished gold
  const goldDark = std.mix(darkGoldB, darkGoldA, rGoldTone);
  const goldLight = std.mix(lightGoldB, lightGoldA, rGoldTone);
  const goldTint = std.mix(goldLight, goldDark, isDark);

  const luma = 0.2126 * texSample.x + 0.7152 * texSample.y + 0.0722 * texSample.z;
  const goldInFlight = std.mul(goldTint, 0.72 + luma * 0.45);
  const paintColor = d.vec3f(texSample.x, texSample.y, texSample.z);

  // Mostly gold dust while suspended; morphs seamlessly into painting colors as grains land.
  const goldWeight = std.mix(0.88, 0.08, p * p);
  let finalColor = std.mix(paintColor, goldInFlight, goldWeight);
  // Subtle incandescent glint flash while floating.
  const flashColor = std.mix(d.vec3f(1.0, 0.88, 0.45), d.vec3f(1.0, 0.98, 0.88), isDark);
  finalColor = std.mix(finalColor, flashColor, glint * 0.65 * inv);

  const corner = QUAD_CORNERS.$[vid];
  const worldPos = d.vec2f(px + corner.x * radius, py + corner.y * radius);
  const ndc = toNdc(worldPos, canvasSize);

  const grainAlpha = dustOpacity * texSample.w * (0.78 + 0.22 * glint * inv);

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
  // Bright pinpoint core with a silky feathered gold-dust edge.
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
  const topHalfHeight = sharedLayout.$.layout.params.x;
  const isDark = sharedLayout.$.layout.params.w;

  const t = sharedLayout.$.frame.state.x;
  const sparkleOpacity = sharedLayout.$.frame.state.w;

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
  const scatterMaxY = std.max(topHalfHeight, fitOrigin.y + fitSize.y + 24.0);

  const sx = -6.0 + rStartX * (canvasSize.x + 12.0);
  const sy = 6.0 + std.pow(rStartY, 0.85) * (scatterMaxY - 6.0);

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
  const delay = 0.02 + rNorm * 0.18 + rDelay * 0.16;
  const span = 0.46 + rSpan * 0.16;
  const u = std.clamp((t - delay) / span, 0.0, 1.0);

  const g = u * (1.55 - 0.55 * u);
  const p = g * g * (3.0 - 2.0 * g);
  const inv = 1.0 - p;

  const phase = rPhase * TWO_PI;
  const driftAmp = 6.0 + rDrift * 11.0;
  const driftScale = inv * inv;
  const driftAngle = phase + t * 6.2;
  const startX = sx + std.sin(driftAngle) * driftAmp * driftScale;
  const startY = sy + std.cos(driftAngle * 0.79) * driftAmp * 0.75 * driftScale;

  const px = inv * inv * startX + 2.0 * inv * p * cx + p * p * tx;
  const py = inv * inv * startY + 2.0 * inv * p * cy + p * p * ty;

  // Staccato s^6 specular flash so sparkles genuinely glitter like gold dust in light.
  const freq = 15.0 + rFreq * 22.0;
  const s = std.max(0.0, std.sin(phase + t * freq));
  const s2 = s * s;
  const flash = s2 * s2 * s2;

  const baseR = 1.2 + rSize * 2.1;
  const radius = baseR * (0.35 + 2.6 * flash);

  // Gentle star rotation around its center.
  const rot = phase + t * 1.45;
  const cosR = std.cos(rot);
  const sinR = std.sin(rot);
  const corner = QUAD_CORNERS.$[vid];
  const rx = (corner.x * cosR - corner.y * sinR) * radius;
  const ry = (corner.x * sinR + corner.y * cosR) * radius;
  const ndc = toNdc(d.vec2f(px + rx, py + ry), canvasSize);

  const darkSpark = std.mix(d.vec3f(1.0, 0.84, 0.42), d.vec3f(1.0, 0.98, 0.88), rTone);
  const lightSpark = std.mix(d.vec3f(0.84, 0.58, 0.14), d.vec3f(1.0, 0.84, 0.34), rTone);
  const color = std.mix(lightSpark, darkSpark, isDark);

  const sparkAlpha = sparkleOpacity * (0.32 + 0.68 * flash) * (0.65 + 0.35 * luma);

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
  readonly durationMs: number;
  readonly isDarkMode: boolean;
}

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
  // Upload decoded painting as sRGB-passthrough rgba8unorm so screen colors match <Image> 1:1.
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

  // Precompile all 3 lightweight pipelines before the first visible frame.
  await pipelines.compile([paintingPipeline, dustPipeline, sparklePipeline]);

  const durationSec = Math.max(0.1, options.durationMs / 1000);
  const finalOpacity = options.finalOpacity;
  let elapsed = 0;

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

  function frame(f: Frame) {
    const dt = Math.min(f.dt, 1 / 20);
    if (elapsed < durationSec) {
      elapsed = Math.min(durationSec, elapsed + dt);
    }

    const t = elapsed / durationSec;

    // Crisp painting crossfade: 0 -> finalOpacity over t in [0.54, 0.88].
    let imageOpacity = 0;
    if (t >= 0.88) {
      imageOpacity = finalOpacity;
    } else if (t > 0.54) {
      const u = (t - 0.54) / 0.34;
      imageOpacity = u * u * (3 - 2 * u) * finalOpacity;
    }

    // Fine gold dust: swift fade-in [0, 0.10], hold, dissolve [0.70, 0.94].
    let dustOpacity = 1;
    if (t < 0.10) {
      const u = t / 0.10;
      dustOpacity = 1 - (1 - u) * (1 - u);
    } else if (t >= 0.94) {
      dustOpacity = 0;
    } else if (t > 0.70) {
      const u = (t - 0.70) / 0.24;
      dustOpacity = 1 - u * u * (3 - 2 * u);
    }

    // Star sparkles: linger slightly longer [0.68, 0.98] for a golden afterglow.
    let sparkleOpacity = 1;
    if (t < 0.08) {
      const u = t / 0.08;
      sparkleOpacity = 1 - (1 - u) * (1 - u);
    } else if (t >= 0.98) {
      sparkleOpacity = 0;
    } else if (t > 0.68) {
      const u = (t - 0.68) / 0.30;
      sparkleOpacity = 1 - u * u * (3 - 2 * u);
    }

    frameUniform.write({
      state: d.vec4f(t, imageOpacity, dustOpacity, sparkleOpacity),
    });

    const pass = f.encoder.beginRenderPass({
      colorAttachments: {
        view: surface.view(f),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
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
  }

  function destroy() {
    paintingTex.destroy();
  }

  return {
    updateLayout,
    frame,
    destroy,
  };
}

export type ParticleRevealScene = Awaited<
  ReturnType<typeof createParticleRevealScene>
>;
