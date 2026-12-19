import { useCallback, useEffect, useRef } from 'react';
import { useAudioPlayer } from 'expo-audio';
import {
  useSharedValue,
  withTiming,
  useAnimatedReaction,
  cancelAnimation,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  AMBIENT_AUDIO_URL,
  AUDIO_FADE_IN_DURATION,
  AUDIO_FADE_OUT_DURATION,
  AUDIO_INITIAL_VOLUME,
  AUDIO_START_DELAY,
  AUDIO_TARGET_VOLUME,
  AUDIO_DUCK_RATIO,
  AUDIO_DUCK_DURATION,
} from './constants';

const VOLUME_EPSILON = 0.015;

/**
 * Custom hook that manages ambient audio with smooth Reanimated-driven
 * volume fading (replaces the old setInterval approach).
 */
export function useAmbientAudio() {
  const audioPlayer = useAudioPlayer(AMBIENT_AUDIO_URL);
  const isMountedRef = useRef(true);
  const hasStartedRef = useRef(false);
  const fadeOutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Shared value drives the volume; Reanimated interpolates it frame-by-frame.
  const volume = useSharedValue(0);
  const lastAppliedVolume = useSharedValue(-1);

  // Bridge from UI thread → JS thread to update the native player volume.
  const applyVolume = useCallback(
    (v: number) => {
      if (!audioPlayer || !isMountedRef.current) return;
      try {
        audioPlayer.volume = Math.max(0, Math.min(v, 1));
      } catch {
        // Player may be released during teardown.
      }
    },
    [audioPlayer],
  );

  const pausePlayer = useCallback(() => {
    if (!audioPlayer) return;
    try {
      audioPlayer.pause();
    } catch {
      // Already released.
    }
  }, [audioPlayer]);

  // React to volume shared-value changes, skipping initial mount and
  // throttling insignificant deltas to reduce UI→JS bridge calls.
  useAnimatedReaction(
    () => volume.value,
    (current, previous) => {
      if (previous === null) return;
      const isEndpoint = current === 0 || current === AUDIO_TARGET_VOLUME;
      if (!isEndpoint && Math.abs(current - lastAppliedVolume.value) < VOLUME_EPSILON) {
        return;
      }
      lastAppliedVolume.value = current;
      scheduleOnRN(applyVolume, current);
    },
  );

  // Start ambient audio after a short delay.
  useEffect(() => {
    isMountedRef.current = true;

    if (!audioPlayer || hasStartedRef.current) return;

    const timer = setTimeout(() => {
      if (!isMountedRef.current || !audioPlayer) return;

      hasStartedRef.current = true;
      audioPlayer.loop = true;
      audioPlayer.volume = AUDIO_INITIAL_VOLUME;
      audioPlayer.play();

      // Animate volume from initial → target using Reanimated.
      volume.value = AUDIO_INITIAL_VOLUME;
      lastAppliedVolume.value = AUDIO_INITIAL_VOLUME;
      volume.value = withTiming(AUDIO_TARGET_VOLUME, {
        duration: AUDIO_FADE_IN_DURATION,
      });
    }, AUDIO_START_DELAY);

    return () => clearTimeout(timer);
  }, [audioPlayer, volume, lastAppliedVolume]);

  // Cleanup on unmount — pause BEFORE marking unmounted so pause actually runs.
  useEffect(() => {
    return () => {
      if (fadeOutTimerRef.current) {
        clearTimeout(fadeOutTimerRef.current);
        fadeOutTimerRef.current = null;
      }
      cancelAnimation(volume);
      pausePlayer();
      isMountedRef.current = false;
    };
  }, [volume, pausePlayer]);

  /**
   * Lower the ambient bed while something with its own sound plays
   * (the Voice Dictations demo video), then bring it back.
   */
  const setDucked = useCallback(
    (ducked: boolean) => {
      if (!hasStartedRef.current) return;
      if (fadeOutTimerRef.current) {
        clearTimeout(fadeOutTimerRef.current);
        fadeOutTimerRef.current = null;
      }
      volume.set(
        withTiming(
          ducked ? AUDIO_TARGET_VOLUME * AUDIO_DUCK_RATIO : AUDIO_TARGET_VOLUME,
          { duration: AUDIO_DUCK_DURATION },
        ),
      );
    },
    [volume],
  );

  /** Smoothly fade out audio then pause the player. */
  const fadeOut = useCallback(() => {
    if (!audioPlayer) return;
    if (fadeOutTimerRef.current) {
      clearTimeout(fadeOutTimerRef.current);
    }

    volume.value = withTiming(0, { duration: AUDIO_FADE_OUT_DURATION });

    // Pause after the fade completes.
    fadeOutTimerRef.current = setTimeout(() => {
      fadeOutTimerRef.current = null;
      if (isMountedRef.current) pausePlayer();
    }, AUDIO_FADE_OUT_DURATION + 50);
  }, [audioPlayer, volume, pausePlayer]);

  return { fadeOut, setDucked, audioPlayer };
}
