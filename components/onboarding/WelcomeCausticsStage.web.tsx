// Web WebGPU stage for Kriya's Sacred Water Caustics & sparse gold motes,
// running the exact same TypeGPU scene via `@typegpu/kit/web`.
import * as web from '@typegpu/kit/web';
import React, { useEffect, useRef } from 'react';
import {
  createWelcomeCausticsScene,
  type WelcomeCausticsScene,
} from './welcomeCausticsScene';
import type { WelcomeCausticsStageProps } from './WelcomeCausticsStage';

const WelcomeCausticsStage = React.memo(function WelcomeCausticsStage({
  canvasWidth,
  canvasHeight,
  ctaCenterX,
  ctaCenterY,
  isDarkMode,
  maxFps = 60,
  controllerRef,
  onFocusPullComplete,
  onError,
}: WelcomeCausticsStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostedRef = useRef<web.Hosted<WelcomeCausticsScene> | null>(null);
  const maxFpsRef = useRef(maxFps);
  const onCompleteRef = useRef(onFocusPullComplete);
  const onErrorRef = useRef(onError);
  const controllerRefLocal = useRef(controllerRef);

  useEffect(() => {
    maxFpsRef.current = maxFps;
  }, [maxFps]);

  useEffect(() => {
    onCompleteRef.current = onFocusPullComplete;
  }, [onFocusPullComplete]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    controllerRefLocal.current = controllerRef;
  }, [controllerRef]);

  const initialOptionsRef = useRef({
    canvasWidth,
    canvasHeight,
    ctaCenterX,
    ctaCenterY,
    isDarkMode,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof navigator === 'undefined' || !('gpu' in navigator)) {
      onErrorRef.current?.();
      return;
    }

    const hosted = web.host(
      createWelcomeCausticsScene,
      {
        ...initialOptionsRef.current,
        onFocusPullComplete: () => onCompleteRef.current?.(),
      },
      {
        canvas,
        alphaMode: 'premultiplied',
        maxPixelRatio: 1.25,
        maxRate: () => maxFpsRef.current,
        onError: (err) => {
          if (__DEV__) {
            console.warn('[WelcomeCausticsStage] WebGPU scene error:', err);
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
        addRipple: (x, y, strength) =>
          hosted.send(({ scene }) => scene.addRipple(x, y, strength)),
        beginFocusPull: (originX, originY) =>
          hosted.send(({ scene }) => scene.beginFocusPull(originX, originY)),
        setSlideProgress: (progress) =>
          hosted.send(({ scene }) => scene.setSlideProgress(progress)),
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

  useEffect(() => {
    hostedRef.current?.send(({ scene }) =>
      scene.updateLayout(
        canvasWidth,
        canvasHeight,
        ctaCenterX,
        ctaCenterY,
        isDarkMode,
      ),
    );
  }, [canvasWidth, canvasHeight, ctaCenterX, ctaCenterY, isDarkMode]);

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

export default WelcomeCausticsStage;
