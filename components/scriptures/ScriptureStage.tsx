// 3D stage for the scripture picker, powered by react-native-webgpu + @typegpu/kit.
// Uses a persistent shared TgpuRoot (pre-warmed from My Journey) so models, baked
// IBL, and compiled GPU pipelines stay warm across visits and render on frame 1.
import { host, type Hosted } from '@typegpu/kit/native/host';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PixelRatio, StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Canvas, type CanvasRef } from 'react-native-webgpu';
import type { TgpuRoot } from 'typegpu';
import { useIsScreenFocused } from '../../lib/useIsScreenFocused';
import { createScriptureScene, type ScriptureScene } from './scriptureScene';
import { getScriptureRoot, getScriptureRootSync } from './scriptureWarmup';

const REVEAL_EASE = Easing.bezier(0.23, 1, 0.32, 1);

export function ScriptureStage({
  models,
  activeIndex,
  style,
  onError,
}: {
  models: (number | null)[];
  activeIndex: number;
  style?: ViewStyle;
  onError?: () => void;
}) {
  const isFocused = useIsScreenFocused();
  const reducedMotion = useReducedMotion();
  const [root, setRoot] = useState<TgpuRoot | null>(() => getScriptureRootSync());
  const [canvasEl, setCanvasEl] = useState<CanvasRef | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [hosted, setHosted] = useState<Hosted<ScriptureScene> | null>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');

  const modelsRef = useRef(models);
  const initialIndexRef = useRef(activeIndex);
  const initialSizeRef = useRef<{ width: number; height: number } | null>(null);
  const onErrorRef = useRef(onError);
  const revealedRef = useRef(false);
  const opacity = useSharedValue(0);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const canvasRef = useCallback((node: CanvasRef | null) => {
    setCanvasEl(node);
  }, []);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      if (!initialSizeRef.current) {
        initialSizeRef.current = { width, height };
      }
      setSize((prev) =>
        prev && prev.width === width && prev.height === height ? prev : { width, height },
      );
    }
  }, []);

  useEffect(() => {
    if (root) return;
    let alive = true;
    getScriptureRoot()
      .then((next) => {
        if (alive) setRoot(next);
      })
      .catch((err) => {
        if (__DEV__) console.warn('[ScriptureStage] GPU root init failed:', err);
        if (alive) onErrorRef.current?.();
      });
    return () => {
      alive = false;
    };
  }, [root]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  // Host the scene once root, canvas, and layout dimensions are available.
  const hasSize = size !== null;

  useEffect(() => {
    const initialSize = initialSizeRef.current;
    if (!root || !canvasEl || !hasSize || !initialSize) return;
    const context = canvasEl.getContext('webgpu');
    if (!context) {
      onErrorRef.current?.();
      return;
    }

    revealedRef.current = false;
    opacity.set(0);

    const nextHosted = host(
      createScriptureScene,
      { models: modelsRef.current, initialIndex: initialIndexRef.current },
      {
        on: 'js',
        root,
        context,
        width: initialSize.width,
        height: initialSize.height,
        pixelRatio: PixelRatio.get(),
        maxPixelRatio: 2,
        alphaMode: 'premultiplied',
        onFrame: () => {
          if (revealedRef.current) return;
          revealedRef.current = true;
          opacity.set(
            reducedMotion ? 1 : withTiming(1, { duration: 180, easing: REVEAL_EASE }),
          );
        },
        onError: (err) => {
          if (__DEV__) console.warn('[ScriptureStage] WebGPU scene error:', err);
          onErrorRef.current?.();
        },
      },
    );
    setHosted(nextHosted);

    return () => {
      setHosted(null);
      nextHosted.destroy();
    };
  }, [root, canvasEl, hasSize, opacity, reducedMotion]);

  useEffect(() => {
    if (hosted && size) {
      hosted.resize(size.width, size.height);
    }
  }, [hosted, size]);

  const paused = !isFocused || !appActive;
  useEffect(() => {
    if (!hosted) return;
    if (paused) hosted.pause();
    else hosted.resume();
  }, [hosted, paused]);

  const send = hosted?.send;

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

  const revealStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
  }));

  return (
    <View style={[styles.fill, style]}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.fill, revealStyle]}>
          <Canvas ref={canvasRef} onLayout={handleLayout} style={styles.fill} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
