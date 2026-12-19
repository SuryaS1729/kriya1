import { useCallback, useEffect } from 'react';
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Presets,
  Settings,
  HapticSupport,
  RealtimeComposerStrategy,
  usePatternComposer,
  useRealtimeComposer,
  type Pattern,
} from 'react-native-pulsar';
import { scheduleOnRN } from 'react-native-worklets';

// Rich Pulsar patterns only render well on iPhones (Core Haptics) and on
// Android devices reporting ADVANCED_SUPPORT (precise actuators +
// composition primitives). Elsewhere they collapse into similar buzzes, so
// those devices keep the tuned system haptics instead.
function detectRichHaptics(): boolean {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'ios') return true;
  try {
    const level = Settings.getHapticsSupportLevel();
    if (__DEV__) {
      console.log(`[haptics] Pulsar support level: ${HapticSupport[level]} (${level})`);
    }
    if (level >= HapticSupport.ADVANCED_SUPPORT) {
      // Combine Envelope API (smooth continuous pull) with discrete primitives
      // (crisp grain ticks & detents) on capable Android hardware.
      Settings.setRealtimeComposerStrategy(
        RealtimeComposerStrategy.ENVELOPE_WITH_DISCRETE_PRIMITIVES
      );
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Checked once at startup. */
const RICH_HAPTICS = detectRichHaptics();

/**
 * Success haptic for completing tasks, successful operations
 */
export const taskCompleteHaptic = () => {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
};

/**
 * Light haptic for selections, toggles, minor interactions
 */
export const selectionHaptic = () => {
  Haptics.selectionAsync();
};

/**
 * Light impact haptic for button presses, navigation
 */
export const buttonPressHaptic = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
};

/**
 * Error haptic for deletions, failed operations
 */
export const errorHaptic = () => {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
};

/**
 * Medium impact haptic for significant interactions
 */
export const mediumImpactHaptic = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
};

const heavyImpactHaptic = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
};

/**
 * Soft impact haptic for gentle interactions
 */
export const softImpactHaptic = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
};

// ─── Pulsar: signature moments ─────────────────────────────────────
// Reserved for meaningful, infrequent moments. Everyday taps stay on the
// light system haptics above.

/**
 * Task completed → next shloka unlocked. A crisp tap with a short, soft
 * tail, like a small bell settling. Used with a hook because custom
 * patterns are parsed once per component.
 */
const TASK_DONE_PATTERN: Pattern = {
  discretePattern: [{ time: 0, amplitude: 0.85, frequency: 0.75 }],
  continuousPattern: {
    amplitude: [
      { time: 0, value: 0 },
      { time: 20, value: 0.3 },
      { time: 180, value: 0 },
    ],
    frequency: [
      { time: 0, value: 0.35 },
      { time: 180, value: 0.2 },
    ],
  },
};

export const useTaskDoneHaptic = () => {
  // The hook always runs (hooks can't be conditional) but only parses the
  // pattern on rich devices.
  const { play } = usePatternComposer(RICH_HAPTICS ? TASK_DONE_PATTERN : undefined);
  return useCallback(() => {
    if (RICH_HAPTICS) play();
    else taskCompleteHaptic();
  }, [play]);
};

/** Focus session finished after a full sit — rare, so it may be rich. */
export const focusCompleteHaptic = () => {
  if (RICH_HAPTICS) Presets.bellToll();
  else taskCompleteHaptic();
};

/** Verse bookmarked: a short "pressed in" stamp, lighter than a success. */
export const bookmarkHaptic = () => {
  if (RICH_HAPTICS) Presets.stamp();
  else taskCompleteHaptic();
};

/** Share card landed in the gallery: a shutter click confirms the save. */
export const photoSavedHaptic = () => {
  if (RICH_HAPTICS) Presets.cameraShutter();
  else taskCompleteHaptic();
};

/** "Begin the Journey": a rising swell that lifts with the exit animation. */
export const beginJourneyHaptic = () => {
  if (RICH_HAPTICS) Presets.ascent();
  else taskCompleteHaptic();
};

/** User-confirmed delete: one solid "it's gone", not an error buzz. */
export const deleteHaptic = () => {
  if (RICH_HAPTICS) Presets.thud();
  // A single firm tap — still not the triple error buzz.
  else heavyImpactHaptic();
};

// ─── Onboarding: Partha-Sarathi gold-dust reveal ───────────────────
// Tuned to particleRevealScene.ts (COMMIT_OMEGA = 2.65, FORMED = 0.88).
// Release triggers a silky rising convergence swell with fine-grain sparks;
// formation lands a crisp golden crystallization chime that settles cleanly
// before WaveDotsLoader's first dot peaks at 210ms.
const PARTICLE_COALESCE_PATTERN: Pattern = {
  discretePattern: [
    { time: 0, amplitude: 0.34, frequency: 0.44 },
    { time: 115, amplitude: 0.24, frequency: 0.62 },
    { time: 225, amplitude: 0.30, frequency: 0.74 },
    { time: 325, amplitude: 0.38, frequency: 0.85 },
  ],
  continuousPattern: {
    amplitude: [
      { time: 0, value: 0.20 },
      { time: 140, value: 0.36 },
      { time: 280, value: 0.50 },
      { time: 440, value: 0.04 },
    ],
    frequency: [
      { time: 0, value: 0.34 },
      { time: 260, value: 0.68 },
      { time: 440, value: 0.88 },
    ],
  },
};

const PARTICLE_FORMED_PATTERN: Pattern = {
  discretePattern: [
    { time: 0, amplitude: 0.78, frequency: 0.60 },
  ],
  continuousPattern: {
    amplitude: [
      { time: 0, value: 0.28 },
      { time: 80, value: 0.16 },
      { time: 190, value: 0 },
    ],
    frequency: [
      { time: 0, value: 0.58 },
      { time: 190, value: 0.26 },
    ],
  },
};

/**
 * Tactile choreography for the interactive "Partha-Sarathi" particle reveal.
 * Uses Pulsar's worklet-safe RealtimeComposer + PatternComposer directly on
 * the UI thread on rich devices (iOS Core Haptics / Android ADVANCED_SUPPORT),
 * falling back cleanly to discrete system haptics elsewhere.
 */
export function useParticleRevealHaptics(enabled: boolean) {
  const rich = enabled && RICH_HAPTICS;
  const realtime = useRealtimeComposer();
  const coalesce = usePatternComposer(rich ? PARTICLE_COALESCE_PATTERN : undefined);
  const formed = usePatternComposer(rich ? PARTICLE_FORMED_PATTERN : undefined);

  const stopAll = useCallback(() => {
    'worklet';
    if (!rich) return;
    realtime.stop();
    coalesce.stop();
    formed.stop();
  }, [rich, realtime, coalesce, formed]);

  const playCommit = useCallback(() => {
    'worklet';
    if (rich) {
      realtime.stop();
      coalesce.play();
    } else if (enabled) {
      scheduleOnRN(softImpactHaptic);
    }
  }, [rich, enabled, realtime, coalesce]);

  const playFormed = useCallback(() => {
    if (!enabled) return;
    if (rich) {
      realtime.stop();
      formed.play();
    } else {
      taskCompleteHaptic();
    }
  }, [rich, enabled, realtime, formed]);

  useEffect(() => {
    return () => {
      if (rich) {
        realtime.stop();
        coalesce.stop();
        formed.stop();
      }
    };
  }, [rich, realtime, coalesce, formed]);

  return {
    rich,
    realtime,
    playCommit,
    playFormed,
    stopAll,
  };
}
