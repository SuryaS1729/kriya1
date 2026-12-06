// 3D stage for the scripture picker: one Filament scene holding every model.
// All models load once; switching springs the current one down, swaps, and
// springs the next one up with a whirl, so no <Model source> ever changes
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
import { useCallback, useEffect } from 'react';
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
const WHIRL = 4.2;           // extra rad/s when a new model arrives, decays
const WHIRL_DECAY = 2.4;     // 1/s
const SPRING_K = 170;        // scale spring stiffness
const SPRING_C = 17;         // damping (ratio ≈0.65: a small, soft overshoot)
const SWAP_DELAY_MS = 200;   // time to shrink before swapping models
const HIDDEN_SCALE = 1e-4;   // never exactly 0 (degenerate normal matrix)

type Shared = {
  yaw: ISharedValue<number>;
  scale: ISharedValue<number>;
  active: ISharedValue<number>;
};

function ModelSlot({ index, source, shared }: { index: number; source: number; shared: Shared }) {
  const model = useModel(source);
  const { transformManager } = useFilamentContext();
  const entity = model.state === 'loaded' ? model.rootEntity : undefined;
  const { yaw, scale, active } = shared;

  RenderCallbackContext.useRenderCallback(() => {
    'worklet';
    if (entity == null) return;
    const s = active.value === index ? Math.max(scale.value, HIDDEN_SCALE) : HIDDEN_SCALE;
    transformManager.setEntityScale(entity, [s, s, s], false);
    transformManager.setEntityRotation(entity, yaw.value, [0, 1, 0], true);
  }, [entity, transformManager, index, yaw, scale, active]);

  return null;
}

function Stage({ models, activeIndex }: { models: (number | null)[]; activeIndex: number }) {
  // Render-thread owned
  const yaw = useSharedValue(0);
  const scale = useSharedValue(0);
  const scaleVel = useSharedValue(0);
  const whirl = useSharedValue(WHIRL);
  // JS written, never listened to
  const active = useSharedValue(activeIndex);
  const scaleTarget = useSharedValue(1);
  const whirlKick = useSharedValue(0);
  const pendingDrag = useSharedValue(0);
  const dragging = useSharedValue(false);

  // Shrink, swap, grow. Rapid taps just retarget the pending swap.
  useEffect(() => {
    if (active.value === activeIndex) return;
    scaleTarget.value = 0;
    const id = setTimeout(() => {
      active.value = activeIndex;
      scaleTarget.value = 1;
      whirlKick.value = WHIRL;
    }, SWAP_DELAY_MS);
    return () => clearTimeout(id);
  }, [activeIndex, active, scaleTarget, whirlKick]);

  const renderCallback: RenderCallback = useCallback(
    ({ timeSinceLastFrame }) => {
      'worklet';
      const dt = Math.min(timeSinceLastFrame, 1 / 30);

      // Scale spring toward target
      const a = SPRING_K * (scaleTarget.value - scale.value) - SPRING_C * scaleVel.value;
      scaleVel.value = scaleVel.value + a * dt;
      scale.value = Math.max(0, scale.value + scaleVel.value * dt);

      // Whirl: a decaying burst of spin when a model arrives
      if (whirlKick.value !== 0) {
        whirl.value = whirlKick.value;
        whirlKick.value = 0;
      }
      whirl.value = whirl.value * Math.exp(-WHIRL_DECAY * dt);

      const drag = pendingDrag.value;
      if (drag !== 0) pendingDrag.value = 0;
      const spin = dragging.value ? 0 : (IDLE_SPIN + whirl.value) * dt;
      yaw.value = yaw.value + drag * DRAG_FACTOR + spin;
    },
    [scaleTarget, scale, scaleVel, whirlKick, whirl, pendingDrag, dragging, yaw]
  );

  const pan = Gesture.Pan()
    .runOnJS(true)
    .onBegin(() => {
      dragging.value = true;
      whirlKick.value = 0.0001; // cancel any whirl so the model follows the finger
    })
    .onChange(e => {
      pendingDrag.value = pendingDrag.value + e.changeX;
    })
    .onFinalize(() => {
      dragging.value = false;
    });

  const shared: Shared = { yaw, scale, active };

  return (
    <GestureDetector gesture={pan}>
      <FilamentView style={styles.fill} renderCallback={renderCallback}>
        <DefaultLight />
        {/* Warm rim light from behind to outline the gold */}
        <Light type="directional" intensity={40_000} colorKelvin={3_200} direction={[-0.6, -0.3, -0.75]} />
        {models.map((source, i) =>
          source == null ? null : <ModelSlot key={i} index={i} source={source} shared={shared} />
        )}
        <Camera cameraPosition={[0, 0.25, 5.4]} cameraTarget={[0, -0.05, 0]} />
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
