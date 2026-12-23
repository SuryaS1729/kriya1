# TODO (January 2027): Expo SDK 59 + Worklets 0.15 Bundle Mode + Reanimated 4.9 Upgrade

> **Status:** Deferred from Dec 24, 2026 — revisit once **Expo SDK 59** is released as stable in **January 2027**.

## Why We Waited

As of late December 2026, this app is on **Expo SDK 58** (`expo@~58.0.14`, `react-native@0.88.0`, `react-native-reanimated@4.7.1`, `react-native-worklets@0.13.0`, `react-native-gesture-handler@~3.3.0`, `metro@0.87.1`).

Upgrading to `react-native-worklets@0.15.0` (patch-free Bundle Mode) + `react-native-reanimated@4.9.0` on SDK 58 is blocked by:
1. **`expo-modules-core` (SDK 58) native C++ incompatibility:** Worklets `0.15.0` added per-function C++ API checks (`WORKLETS_STABLE_API_TARGET`) and removed `WorkletRuntime::schedule(jsi::Function &&)`. Expo SDK 58's `ExpoModulesWorkletsAdapter` (iOS) and `expo-modules-worklets` (Android) still call `workletRuntime->schedule(...)` and do not define `WORKLETS_STABLE_API_TARGET`. The fix (`expo/expo#54332`) is in **Expo SDK 59** (currently on `next` at `59.0.7`).
2. **`react-native-gesture-handler` version:** Worklets `0.15.x` requires `react-native-gesture-handler >= 3.5.2` (which declares `WORKLETS_STABLE_API_TARGET`).
3. **Metro version:** Patch-free Bundle Mode requires `metro >= 0.87.4`, and Fast Refresh on worklets requires `metro-runtime` `0.87.4` or `>= 0.88.2` (our current `expo@58.0.14` resolves `metro@0.87.1`; `expo@58.1.5+` and SDK 59 ship `@expo/metro@~58.1.1` → `metro@0.88.2`).

---

## What This Upgrade Unlocks

- **Patch-free Worklets Bundle Mode (`react-native-worklets >= 0.15.0`):**
  - Faster TTI (~50–100ms+ reported savings on iOS/Android) because worklets are compiled into Hermes bytecode ahead of time instead of evaluated at runtime.
  - Real JS multithreading and direct imports in worklets without patching `metro` or `metro-runtime`.
  - Fast Refresh support for worklet functions without patches.
  - Optional `{ devBytecode: true }` in dev builds if memory usage increases.
- **Reanimated `4.9.0` (plus `4.8.x` improvements from `4.7.1`):**
  - Lower per-frame animation overhead (faster JS→native prop conversion, batched shadow-tree cloning via `cloneMultiple`, cheaper CSS animations).
  - Animations play from frame 1 even after a slow screen mount (e.g., cold start).
  - Android crash/freeze fixes during `react-native-screens` transitions.
  - Shared Element Transitions enabled by default (since 4.8.0) and animated `Text` `fontSize` / `lineHeight` / `letterSpacing` in layout & shared transitions (on **RN 0.89+**, which comes with Expo SDK 59).
  - Shared values in `Animated.Text` children and CSS gradient animations (since 4.8.0).
  - Web fix: inline shared values in `style` stay applied across re-renders.

---

## Upgrade Checklist (When Expo SDK 59 Is Stable)

### 1. Upgrade Expo SDK & Dependencies
- [ ] Upgrade to **Expo SDK 59** stable (`npx expo install expo@^59 && npx expo install --fix`).
- [ ] Confirm installed versions meet minimums:
  - [ ] `react-native-worklets >= 0.15.0`
  - [ ] `react-native-reanimated >= 4.9.0` (must match Worklets minor per Reanimated compatibility table)
  - [ ] `react-native-gesture-handler >= 3.5.2`
  - [ ] `metro >= 0.87.4` and `metro-runtime >= 0.88.2` (verify with `npm ls metro metro-runtime` so no nested older copies exist)
  - [ ] `react-native-screens >= 4.28.0` (already `~4.30.0`)
