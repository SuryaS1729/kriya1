// Native WebGPU stage for the "Partha-Sarathi" gold-dust particle reveal.
// Mirrors ScriptureStage.tsx: runs on the JS thread (`on: 'js'`) with
// transparent premultiplied compositing over Kriya's BlurBackground.
import type * as images from '@typegpu/kit/images';
import { useScene } from '@typegpu/kit/native/react';
import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { Canvas } from 'react-native-webgpu';
import {
  createParticleRevealScene,
  type ParticleRevealRect,
} from './particleRevealScene';

export type ParticleRevealStageProps = {
  picture: images.Picture;
  targetRect: ParticleRevealRect;
  canvasWidth: number;
  canvasHeight: number;
  topHalfHeight: number;
  borderRadius?: number;
  finalOpacity?: number;
  durationMs?: number;
  isDarkMode: boolean;
  onError?: () => void;
};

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
  const { canvas, scene, error } = useScene(
    createParticleRevealScene,
    {
      picture,
      targetRect,
      canvasWidth,
      canvasHeight,
      topHalfHeight,
      borderRadius,
      finalOpacity,
      durationMs,
      isDarkMode,
    },
    {
      on: 'js',
      alphaMode: 'premultiplied',
      maxPixelRatio: 2,
    },
  );

  useEffect(() => {
    if (!error) return;
    if (__DEV__) {
      console.warn('[ParticleRevealStage] WebGPU scene error:', error);
    }
    onError?.();
  }, [error, onError]);

  const send = scene?.send;
  const { x, y, width, height } = targetRect;

  useEffect(() => {
    send?.(({ scene: stage }) =>
      stage.updateLayout(
        { x, y, width, height },
        canvasWidth,
        canvasHeight,
        topHalfHeight,
        isDarkMode,
      ),
    );
  }, [send, x, y, width, height, canvasWidth, canvasHeight, topHalfHeight, isDarkMode]);

  return (
    <Canvas
      {...canvas}
      style={[styles.canvas, { width: canvasWidth, height: canvasHeight }]}
    />
  );
});

export default ParticleRevealStage;

const styles = StyleSheet.create({
  canvas: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
});
