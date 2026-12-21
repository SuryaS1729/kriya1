// Analytic WebGPU / TypeGPU sacred cymatic light-rings scene for Kriya's
// welcome screen, morphing smoothly via SDF (`sdRoundedBox`) from a resonant
// circular mandala into the exact rounded-square video frame of FeatureSlide 1.
import type { Frame } from '@typegpu/kit/frames';
import * as pipelines from '@typegpu/kit/pipelines';
import type * as targets from '@typegpu/kit/targets';
import { tgpu, d, std, type TgpuRoot } from 'typegpu';

const TWO_PI = 6.2831853;
const MORPH_DURATION_SEC = 0.54;
const SHEEN_START_SEC = 0.30;
const SHEEN_DURATION_SEC = 0.38;
const FADE_START_SEC = 0.48;
const FADE_DURATION_SEC = 0.22;
const TOTAL_MORPH_SEC = FADE_START_SEC + FADE_DURATION_SEC;

const QUAD_UVS = tgpu.const(d.arrayOf(d.vec2f, 6), [
  d.vec2f(0, 0),
  d.vec2f(1, 0),
  d.vec2f(1, 1),
  d.vec2f(0, 0),
  d.vec2f(1, 1),
  d.vec2f(0, 1),
]);

const LayoutUniform = d.struct({
  // (canvasWidth, canvasHeight, welcomeCenterX, welcomeCenterY)
  canvasAndOrigin: d.vec4f,
  // (targetCenterX, targetCenterY, targetHalfW, targetHalfH)
  targetBox: d.vec4f,
  // (welcomeRadius, targetBorderRadius, isDarkMode, 0)
  params: d.vec4f,
});

const FrameUniform = d.struct({
  // (elapsedSec, morphProgress 0..1, pressEnergy 0..1, mountFade 0..1)
  motion: d.vec4f,
  // (sheenProgress 0..1, overallAlpha 0..1, 0, 0)
  finish: d.vec4f,
});

const sharedLayout = tgpu.bindGroupLayout({
  layout: { uniform: LayoutUniform },
  frame: { uniform: FrameUniform },
});

// Signed distance to a centered rounded box (negative inside, positive outside).
// A circle of radius R is simply `sdRoundedBox(p, vec2(R, R), R)` — so interpolating
// halfExtents and cornerRadius produces a mathematically exact circle-to-frame morph.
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

const cymaticVertex = tgpu.vertexFn({
  in: { vid: d.builtin.vertexIndex },
  out: { pos: d.builtin.position, screenPx: d.vec2f },
})(({ vid }) => {
  'use gpu';
  const uv = QUAD_UVS.$[vid];
  const canvasW = sharedLayout.$.layout.canvasAndOrigin.x;
  const canvasH = sharedLayout.$.layout.canvasAndOrigin.y;
  const nx = uv.x * 2.0 - 1.0;
  const ny = 1.0 - uv.y * 2.0;
  return {
    pos: d.vec4f(nx, ny, 0.0, 1.0),
    screenPx: d.vec2f(uv.x * canvasW, uv.y * canvasH),
  };
});

