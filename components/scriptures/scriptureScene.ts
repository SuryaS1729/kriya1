// Platform-agnostic WebGPU / TypeGPU Kit scene for the scripture picker.
// Renders all gold scripture .glb models with a baked dark-studio environment
// cubemap (IBL), warm temple-gold key/rim lighting, 4x MSAA, a subtle golden
// specular bloom, Khronos PBR Neutral tone mapping, and premultiplied
// transparency over Kriya's backdrop.
import * as bloom from '@typegpu/kit/bloom';
import * as cameras from '@typegpu/kit/cameras';
import * as environment from '@typegpu/kit/environment';
import * as finish from '@typegpu/kit/finish';
import type { Frame } from '@typegpu/kit/frames';
import type { ModelData } from '@typegpu/kit/gltf';
import * as instances from '@typegpu/kit/instances';
import * as lighting from '@typegpu/kit/lighting';
import * as meshPool from '@typegpu/kit/meshPool';
import * as passes from '@typegpu/kit/passes';
import * as pipelines from '@typegpu/kit/pipelines';
import * as table from '@typegpu/kit/table';
import * as targets from '@typegpu/kit/targets';
import * as tone from '@typegpu/kit/tone';
import { d, std, type TgpuRoot } from 'typegpu';
import { loadScriptureModels } from './scriptureModels';

const IDLE_SPIN = 0.32; // rad/s while idle
const DRAG_FACTOR = 0.008; // rad per point dragged
const SLIDE_DISTANCE = 4.3; // world units, enough to clear the frame
const SLIDE_SECONDS = 0.5;

// Authentic ancient temple 24K gold in linear RGB: high green-to-red ratio
// avoids copper/orange shift while low blue keeps it rich yellow-gold rather
// than pale cream. Satin-burnished roughness (0.28) holds soft golden lustre.
const GOLD_MATERIAL = {
  color: [1.0, 0.73, 0.19] as const,
  metallic: 1.0,
  roughness: 0.28,
};

const Sculpture = instances.define('Sculpture', {
  host: { shown: d.u32 },
  visible: (item) => {
    'use gpu';
    return item.shown !== 0;
  },
});

// Balanced dark-studio environment baked once into a prefiltered cubemap +
// SH harmonics. Clean warm-white softboxes keep yellow-gold true (never coppery)
// while darker ambient pockets give ancient-idol sculptural depth.
const studioLight: environment.LightFrom = (dir) => {
  'use gpu';
  const n = std.normalize(dir);

  // Warm-neutral dark studio base so shadowed recesses stay antique gold.
  const upT = std.smoothstep(-0.4, 0.85, n.y);
  let color = std.mix(d.vec3f(0.055, 0.05, 0.04), d.vec3f(0.11, 0.11, 0.13), upT);

  // Clean warm-white overhead softbox to illuminate upper contours brightly.
  const topDir = std.normalize(d.vec3f(0.2, 0.92, 0.32));
  const topPanel = std.pow(std.max(0, std.dot(n, topDir)), 7) * 1.85;
  color = std.add(color, std.mul(d.vec3f(1.0, 0.97, 0.9), topPanel));

  // Broad warm-champagne front-left key reflector for rich idol relief.
  const keyDir = std.normalize(d.vec3f(-0.45, 0.48, 0.75));
  const keyPanel = std.pow(std.max(0, std.dot(n, keyDir)), 6) * 1.35;
  color = std.add(color, std.mul(d.vec3f(1.0, 0.94, 0.8), keyPanel));

  // Golden back-left rim strip to outline silhouettes and carved edges.
  const rimDir = std.normalize(d.vec3f(-0.68, 0.28, -0.68));
  const rimPanel = std.pow(std.max(0, std.dot(n, rimDir)), 9) * 2.1;
  color = std.add(color, std.mul(d.vec3f(1.0, 0.88, 0.62), rimPanel));

  // Soft neutral front-right fill so the off-key side stays luminous gold.
  const fillDir = std.normalize(d.vec3f(0.82, 0.18, 0.54));
  const fillPanel = std.pow(std.max(0, std.dot(n, fillDir)), 5) * 0.65;
  color = std.add(color, std.mul(d.vec3f(0.9, 0.92, 0.96), fillPanel));

  // Warm golden lower bounce so undersides gleam instead of dropping black.
  const bounceDir = std.normalize(d.vec3f(0.0, -0.88, 0.45));
  const bounce = std.pow(std.max(0, std.dot(n, bounceDir)), 3) * 0.35;
  color = std.add(color, std.mul(d.vec3f(0.78, 0.66, 0.36), bounce));

  return color;
};

