// Web WebGPU stage for the interactive "Partha-Sarathi" gold-dust reveal,
// running the exact same TypeGPU scene via `@typegpu/kit/web`.
import * as web from '@typegpu/kit/web';
import React, { useEffect, useRef } from 'react';
import {
  createParticleRevealScene,
  type ParticleRevealScene,
} from './particleRevealScene';
import type { ParticleRevealStageProps } from './ParticleRevealStage';

const ParticleRevealStage = React.memo(function ParticleRevealStage({
  picture,
  targetRect,
  canvasWidth,
  canvasHeight,
  topHalfHeight,
  borderRadius = 12,
  finalOpacity = 0.9,
  isDarkMode,
  controllerRef,
  onFormed,
  onError,
}: ParticleRevealStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostedRef = useRef<web.Hosted<ParticleRevealScene> | null>(null);
  const settledRef = useRef(false);
  const onFormedRef = useRef(onFormed);
  const onErrorRef = useRef(onError);
  const controllerRefLocal = useRef(controllerRef);

  useEffect(() => {
    onFormedRef.current = onFormed;
  }, [onFormed]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    controllerRefLocal.current = controllerRef;
  }, [controllerRef]);

  const initialOptionsRef = useRef({
    picture,
    targetRect,
    canvasWidth,
    canvasHeight,
    topHalfHeight,
    borderRadius,
    finalOpacity,
    isDarkMode,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof navigator === 'undefined' || !('gpu' in navigator)) {
      onErrorRef.current?.();
      return;
    }

    settledRef.current = false;

    const hosted = web.host(
      createParticleRevealScene,
      {
        ...initialOptionsRef.current,
        onFormed: () => onFormedRef.current?.(),
        onSettled: () => {
          settledRef.current = true;
          hostedRef.current?.pause();
        },
      },
      {
        canvas,
        alphaMode: 'premultiplied',
        maxPixelRatio: 2,
        onError: (err) => {
          if (__DEV__) {
            console.warn('[ParticleRevealStage] WebGPU scene error:', err);
          }
          onErrorRef.current?.();
        },
      },
    );
    hostedRef.current = hosted;

    const targetRef = controllerRefLocal.current;
    if (targetRef) {
      targetRef.current = {
        beginDrag: () => hosted.send(({ scene }) => scene.beginDrag()),
        updateDrag: (targetProgress) =>
          hosted.send(({ scene }) => scene.updateDrag(targetProgress)),
        endDrag: (releaseVelocity, shouldCommit) =>
          hosted.send(({ scene }) => scene.endDrag(releaseVelocity, shouldCommit)),
        commit: () => hosted.send(({ scene }) => scene.commit()),
      };
    }

    const onVisibilityChange = () => {
      if (document.hidden || settledRef.current) hosted.pause();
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
        { x, y, width, height },
        canvasWidth,
        canvasHeight,
        topHalfHeight,
        isDarkMode,
      ),
    );
  }, [x, y, width, height, canvasWidth, canvasHeight, topHalfHeight, isDarkMode]);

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

export default ParticleRevealStage;
