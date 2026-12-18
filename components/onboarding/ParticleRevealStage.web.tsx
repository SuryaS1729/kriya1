// Web WebGPU stage for the "Partha-Sarathi" gold-dust particle reveal,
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
  durationMs = 3600,
  isDarkMode,
  onError,
}: ParticleRevealStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostedRef = useRef<web.Hosted<ParticleRevealScene> | null>(null);
  const initialOptionsRef = useRef({
    picture,
    targetRect,
    canvasWidth,
    canvasHeight,
    topHalfHeight,
    borderRadius,
    finalOpacity,
    durationMs,
    isDarkMode,
  });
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
      createParticleRevealScene,
      initialOptionsRef.current,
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

    return () => {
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