export interface ScriptureSceneOptions {
  readonly models: readonly (number | null)[];
  readonly initialIndex: number;
}

export async function createScriptureScene(
  root: TgpuRoot,
  surface: targets.Surface,
  options: ScriptureSceneOptions,
) {
  const loaded = await loadScriptureModels(options.models);
  const nonNull: ModelData[] = loaded.filter((m): m is ModelData => m != null);

  // Camera framing matching the original Filament stage:
  // eye ≈ [0, 0.19, 4.0], target = [0, -0.05, 0], vertical FOV ≈ 45°.
  const view = cameras.orbit(root, {
    size: surface,
    target: [0, -0.05, 0],
    distance: 4.8,
    yaw: 0,
    pitch: 0.06,
    fov: Math.PI / 4,
    near: 0.1,
    far: 40,
  });
  view.jump();

  // Studio IBL cubemap + warm-white key + golden back-left rim lamp.
  const studio = environment.create(root, {
    size: 128,
    samples: 64,
    settings: { intensity: 1.15 },
  });
  const studioSource = studio.add(studioLight);

  const lamps = table.create(root, lighting.PointLight, {
    capacity: 1,
    defaults: { ...lighting.WHITE },
  });
  // Golden back-left rim light outlining edges.
  lamps.add({
    position: [-2.3, 1.0, -2.5],
    color: [1.0, 0.86, 0.56],
    intensity: 9.5,
    range: 12,
  });
  lamps.flush();

  const light = lighting.create(root, {
    shading: { ambient: studio.ambient },
    points: { table: lamps },
    settings: {
      sunDirection: [0.4, 0.65, 0.65],
      sunColor: [1.0, 0.96, 0.86],
      sunIntensity: 1.45,
      skyReflection: 1.1,
    },
  });

  // 4x MSAA transient attachments resolving to a sampled HDR buffer, cleared
  // to transparent black so Kriya's BlurBackground + radial glow show behind.
  const screen = targets.create(root, surface, {
    scene: { format: 'rgba16float', samples: 4 },
    depth: { format: 'depth24plus', samples: 4 },
    hdr: { format: 'rgba16float', sampled: true },
  });

  const scenePass = passes
    .create(
      root,
      screen,
      { scene: passes.color, depth: passes.depth },
      { resolve: { scene: 'hdr' } },
    )
    .pipe(view.inject())
    .beneath(light.inject());

  // Restrained specular bloom: high threshold catches only the brightest gold
  // ridges so the aura feels sacred and subtle without washing out the idol.
  const glow = bloom.create(root, {
    source: () => screen.textures.hdr,
    levels: 5,
    settings: { threshold: 1.7, knee: 0.45, spread: 0.9 },
  });

  // Khronos PBR Neutral keeps the yellow-gold hue rich and bright without
  // desaturating specular highlights to white.
  const final = finish.create(root, {
    format: surface.format,
    source: () => screen.textures.hdr,
    glow,
    alpha: 'premultiplied',
    tone: tone.neutral,
    settings: { exposure: 1.08, vignette: 0, glowIntensity: 0.055 },
  });

  // Upload all scripture meshes into a single meshPool + Sculpture instances.
  let pool: meshPool.MeshPool | undefined;
  let sculptures: instances.Instances<typeof Sculpture> | undefined;
  let drawn: passes.Drawn | undefined;
  const slotIds: (instances.Id<typeof Sculpture> | null)[] = new Array(loaded.length).fill(null);

  if (nonNull.length > 0) {
    pool = meshPool.create(root, meshPool.roomFor(nonNull));
    const pooledModels: (meshPool.Model | null)[] = loaded.map((data) =>
      data ? pool!.add(data) : null,
    );
    const totalRows = pooledModels.reduce((sum, m) => sum + (m ? m.meshes.length : 0), 0);
    sculptures = instances.create(root, pool, {
      kind: Sculpture,
      capacity: Math.max(1, totalRows),
      defaults: { ...GOLD_MATERIAL, shown: 0 },
    });

    for (let i = 0; i < pooledModels.length; i++) {
      const m = pooledModels[i];
      if (!m) continue;
      slotIds[i] = sculptures.add(m, {
        ...GOLD_MATERIAL,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: 1,
        shown: i === options.initialIndex ? 1 : 0,
      });
    }

    await Promise.all(pooledModels.map((m) => m?.ready));
    drawn = scenePass.add(sculptures.renderer({ textured: false }));
  }

  await pipelines.compile([studio, scenePass, glow, final]);

  // Carousel & spin animation state (matches original ScriptureStage physics).
  const count = loaded.length;
  let yaw = 0;
  let active = options.initialIndex;
  let prev = -1;
  let progress = 1; // 0 -> 1 across a slide
  let dir = 1; // +1: new model enters from the right
  let outStart = 0;
  let xIn = 0;
  let xOut = 0;
  let dragging = false;
  let pendingDrag = 0;
  let baked = false;

  const posField = sculptures?.fields.position;
  const rotField = sculptures?.fields.rotation;
  const shownField = sculptures?.fields.shown;

  function setActiveIndex(nextIndex: number) {
    if (nextIndex === active || count <= 0) return;
    const forward = (nextIndex - active + count) % count;
    dir = forward <= count / 2 ? 1 : -1;
    outStart = xIn;
    prev = active;
    active = nextIndex;
    progress = 0;
  }

  function beginDrag() {
    dragging = true;
  }

  function dragBy(dx: number) {
    pendingDrag += dx;
  }

  function endDrag() {
    dragging = false;
  }

  function frame(f: Frame) {
    const dt = Math.min(f.dt, 1 / 30);

    if (progress < 1) {
      progress = Math.min(1, progress + dt / SLIDE_SECONDS);
      const t = progress;
      // Ease-out quart: moves the instant you tap, then glides to rest.
      const e = 1 - Math.pow(1 - t, 4);
      xIn = dir * SLIDE_DISTANCE * (1 - e);
      xOut = outStart + (-dir * SLIDE_DISTANCE - outStart) * e;
      if (t >= 1) prev = -1;
    }

    const drag = pendingDrag;
    if (drag !== 0) pendingDrag = 0;
    const spin = dragging ? 0 : IDLE_SPIN * dt;
    yaw += drag * DRAG_FACTOR + spin;

    const halfYaw = yaw * 0.5;
    const qy = Math.sin(halfYaw);
    const qw = Math.cos(halfYaw);

    if (sculptures && posField && rotField && shownField) {
      for (let i = 0; i < slotIds.length; i++) {
        const id = slotIds[i];
        if (id == null) continue;
        const isIn = active === i;
        const isOut = !isIn && prev === i;
        shownField.set(id, isIn || isOut ? 1 : 0);
        if (isIn || isOut) {
          posField.set(id, isIn ? xIn : xOut, 0, 0);
          rotField.set(id, 0, qy, 0, qw);
        }
      }
      sculptures.flush();
    }

    screen.fit();
    view.update(dt);

    if (!baked) {
      studio.bake(f, studioSource);
      baked = true;
    }

    if (drawn) {
      scenePass.record(f, drawn);
    } else {
      scenePass.record(f, []);
    }
    glow.record(f);
    final.record(f, surface.view(f));
  }

  function destroy() {
    for (const resource of [
      scenePass,
      glow,
      light,
      lamps,
      studio,
      screen,
      sculptures,
      pool,
    ]) {
      resource?.destroy();
    }
  }

  return {
    setActiveIndex,
    beginDrag,
    dragBy,
    endDrag,
    frame,
    destroy,
  };
}

export type ScriptureScene = Awaited<ReturnType<typeof createScriptureScene>>;
