// Native WebGPU stage for Kriya's sacred cymatic welcome rings & aperture morph.
// Mirrors ParticleRevealStage.tsx: runs on the JS thread (`on: 'js'`) with
// transparent premultiplied compositing over Kriya's BlurBackground.
import { useScene } from '@typegpu/kit/native/react';
import React, { useEffect, type RefObject } from 'react';
import { StyleSheet } from 'react-native';
import { Canvas } from 'react-native-webgpu';
import {
  createWelcomeCymaticScene,
  type WelcomeCymaticRect,
} from './welcomeCymaticScene';

export interface WelcomeCymaticController {
  setPressed(pressed: boolean): void;
  beginMorph(): void;
}

export type WelcomeCymaticStageProps = {
  canvasWidth: number;
  canvasHeight: number;
  welcomeCenterX: number;
  welcomeCenterY: number;
  welcomeRadius: number;
  targetRect: WelcomeCymaticRect;
  targetBorderRadius?: number;
  isDarkMode: boolean;
  controllerRef?: RefObject<WelcomeCymaticController | null>;
  onMorphComplete?: () => void;
  onError?: () => void;
};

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
  const { canvas, scene, error } = useScene(
    createWelcomeCymaticScene,
    {
      canvasWidth,
      canvasHeight,
      welcomeCenterX,
      welcomeCenterY,
      welcomeRadius,
      targetRect,
      targetBorderRadius,
      isDarkMode,
      onMorphComplete,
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
      console.warn('[WelcomeCymaticStage] WebGPU scene error:', error);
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
      setPressed: (pressed) => send(({ scene: stage }) => stage.setPressed(pressed)),
      beginMorph: () => send(({ scene: stage }) => stage.beginMorph()),
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, send]);

  const { x, y, width, height } = targetRect;

  useEffect(() => {
    send?.(({ scene: stage }) =>
      stage.updateLayout(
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
    send,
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
    <Canvas
      {...canvas}
      style={[styles.canvas, { width: canvasWidth, height: canvasHeight }]}
    />
  );
});

export default WelcomeCymaticStage;

const styles = StyleSheet.create({
  canvas: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
});
