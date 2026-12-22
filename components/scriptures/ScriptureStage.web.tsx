// Web 3D stage for the scripture picker, running the exact same TypeGPU Kit
// scene as native via `@typegpu/kit/web`.
import * as web from '@typegpu/kit/web';
import { useEffect, useRef } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { createScriptureScene, type ScriptureScene } from './scriptureScene';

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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostedRef = useRef<web.Hosted<ScriptureScene> | null>(null);
  const initialIndexRef = useRef(activeIndex);
  const modelsRef = useRef(models);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof navigator === 'undefined' || !('gpu' in navigator)) {
      onErrorRef.current?.();
      return;
    }

    const hosted = web.host(
      createScriptureScene,
      { models: modelsRef.current, initialIndex: initialIndexRef.current },
      {
        canvas,
        alphaMode: 'premultiplied',
        maxPixelRatio: 2,
        onError: (err) => {
          if (__DEV__) console.warn('[ScriptureStage] WebGPU scene error:', err);
          onErrorRef.current?.();
        },
      },
    );
    hostedRef.current = hosted;

    let dragging = false;
    let lastX = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      canvas.setPointerCapture(e.pointerId);
      hosted.send(({ scene }) => scene.beginDrag());
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      hosted.send(({ scene }) => scene.dragBy(dx));
    };
    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      hosted.send(({ scene }) => scene.endDrag());
    };

    const onVisibilityChange = () => {
      if (document.hidden) hosted.pause();
      else hosted.resume();
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      hosted.destroy();
      hostedRef.current = null;
    };
  }, []);

  useEffect(() => {
    hostedRef.current?.send(({ scene }) => scene.setActiveIndex(activeIndex));
  }, [activeIndex]);

  return (
    <View style={[styles.fill, style]}>
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          touchAction: 'none',
          cursor: 'grab',
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
