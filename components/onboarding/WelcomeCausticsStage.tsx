// Native WebGPU stage for Kriya's Sacred Water Caustics & sparse gold motes.
// Runs on the JS thread (`on: 'js'`) with transparent premultiplied compositing
// right above BlurBackground + slate overlay.
import { useScene } from '@typegpu/kit/native/react';
import React, { useEffect, useRef, type RefObject } from 'react';
import { StyleSheet } from 'react-native';
import { Canvas } from 'react-native-webgpu';
import { createWelcomeCausticsScene } from './welcomeCausticsScene';

export interface WelcomeCausticsController {
  setPressed(pressed: boolean): void;
  addRipple(x: number, y: number, strength?: number): void;
  beginFocusPull(originX?: number, originY?: number): void;
  setSlideProgress(progress: number): void;
}

export type WelcomeCausticsStageProps = {
  canvasWidth: number;
  canvasHeight: number;
  ctaCenterX: number;
  ctaCenterY: number;
  isDarkMode: boolean;
  /** Caps GPU frame rate (e.g., 60 on Welcome, 30 in ambient slide mode). */
  maxFps?: number;
  controllerRef?: RefObject<WelcomeCausticsController | null>;
  onFocusPullComplete?: () => void;
  onError?: () => void;
};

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
  const maxFpsRef = useRef(maxFps);
  useEffect(() => {
    maxFpsRef.current = maxFps;
  }, [maxFps]);

  const { canvas, scene, error } = useScene(
    createWelcomeCausticsScene,
    {
      canvasWidth,
      canvasHeight,
      ctaCenterX,
      ctaCenterY,
      isDarkMode,
      onFocusPullComplete,
    },
    {
      on: 'js',
      alphaMode: 'premultiplied',
      maxPixelRatio: 1.25,
      maxRate: () => maxFpsRef.current,
    },
  );

  useEffect(() => {
    if (!error) return;
    if (__DEV__) {
      console.warn('[WelcomeCausticsStage] WebGPU scene error:', error);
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
      addRipple: (x, y, strength) =>
        send(({ scene: stage }) => stage.addRipple(x, y, strength)),
      beginFocusPull: (originX, originY) =>
        send(({ scene: stage }) => stage.beginFocusPull(originX, originY)),
      setSlideProgress: (progress) =>
        send(({ scene: stage }) => stage.setSlideProgress(progress)),
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, send]);

  useEffect(() => {
    send?.(({ scene: stage }) =>
      stage.updateLayout(
        canvasWidth,
        canvasHeight,
        ctaCenterX,
        ctaCenterY,
        isDarkMode,
      ),
    );
  }, [send, canvasWidth, canvasHeight, ctaCenterX, ctaCenterY, isDarkMode]);

  return (
    <Canvas
      {...canvas}
      style={[styles.canvas, { width: canvasWidth, height: canvasHeight }]}
    />
  );
});

export default WelcomeCausticsStage;

const styles = StyleSheet.create({
  canvas: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
});
