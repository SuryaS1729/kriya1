// Web WebGPU stage for Kriya's sacred cymatic welcome rings & aperture morph,
// running the exact same TypeGPU scene via `@typegpu/kit/web`.
import * as web from '@typegpu/kit/web';
import React, { useEffect, useRef } from 'react';
import {
  createWelcomeCymaticScene,
  type WelcomeCymaticScene,
} from './welcomeCymaticScene';
import type { WelcomeCymaticStageProps } from './WelcomeCymaticStage';

const WelcomeCymaticStage = React.memo(function WelcomeCymaticStage({
  canvasWidth,
  canvasHeight,
  welcomeCenterX,
  welcomeCenterY,
  welcomeRadius,
  targetRect,
  targetBorderRadius = 16,
  isDarkMode,
  controllerRef,
  onMorphComplete,
  onError,
}: WelcomeCymaticStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostedRef = useRef<web.Hosted<WelcomeCymaticScene> | null>(null);
  const onMorphCompleteRef = useRef(onMorphComplete);
  const onErrorRef = useRef(onError);
  const controllerRefLocal = useRef(controllerRef);

  useEffect(() => {
    onMorphCompleteRef.current = onMorphComplete;
  }, [onMorphComplete]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    controllerRefLocal.current = controllerRef;
  }, [controllerRef]);

  const initialOptionsRef = useRef({
    canvasWidth,
    canvasHeight,
    welcomeCenterX,
    welcomeCenterY,
    welcomeRadius,
    targetRect,
    targetBorderRadius,
    isDarkMode,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof navigator === 'undefined' || !('gpu' in navigator)) {
      onErrorRef.current?.();
      return;
    }

    const hosted = web.host(
      createWelcomeCymaticScene,
      {
        ...initialOptionsRef.current,
        onMorphComplete: () => onMorphCompleteRef.current?.(),
      },
      {
        canvas,
        alphaMode: 'premultiplied',
        maxPixelRatio: 2,
        onError: (err) => {
          if (__DEV__) {
            console.warn('[WelcomeCymaticStage] WebGPU scene error:', err);
          }
          onErrorRef.current?.();
        },
      },
    );
    hostedRef.current = hosted;

    const targetRef = controllerRefLocal.current;
    if (targetRef) {
      targetRef.current = {
        setPressed: (pressed) => hosted.send(({ scene }) => scene.setPressed(pressed)),
        beginMorph: () => hosted.send(({ scene }) => scene.beginMorph()),
      };
    }

    const onVisibilityChange = () => {
      if (document.hidden) hosted.pause();
      else hosted.resume();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (targetRef) targetRef.current = null;
      hosted.destroy();
      hostedRef.current = null;
    };
  }, []);

  const { x, y, width, height } = targetRect;

  useEffect(() => {
    hostedRef.current?.send(({ scene }) =>
      scene.updateLayout(
        canvasWidth,
        canvasHeight,
        welcomeCenterX,
        welcomeCenterY,
        welcomeRadius,
        { x, y, width, height },
        targetBorderRadius,
        isDarkMode,
      ),
    );
  }, [
    canvasWidth,
    canvasHeight,
    welcomeCenterX,
    welcomeCenterY,
    welcomeRadius,
    x,
    y,
    width,
    height,
    targetBorderRadius,
    isDarkMode,
  ]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: canvasWidth,
        height: canvasHeight,
        pointerEvents: 'none',
        display: 'block',
      }}
    />
  );
});

export default WelcomeCymaticStage;