const cymaticFragment = tgpu.fragmentFn({
  in: { screenPx: d.vec2f },
  out: d.vec4f,
})(({ screenPx }) => {
  'use gpu';
  const welcomeCenter = d.vec2f(
    sharedLayout.$.layout.canvasAndOrigin.z,
    sharedLayout.$.layout.canvasAndOrigin.w,
  );
  const targetCenter = d.vec2f(
    sharedLayout.$.layout.targetBox.x,
    sharedLayout.$.layout.targetBox.y,
  );
  const targetHalf = d.vec2f(
    sharedLayout.$.layout.targetBox.z,
    sharedLayout.$.layout.targetBox.w,
  );
  const welcomeRadius = sharedLayout.$.layout.params.x;
  const targetBorderRadius = sharedLayout.$.layout.params.y;
  const isDark = sharedLayout.$.layout.params.z;

  const time = sharedLayout.$.frame.motion.x;
  const morph = sharedLayout.$.frame.motion.y;
  const press = sharedLayout.$.frame.motion.z;
  const mountFade = sharedLayout.$.frame.motion.w;
  const sheenT = sharedLayout.$.frame.finish.x;
  const overallAlpha = sharedLayout.$.frame.finish.y;

  // Gentle meditative ~5.5s breathing cycle.
  const breath = std.sin(time * 1.14) * 0.5 + 0.5;
  // Harmonic ripples and echo rings dissolve smoothly during the first half of the morph.
  const harmFade = 1.0 - std.smoothstep(0.0, 0.56, morph);
  const ringR =
    welcomeRadius * (1.0 + (breath - 0.5) * 0.022 - press * 0.036);

  // Continuous circle -> rounded-square aperture morph.
  const center = std.mix(welcomeCenter, targetCenter, morph);
  const halfExtents = std.mix(d.vec2f(ringR, ringR), targetHalf, morph);
  const cornerR = std.mix(ringR, targetBorderRadius, morph);

  const p = std.sub(screenPx, center);
  const distFromCenter = std.length(p);
  const angle = std.atan2(p.y, p.x);

  // Standing cymatic interference waves along the primary temple-bowl ring.
  const wave8 = std.sin(angle * 8.0 + time * 0.42) * 2.1;
  const wave12 = std.cos(angle * 12.0 - time * 0.31) * 1.05;
  const wave4 = std.sin(angle * 4.0 + time * 0.17) * 1.3;
  const cymaticDisp = (wave8 + wave12 + wave4) * (1.0 + press * 0.32) * harmFade;

  const baseD = sdRoundedBox(p, halfExtents, cornerR);
  const primaryD = baseD + cymaticDisp;

  // Primary luminous ring: razor-crisp hairline core + soft temple-gold bloom.
  const coreWidth = std.mix(1.05, 0.92, morph);
  const primaryCore = std.exp(-(primaryD * primaryD) / (coreWidth * coreWidth));
  const auraSpread = std.mix(7.5, 4.2, morph);
  const primaryAura = std.exp(-std.abs(primaryD) / auraSpread);

  // Directional specular lighting along the ring so gold feels luminous, not flat.
  const specLight =
    0.72 + 0.28 * std.cos(angle - time * 0.24 + 0.72);
  const ringLight = std.mix(specLight, 1.0, morph);

  // Subtle boost while pressing "Begin the Journey" or locking onto the video frame.
  const morphPeak = std.sin(morph * 3.1415926) * 0.24;
  const primaryIntensity =
    (primaryCore * (0.86 + press * 0.18 + morphPeak) +
      primaryAura * (0.25 + press * 0.14 + morphPeak * 0.5)) *
    ringLight;

  // ─── Concentric harmonic echo rings & delicate sacred tracery ──────
  let echoIntensity = d.f32(0.0);
  let sparkleIntensity = d.f32(0.0);
  let innerGlow = d.f32(0.0);

  if (harmFade > 0.001) {
    // 1. Inner resonant ring (counter-rotating 8-fold wave).
    const rInner = ringR * (0.76 + morph * 0.16);
    const innerWave = std.sin(angle * 8.0 - time * 0.36) * 1.5;
    const dInner = distFromCenter - (rInner + innerWave);
    const innerCore = std.exp(-(dInner * dInner) / 0.92);
    const innerHalo = std.exp(-std.abs(dInner) / 5.0) * 0.14;
    const innerMod = 0.55 + 0.45 * std.cos(angle * 2.0 + time * 0.22);
    echoIntensity =
      echoIntensity + (innerCore * 0.38 + innerHalo) * innerMod * harmFade;

    // 2. Delicate 8-petal lotus interference trace whispering inside the ring.
    const rPetal =
      ringR * (0.87 + 0.085 * std.cos(angle * 8.0 + time * 0.18));
    const dPetal = distFromCenter - rPetal;
    const petalLine = std.exp(-(dPetal * dPetal) / 1.05);
    echoIntensity = echoIntensity + petalLine * 0.22 * harmFade;

    // 3. Outer harmonic ring (12-fold cymatic ripple, expands outward on morph).
    const rOuter = ringR * (1.21 + morph * 0.28);
    const outerWave = std.cos(angle * 12.0 + time * 0.26) * 2.4;
    const dOuter = distFromCenter - (rOuter + outerWave);
    const outerCore = std.exp(-(dOuter * dOuter) / 1.05);
    const outerHalo = std.exp(-std.abs(dOuter) / 6.5) * 0.12;
    const outerMod = 0.52 + 0.48 * std.sin(angle * 3.0 - time * 0.19);
    echoIntensity =
      echoIntensity + (outerCore * 0.34 + outerHalo) * outerMod * harmFade;

    // 4. Outermost expansive whisper ring for calm depth.
    const rFar = ringR * (1.46 + morph * 0.34);
    const dFar = distFromCenter - rFar;
    const farCore = std.exp(-(dFar * dFar) / 1.15);
    const farMod = 0.4 + 0.6 * std.cos(angle * 2.0 - time * 0.14);
    echoIntensity = echoIntensity + farCore * 0.17 * farMod * harmFade;

    // 5. Four serene orbital light nodes gliding along the primary ring.
    for (let k = d.u32(0); k < 4; k++) {
      const kf = d.f32(k);
      const nodeAngle = time * 0.21 + kf * (TWO_PI * 0.25);
      const nodeWave =
        std.sin(nodeAngle * 8.0 + time * 0.42) * 2.1 +
        std.cos(nodeAngle * 12.0 - time * 0.31) * 1.05 +
        std.sin(nodeAngle * 4.0 + time * 0.17) * 1.3;
      const nodeR = ringR - nodeWave * (1.0 + press * 0.32);
      const nx = std.cos(nodeAngle) * nodeR;
      const ny = std.sin(nodeAngle) * nodeR;
      const dNode = std.length(d.vec2f(p.x - nx, p.y - ny));
      const twinkle = 0.58 + 0.42 * std.sin(time * 2.1 + kf * 1.7);
      const nodeCore = std.exp(-(dNode * dNode) / 3.2) * 0.85;
      const nodeGlow = std.exp(-dNode / 8.5) * 0.24;
      sparkleIntensity =
        sparkleIntensity + (nodeCore + nodeGlow) * twinkle * harmFade;
    }

    // 6. Subtle warm radial luminance framing the `kriya` wordmark.
    const rNorm = distFromCenter / std.max(ringR, 1.0);
    innerGlow =
      std.exp(-(rNorm * rNorm) * 2.5) *
      (0.085 + 0.025 * breath + 0.05 * press) *
      harmFade;
  }

  // ─── Crystallization sheen sweeping across the newly formed video frame ───
  let sheenIntensity = d.f32(0.0);
  if (sheenT > 0.0 && sheenT < 1.0) {
    const eased = sheenT * sheenT * (3.0 - 2.0 * sheenT);
    const sweepCenter = std.mix(-1.45, 1.45, eased);
    const invHalfX = 1.0 / std.max(halfExtents.x, 1.0);
    const invHalfY = 1.0 / std.max(halfExtents.y, 1.0);
    const diag = p.x * invHalfX * 0.72 + p.y * invHalfY * 0.36;
    const delta = diag - sweepCenter;
    const beam = std.exp(-(delta * delta) / 0.085);
    const envelope =
      std.smoothstep(0.0, 0.18, sheenT) * std.smoothstep(1.0, 0.78, sheenT);
    const borderMask =
      std.exp(-std.abs(baseD) / 2.2) +
      std.exp(-std.abs(baseD) / 11.0) * 0.38;
    sheenIntensity = beam * envelope * borderMask * 1.15;
  }

  // ─── Theme-tuned temple gold color alchemy ─────────────────────────
  const darkBaseGold = d.vec3f(0.98, 0.84, 0.50);
  const darkWarmGlow = d.vec3f(0.92, 0.72, 0.32);
  const darkSpecIvory = d.vec3f(1.0, 0.98, 0.90);

  const lightBaseGold = d.vec3f(0.68, 0.47, 0.13);
  const lightWarmGlow = d.vec3f(0.84, 0.62, 0.22);
  const lightSpecIvory = d.vec3f(0.96, 0.78, 0.34);

  const baseGold = std.mix(lightBaseGold, darkBaseGold, isDark);
  const warmGlow = std.mix(lightWarmGlow, darkWarmGlow, isDark);
  const specIvory = std.mix(lightSpecIvory, darkSpecIvory, isDark);

  const themeBoost = std.mix(0.86, 1.0, isDark);
  const ringEnergy = (primaryIntensity + echoIntensity) * themeBoost;
  const highlightMix = std.clamp(
    primaryCore * 0.45 + sparkleIntensity * 0.8 + sheenIntensity * 0.95,
    0.0,
    1.0,
  );

  let rgb = std.mix(warmGlow, baseGold, std.clamp(ringEnergy * 1.1, 0.0, 1.0));
  rgb = std.mix(rgb, specIvory, highlightMix);

  const rawAlpha =
    ringEnergy +
    sparkleIntensity * themeBoost +
    innerGlow * std.mix(0.55, 1.0, isDark) +
    sheenIntensity * std.mix(0.75, 1.0, isDark);

  const outA = std.clamp(rawAlpha * mountFade * overallAlpha, 0.0, 1.0);
  return d.vec4f(rgb.x * outA, rgb.y * outA, rgb.z * outA, outA);
});

