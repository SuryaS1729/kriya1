// Native persistent WebGPU root & background pre-warmer for the Scriptures 3D stage.
// Called when opening My Journey (app/history.tsx) so the GPU device, parsed .glb
// meshes, and compiled WGSL/Metal/Vulkan pipelines are already warm before the user
// taps "Explore Scriptures".
import 'react-native-webgpu';
import { tgpu, type TgpuRoot } from 'typegpu';
import { markPersistentScriptureRoot, prewarmScriptureScene } from './scriptureScene';

let sharedRootPromise: Promise<TgpuRoot> | null = null;
let sharedRootSync: TgpuRoot | null = null;

function resetSharedRoot() {
  sharedRootPromise = null;
  sharedRootSync = null;
}

/** Synchronous accessor if the persistent root has already been initialized. */
export function getScriptureRootSync(): TgpuRoot | null {
  return sharedRootSync;
}

/** Acquires (or reuses) the persistent GPUDevice + TgpuRoot for Scriptures. */
export function getScriptureRoot(): Promise<TgpuRoot> {
  if (sharedRootPromise) return sharedRootPromise;

  sharedRootPromise = (async () => {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
      throw new Error('WebGPU is not available on this device.');
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No GPU adapter available.');
    const device = await adapter.requestDevice();
    const root = tgpu.initFromDevice({ device });
    markPersistentScriptureRoot(root);
    sharedRootSync = root;

    // If the OS resets the GPU device, drop the cached root so the next visit rebuilds cleanly.
    device.lost.then(() => {
      if (sharedRootSync === root) {
        resetSharedRoot();
      }
    }).catch(() => {});

    return root;
  })().catch((err) => {
    resetSharedRoot();
    throw err;
  });

  return sharedRootPromise;
}

/**
 * Best-effort background warmup: acquires GPUDevice, parses all .glb models,
 * uploads meshes, and compiles all 4 GPU pipelines ahead of navigation.
 */
export function warmScriptureStage(
  models: readonly (number | null)[],
  initialIndex = 0,
): void {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return;
  void getScriptureRoot()
    .then((root) => {
      const format = navigator.gpu.getPreferredCanvasFormat();
      return prewarmScriptureScene(root, models, format, initialIndex);
    })
    .catch(() => {
      // Best-effort warmup; ScriptureStage will retry cleanly if opened.
    });
}
