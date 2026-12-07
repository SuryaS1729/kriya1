// 3D stage for the scripture picker, powered by react-native-webgpu + @typegpu/kit.
// Runs on the JS thread (`on: 'js'`) so no Worklets Bundle Mode patches are needed,
// handles AppState pause/resume and layout resize automatically, and composites
// transparently (`alphaMode: 'premultiplied'`) over Kriya's BlurBackground.
import { useScene } from '@typegpu/kit/native/react';
import { useEffect, useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Canvas } from 'react-native-webgpu';
import { createScriptureScene } from './scriptureScene';

export function ScriptureStage({
  models,
  activeIndex,
  style,
}: {
  models: (number | null)[];
  activeIndex: number;
  style?: ViewStyle;
}) {
  const { canvas, scene, error } = useScene(
    createScriptureScene,
    { models, initialIndex: activeIndex },
    {
      on: 'js',
      alphaMode: 'premultiplied',
      maxPixelRatio: 2,
    },
  );

  useEffect(() => {
    if (error && __DEV__) {
      console.warn('[ScriptureStage] WebGPU scene error:', error);
    }
  }, [error]);

  const send = scene?.send;

  useEffect(() => {
    send?.(({ scene: stage }) => stage.setActiveIndex(activeIndex));
  }, [send, activeIndex]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .onBegin(() => {
          send?.(({ scene: stage }) => stage.beginDrag());
        })
        .onChange((e) => {
          send?.(({ scene: stage }) => stage.dragBy(e.changeX));
        })
        .onFinalize(() => {
          send?.(({ scene: stage }) => stage.endDrag());
        }),
    [send],
  );

  return (
    <View style={[styles.fill, style]}>
      <GestureDetector gesture={pan}>
        <Canvas {...canvas} style={styles.fill} />
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