- [ ] Check compatibility of `react-native-skia`, `react-native-pulsar`, `pressto`, `react-native-webgpu`, `typegpu` / `@typegpu/kit`, and our patch in `patches/react-native-capture-view+0.1.0.patch`.

### 2. Enable Patch-Free Bundle Mode in `babel.config.js`
Update `babel.config.js` so `babel-preset-expo` does **not** auto-inject the worklets/reanimated plugin a second time, and keep `react-native-worklets/plugin` **last**:

```js
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true,
};

module.exports = function (api) {
  api.cache(true);

  return {
    presets: [
      ['babel-preset-expo', { worklets: false, reanimated: false }],
    ],

    plugins: [
      [
        'module-resolver',
        {
          alias: {
            '@': './',
          },
        },
      ],
      'unplugin-typegpu/babel',
      ['react-native-worklets/plugin', workletsPluginOptions],
    ],
  };
};
```

*(Note: `strictGlobal` defaults to `true` in Worklets 0.15 Bundle Mode. Both `worklets: false` and `reanimated: false` are required in `babel-preset-expo` to prevent duplicate plugin execution.)*

### 3. Enable Bundle Mode in `metro.config.js`
Wrap the **final** config with `getBundleModeMetroConfig` (after adding custom `assetExts`):

```js
const { getDefaultConfig } = require('expo/metro-config');
const { getBundleModeMetroConfig } = require('react-native-worklets/bundleMode');

let config = getDefaultConfig(__dirname);

// expo-sqlite's web worker imports its database engine as a WASM asset.
config.resolver.assetExts.push('wasm');

// 3D scripture models (.glb loaded via @typegpu/kit/gltf).
config.resolver.assetExts.push('glb');

config = getBundleModeMetroConfig(config);

module.exports = config;
```

- If dev builds hit high memory usage / OOM, try `getBundleModeMetroConfig(config, { devBytecode: true })` (note: DevTools source maps must be loaded manually and local variable inspection isn't available with `devBytecode`).

### 4. Rebuild & Verify
- [ ] Clear Metro cache: `npx expo start --clear`.
- [ ] Rebuild native apps (`ios` / `android` via `npx expo prebuild --clean` / `expo run:ios` / `expo run:android` / EAS dev build).
- [ ] Verify `isBundleModeEnabled()` from `react-native-worklets` returns `true` on iOS/Android (returns `false` on web, which is expected).
- [ ] Test existing worklets (`app/onboarding/LoadingScreen.tsx`, `app/onboarding/OnboardingPager.tsx`, `lib/haptics.ts`, `lib/onboarding/useAmbientAudio.ts`) and verify Fast Refresh updates worklets without reloading.
- [ ] Check for any regressions from Shared Element Transitions now being enabled by default (can opt out with `reanimated.staticFeatureFlags.ENABLE_SHARED_ELEMENT_TRANSITIONS: false` if needed).
- [ ] Test web build (`npx expo export -p web`) and TypeGPU/WebGPU scenes to make sure `unplugin-typegpu/babel` + Worklets Bundle Mode coexist cleanly.
- [ ] Optionally clean up `runOnJS` in `app/shloka/[id].tsx` if deprecated in favor of `scheduleOnRN` from `react-native-worklets`.

---

## References

- Reanimated 4.9.0 changelog: https://swmansion.com/changelog/reanimated-4-9-0/
- Worklets 0.15.0 changelog: https://swmansion.com/changelog/worklets-0-15-0/
- Worklets Bundle Mode setup: https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup/
- Worklets Bundle Mode known issues (`devBytecode`): https://docs.swmansion.com/react-native-worklets/docs/bundleMode/known-issues/
- Worklets Bundle Mode troubleshooting: https://docs.swmansion.com/react-native-worklets/docs/bundleMode/troubleshooting/
- Software Mansion agent skills (`enable-worklets-bundle-mode`): https://github.com/software-mansion-labs/skills
