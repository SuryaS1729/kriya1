// Native WebGPU stage for the interactive "Partha-Sarathi" gold-dust reveal.
// Mirrors ScriptureStage.tsx: runs on the JS thread (`on: 'js'`) with
// transparent premultiplied compositing over Kriya's BlurBackground.
import type * as images from '@typegpu/kit/images';
import { useScene } from '@typegpu/kit/native/react';
import React, { useCallback, useEffect, useState, type RefObject } from 'react';
import { StyleSheet } from 'react-native';
import { Canvas } from 'react-native-webgpu';
import {
  createParticleRevealScene,
  type ParticleRevealRect,
} from './particleRevealScene';

export interface ParticleRevealController {
  beginDrag(): void;
  updateDrag(targetProgress: number): void;
  endDrag(releaseVelocity: number, shouldCommit: boolean): void;
  commit(): void;
}

export type ParticleRevealStageProps = {
  picture: images.Picture;
  targetRect: ParticleRevealRect;
  canvasWidth: number;
  canvasHeight: number;
  topHalfHeight: number;
  borderRadius?: number;
  finalOpacity?: number;
  isDarkMode: boolean;
  controllerRef?: RefObject<ParticleRevealController | null>;
  onFormed?: () => void;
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
  isDarkMode,
  controllerRef,
  onFormed,
  onError,
}: ParticleRevealStageProps) {
  const [settled, setSettled] = useState(false);
  const handleSettled = useCallback(() => setSettled(true), []);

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
      isDarkMode,
      onFormed,
      onSettled: handleSettled,
    },
    {
      on: 'js',
      paused: settled,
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

  useEffect(() => {
    if (!controllerRef) return;
    if (!send) {
      controllerRef.current = null;
      return;
    }
    controllerRef.current = {
      beginDrag: () => send(({ scene: stage }) => stage.beginDrag()),
      updateDrag: (targetProgress) =>
        send(({ scene: stage }) => stage.updateDrag(targetProgress)),
      endDrag: (releaseVelocity, shouldCommit) =>
        send(({ scene: stage }) => stage.endDrag(releaseVelocity, shouldCommit)),
      commit: () => send(({ scene: stage }) => stage.commit()),
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, send]);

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