// ─── Scene Factory ────────────────────────────────────────────────────
export interface WelcomeCymaticRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WelcomeCymaticSceneOptions {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly welcomeCenterX: number;
  readonly welcomeCenterY: number;
  readonly welcomeRadius: number;
  readonly targetRect: WelcomeCymaticRect;
  readonly targetBorderRadius: number;
  readonly isDarkMode: boolean;
  readonly onMorphComplete?: () => void;
}

type CymaticMode = 'idle' | 'morphing' | 'done';

export async function createWelcomeCymaticScene(
  root: TgpuRoot,
  surface: targets.Surface,
  options: WelcomeCymaticSceneOptions,
) {
  const layoutUniform = root.createUniform(LayoutUniform, {
    canvasAndOrigin: d.vec4f(
      options.canvasWidth,
      options.canvasHeight,
      options.welcomeCenterX,
      options.welcomeCenterY,
    ),
    targetBox: d.vec4f(
      options.targetRect.x + options.targetRect.width * 0.5,
      options.targetRect.y + options.targetRect.height * 0.5,
      options.targetRect.width * 0.5,
      options.targetRect.height * 0.5,
    ),
    params: d.vec4f(
      options.welcomeRadius,
      options.targetBorderRadius,
      options.isDarkMode ? 1 : 0,
      0,
    ),
  });

  const frameUniform = root.createUniform(FrameUniform, {
    motion: d.vec4f(0, 0, 0, 0),
    finish: d.vec4f(0, 1, 0, 0),
  });

  const bindGroup = root.createBindGroup(sharedLayout, {
    layout: layoutUniform,
    frame: frameUniform,
  });

  const pipeline = root.createRenderPipeline({
    vertex: cymaticVertex,
    fragment: cymaticFragment,
    targets: {
      format: surface.format,
      blend: pipelines.blend.over,
    },
  });

  await pipelines.compile([pipeline]);

  let mode: CymaticMode = 'idle';
  let elapsedSec = 0;
  let morphElapsed = 0;
  let pressed = false;
  let pressEnergy = 0;
  let completedNotified = false;

  function setPressed(nextPressed: boolean) {
    if (mode !== 'idle') return;
    pressed = nextPressed;
  }

  function beginMorph() {
    if (mode !== 'idle') return;
    mode = 'morphing';
    pressed = false;
    morphElapsed = 0;
  }

  function updateLayout(
    canvasWidth: number,
    canvasHeight: number,
    welcomeCenterX: number,
    welcomeCenterY: number,
    welcomeRadius: number,
    targetRect: WelcomeCymaticRect,
    targetBorderRadius: number,
    isDarkMode: boolean,
  ) {
    layoutUniform.write({
      canvasAndOrigin: d.vec4f(
        canvasWidth,
        canvasHeight,
        welcomeCenterX,
        welcomeCenterY,
      ),
      targetBox: d.vec4f(
        targetRect.x + targetRect.width * 0.5,
        targetRect.y + targetRect.height * 0.5,
        targetRect.width * 0.5,
        targetRect.height * 0.5,
      ),
      params: d.vec4f(
        welcomeRadius,
        targetBorderRadius,
        isDarkMode ? 1 : 0,
        0,
      ),
    });
  }

  const clearValue = { r: 0, g: 0, b: 0, a: 0 };

  function frame(f: Frame) {
    const dt = Math.min(f.dt, 1 / 20);
    elapsedSec += dt;

    // Silky exponential press anticipation response.
    const pressGoal = mode === 'idle' && pressed ? 1 : 0;
    const pressRate = pressGoal > pressEnergy ? 15 : 8;
    pressEnergy += (pressGoal - pressEnergy) * (1 - Math.exp(-pressRate * dt));

    // Gentle initial bloom on mount (600ms ease-out).
    const mountU = Math.min(1, elapsedSec / 0.6);
    const mountFade = 1 - (1 - mountU) * (1 - mountU);

    let morphProgress = 0;
    let sheenProgress = 0;
    let overallAlpha = 1;

    if (mode === 'morphing') {
      morphElapsed += dt;

      // Fast, confident ease-out into the exact rounded-square video frame.
      const u = Math.min(1, morphElapsed / MORPH_DURATION_SEC);
      morphProgress = 1 - Math.pow(1 - u, 3.2);

      // Diagonal specular sheen sweeping across the newly formed border.
      if (morphElapsed > SHEEN_START_SEC) {
        sheenProgress = Math.min(
          1,
          (morphElapsed - SHEEN_START_SEC) / SHEEN_DURATION_SEC,
        );
      }

      // Smooth fade handoff to FeatureSlide's native hairline bezel.
      if (morphElapsed > FADE_START_SEC) {
        const fadeU = Math.min(
          1,
          (morphElapsed - FADE_START_SEC) / FADE_DURATION_SEC,
        );
        overallAlpha = 1 - fadeU * fadeU * (3 - 2 * fadeU);
      }

      if (morphElapsed >= TOTAL_MORPH_SEC) {
        morphProgress = 1;
        sheenProgress = 1;
        overallAlpha = 0;
        mode = 'done';
        if (!completedNotified) {
          completedNotified = true;
          options.onMorphComplete?.();
        }
      }
    } else if (mode === 'done') {
      morphProgress = 1;
      sheenProgress = 1;
      overallAlpha = 0;
    }

    frameUniform.write({
      motion: d.vec4f(elapsedSec, morphProgress, pressEnergy, mountFade),
      finish: d.vec4f(sheenProgress, overallAlpha, 0, 0),
    });

    const pass = f.encoder.beginRenderPass({
      colorAttachments: {
        view: surface.view(f),
        clearValue,
        loadOp: 'clear',
        storeOp: 'store',
      },
    });

    if (overallAlpha > 0.001) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(bindGroup);
      pass.draw(6);
    }

    pass.end();
  }

  function destroy() {
    layoutUniform.buffer.destroy();
    frameUniform.buffer.destroy();
  }

  return {
    setPressed,
    beginMorph,
    updateLayout,
    frame,
    destroy,
  };
}

export type WelcomeCymaticScene = Awaited<
  ReturnType<typeof createWelcomeCymaticScene>
>;
