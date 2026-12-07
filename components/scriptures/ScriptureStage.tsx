// 3D stage for the scripture picker: one Filament scene holding every model.
// All models load once; switching slides the current one out and the next
// one in, so no <Model source> ever changes
// (changing it crashes on Expo, react-native-filament#323).
//
// Threading rule: Filament listens to shared values from its render thread,
// and writing a listened-to value from JS runs the listener on the wrong
// runtime (native SIGSEGV). So JS only writes listener-free values
// (targets, drag deltas) and the render thread does all transform writes,
// imperatively through TransformManager.
//
// react-native-worklets-core shared values are mutated via `.value` by design;
// the React Compiler only knows Reanimated's, so opt this file out.
/* eslint-disable react-hooks/immutability, react-compiler/react-compiler */
'use no memo';
import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue, type ISharedValue } from 'react-native-worklets-core';
import {
  Camera,
  DefaultLight,
  FilamentScene,
  FilamentView,
  Light,
  RenderCallbackContext,
  useFilamentContext,
  useModel,
  type RenderCallback,
} from 'react-native-filament';

const IDLE_SPIN = 0.32;      // rad/s while idle
const DRAG_FACTOR = 0.008;   // rad per point dragged
// Switching slides: the old model glides out one side while the new one
// glides in from the other, in the direction of travel.
const SLIDE_DISTANCE = 3.6;  // world units, enough to leave the frame
const SLIDE_SECONDS = 0.5;
const HIDDEN_SCALE = 1e-4;   // never exactly 0 (degenerate normal matrix)

type Shared = {
  yaw: ISharedValue<number>;
  active: ISharedValue<number>;
  prev: ISharedValue<number>;
  xIn: ISharedValue<number>;
  xOut: ISharedValue<number>;
};

function ModelSlot({ index, source, shared }: { index: number; source: number; shared: Shared }) {
  const model = useModel(source);
  const { transformManager } = useFilamentContext();
  const entity = model.state === 'loaded' ? model.rootEntity : undefined;
  const { yaw, active, prev, xIn, xOut } = shared;

  RenderCallbackContext.useRenderCallback(() => {
    'worklet';
    if (entity == null) return;
    const isIn = active.value === index;
    const isOut = !isIn && prev.value === index;
    const s = isIn || isOut ? 1 : HIDDEN_SCALE;
    // Scale, then turn, then slide (each call pre-multiplies, so the slide
    // stays horizontal in world space).
    transformManager.setEntityScale(entity, [s, s, s], false);
    transformManager.setEntityRotation(entity, yaw.value, [0, 1, 0], true);
    transformManager.setEntityPosition(entity, [isIn ? xIn.value : isOut ? xOut.value : 0, 0, 0], true);
  }, [entity, transformManager, index, yaw, active, prev, xIn, xOut]);

  return null;
}

function Stage({ models, activeIndex }: { models: (number | null)[]; activeIndex: number }) {
  // Render-thread owned (the slots read these on the render thread too)
  const yaw = useSharedValue(0);
  const active = useSharedValue(activeIndex);
  const prev = useSharedValue(-1);
  const progress = useSharedValue(1); // 0 → 1 across a slide
  const dir = useSharedValue(1);      // +1: new comes from the right
  const outStart = useSharedValue(0); // where the outgoing model started
  const xIn = useSharedValue(0);
  const xOut = useSharedValue(0);
  // JS written, never listened to
  const wanted = useSharedValue(activeIndex);
  const wantedDir = useSharedValue(1);
  const pendingDrag = useSharedValue(0);
  const dragging = useSharedValue(false);

  // Direction of travel: the shorter way round the carousel.
  const lastIndex = useRef(activeIndex);
  useEffect(() => {
    const n = models.length;
    const forward = (activeIndex - lastIndex.current + n) % n;
    lastIndex.current = activeIndex;
    wantedDir.value = forward <= n / 2 ? 1 : -1;
    wanted.value = activeIndex;
  }, [activeIndex, models.length, wanted, wantedDir]);

  const renderCallback: RenderCallback = useCallback(
    ({ timeSinceLastFrame }) => {
      'worklet';
      const dt = Math.min(timeSinceLastFrame, 1 / 30);

      // Start a slide. Mid-slide taps hand off from wherever the incoming
      // model currently is, so nothing jumps.
      if (wanted.value !== active.value) {
        outStart.value = xIn.value;
        prev.value = active.value;
        active.value = wanted.value;
        dir.value = wantedDir.value;
        progress.value = 0;
      }
      if (progress.value < 1) {
        progress.value = Math.min(1, progress.value + dt / SLIDE_SECONDS);
        const t = progress.value;
        // Ease-out quart: moves the instant you tap, then glides to rest.
        const e = 1 - Math.pow(1 - t, 4);
        xIn.value = dir.value * SLIDE_DISTANCE * (1 - e);
        xOut.value = outStart.value + (-dir.value * SLIDE_DISTANCE - outStart.value) * e;
        if (t >= 1) prev.value = -1;
      }

      const drag = pendingDrag.value;
      if (drag !== 0) pendingDrag.value = 0;
      const spin = dragging.value ? 0 : IDLE_SPIN * dt;
      yaw.value = yaw.value + drag * DRAG_FACTOR + spin;
    },
    [wanted, wantedDir, active, prev, progress, dir, outStart, xIn, xOut, pendingDrag, dragging, yaw]
  );

  const pan = Gesture.Pan()
    .runOnJS(true)
    .onBegin(() => {
      dragging.value = true;
    })
    .onChange(e => {
      pendingDrag.value = pendingDrag.value + e.changeX;
    })
    .onFinalize(() => {
      dragging.value = false;
    });

  const shared: Shared = { yaw, active, prev, xIn, xOut };

  return (
    <GestureDetector gesture={pan}>
      <FilamentView style={styles.fill} renderCallback={renderCallback}>
        <DefaultLight />
        {/* Warm rim light from behind to outline the gold */}
        <Light type="directional" intensity={40_000} colorKelvin={3_200} direction={[-0.6, -0.3, -0.75]} />
        {models.map((source, i) =>
          source == null ? null : <ModelSlot key={i} index={i} source={source} shared={shared} />
        )}
        <Camera cameraPosition={[0, 0.19, 4.0]} cameraTarget={[0, -0.05, 0]} />
      </FilamentView>
    </GestureDetector>
  );
}

export function ScriptureStage({
  models,
  activeIndex,
  style,
}: {
  models: (number | null)[];
  activeIndex: number;
  style?: ViewStyle;
}) {
  return (
    <View style={[styles.fill, style]}>
      <FilamentScene>
        <Stage models={models} activeIndex={activeIndex} />
      </FilamentScene>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
