import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  StatusBar,
  Platform,
  Image as RNImage,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useVideoPlayer } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import type * as images from '@typegpu/kit/images';
import {
  clearPaintingPictureCache,
  loadPaintingPicture,
} from '../../components/onboarding/loadPaintingPicture';
import WelcomeCausticsStage, {
  type WelcomeCausticsController,
} from '../../components/onboarding/WelcomeCausticsStage';
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import BlurBackground from '../../components/BlurBackground';
import { useKriya } from '../../lib/store';
import {
  beginJourneyHaptic,
  buttonPressHaptic,
  selectionHaptic,
} from '../../lib/haptics';
import { hideSplash } from '../../lib/splash';

import {
  themes,
  CONTEMPLATION_DELAY,
  GITA_IMAGE_URL,
  ADD_TASKS_VIDEO_URL,
  COMPLETE_TASKS_VIDEO_URL,
  VOICE_BY_SARVAM_VIDEO_URL,
  AUDIO_FADE_OUT_DURATION,
  onboardingSteps,
} from '../../lib/onboarding/constants';
import { useAmbientAudio } from '../../lib/onboarding/useAmbientAudio';
import WelcomeScreen, { type WelcomeCtaAnchor } from './WelcomeScreen';
import OnboardingPager from './OnboardingPager';
import LoadingScreen from './LoadingScreen';

type Phase = 'welcome' | 'transitioning' | 'onboarding' | 'loading';

// ─── Teal → slate hand-off ─────────────────────────────────────────
// Onboarding opens in teal and drifts toward the main app's slate-blue
// as the user swipes, so landing on the home screen feels continuous.
// Same gradient as the home screen in app/index.tsx.
const SLATE_GRADIENT = {
  dark: ['#2e455fff', '#000000ff'] as const,
  light: ['#ffffffd2', '#ced7ec'] as const,
};
const SLATE_FIRST_PAGE = 0.12; // first feature page: a faint hint
const SLATE_LAST_PAGE = 0.7;   // reminder page: mostly slate
const SLATE_LOADING = 0.92;    // painting/loading screen: almost there
const SLATE_EASE = Easing.bezier(0.33, 1, 0.68, 1);

// Breath & Focus Pull choreography (synchronized with welcomeCausticsScene.ts)
const TRANSITION_EASE = Easing.bezier(0.22, 1, 0.36, 1);
const TRANSITION_DURATION_MS = 640;
const REDUCED_TRANSITION_MS = 160;
const VIDEO_WAKE_DELAY_MS = 160;
const FOCUS_PULL_SETTLE_MS = 660;

export default function Onboarding() {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  // ─── Store ─────────────────────────────────────────────────────
  const isDarkMode = useKriya(s => s.isDarkMode);
  const reminderTime = useKriya(s => s.reminderTime);
  const completeOnboarding = useKriya(s => s.completeOnboarding);
  const setReminderTime = useKriya(s => s.setReminderTime);
  const initializeNotifications = useKriya(s => s.initializeNotifications);

  const theme = isDarkMode ? themes.dark : themes.light;

  // ─── Local state ───────────────────────────────────────────────
  const [phase, setPhase] = useState<Phase>('welcome');
  const [videoPlaybackReady, setVideoPlaybackReady] = useState(false);
  const [causticsGpuFailed, setCausticsGpuFailed] = useState(false);
  const [rootOrigin, setRootOrigin] = useState({ x: 0, y: 0 });
  const [ctaAnchor, setCtaAnchor] = useState<WelcomeCtaAnchor | null>(null);
  const [gitaPicture, setGitaPicture] = useState<images.Picture | null>(null);
  const [gitaPictureFailed, setGitaPictureFailed] = useState(false);
  const [isSavingReminder, setIsSavingReminder] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [selectedTime, setSelectedTime] = useState(() => {
    const t = new Date();
    t.setHours(reminderTime.hour, reminderTime.minute, 0, 0);
    return t;
  });

  const rootRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const causticsControllerRef = useRef<WelcomeCausticsController | null>(null);
  const transitionDoneRef = useRef(false);
  const playWakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ─── Shared animation values ───────────────────────────────────
  // Single UI-thread progress value orchestrating Welcome exit + Pager Z-depth entrance.
  const transitionProgress = useSharedValue(0);
  const slate = useSharedValue(0);
  const scrollProgress = useSharedValue(0);

  useEffect(() => {
    if (phase === 'loading') {
      slate.set(withTiming(SLATE_LOADING, { duration: 1800, easing: SLATE_EASE }));
    }
  }, [phase, slate]);

  // Follows the slide track directly on the UI thread — no JS calls per frame.
  useAnimatedReaction(
    () => scrollProgress.get(),
    (progress, prev) => {
      if (prev === null || progress === prev) return;
      slate.set(SLATE_FIRST_PAGE + progress * (SLATE_LAST_PAGE - SLATE_FIRST_PAGE));
    },
  );

  const slateStyle = useAnimatedStyle(() => ({ opacity: slate.get() }));

  // ─── Audio ─────────────────────────────────────────────────────
  const { fadeOut, setDucked } = useAmbientAudio();

  // ─── Asset prefetch ────────────────────────────────────────────
  // Create video players while the user is still on the welcome screen,
  // and keep OnboardingPager staged underneath so VideoView's textureView is
  // already attached and decoded before the Breath & Focus Pull reveals it.
  const addTasksPlayer = useVideoPlayer(ADD_TASKS_VIDEO_URL, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
  });
  const completeTasksPlayer = useVideoPlayer(COMPLETE_TASKS_VIDEO_URL, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
  });
  const voicePlayer = useVideoPlayer(VOICE_BY_SARVAM_VIDEO_URL, (p) => {
    p.loop = true;
    p.audioMixingMode = 'mixWithOthers';
  });

  const players = useMemo(
    () => ({
      [ADD_TASKS_VIDEO_URL]: addTasksPlayer,
      [COMPLETE_TASKS_VIDEO_URL]: completeTasksPlayer,
      [VOICE_BY_SARVAM_VIDEO_URL]: voicePlayer,
    }),
    [addTasksPlayer, completeTasksPlayer, voicePlayer],
  );

  // Reveal onboarding from the native splash (fresh installs land here).
  useEffect(() => {
    hideSplash();
  }, []);

  // Measure root container origin in window coordinates so touch ripples and
  // CTA anchors map 1:1 onto the full-bleed WebGPU canvas on every platform.
  const measureRootOrigin = useCallback(() => {
    rootRef.current?.measureInWindow((x, y) => {
      setRootOrigin((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
    });
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(measureRootOrigin);
    return () => cancelAnimationFrame(raf);
  }, [measureRootOrigin, screenWidth, screenHeight]);

  // Decode the Partha-Sarathi painting into a WebGPU-ready ImageBitmap during
  // welcome so the GPU particle reveal starts immediately on the loading screen.
  // Also prefetch for React Native's Image cache (used under reduced motion).
  useEffect(() => {
    RNImage.prefetch(GITA_IMAGE_URL).catch(() => {});
    let active = true;
    loadPaintingPicture(GITA_IMAGE_URL)
      .then((pic) => {
        if (active) setGitaPicture(pic);
      })
      .catch(() => {
        if (active) setGitaPictureFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCtaAnchorChange = useCallback((next: WelcomeCtaAnchor) => {
    setCtaAnchor((prev) =>
      prev &&
      Math.abs(prev.x - next.x) < 0.5 &&
      Math.abs(prev.y - next.y) < 0.5
        ? prev
        : next,
    );
  }, []);

  const ctaCenterX = ctaAnchor
    ? ctaAnchor.x - rootOrigin.x
    : screenWidth * 0.5;
  const ctaCenterY = ctaAnchor
    ? ctaAnchor.y - rootOrigin.y
    : screenHeight * 0.84;

  // ─── Welcome → Slides Breath & Focus Pull ──────────────────────
  const completeWelcomeTransition = useCallback(() => {
    if (transitionDoneRef.current) return;
    transitionDoneRef.current = true;
    if (transitionTimerRef.current) {
      clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    setVideoPlaybackReady(true);
    setPhase('onboarding');
  }, []);

  const handleWelcomePressIn = useCallback(() => {
    causticsControllerRef.current?.setPressed(true);
  }, []);

  const handleWelcomePressOut = useCallback(() => {
    causticsControllerRef.current?.setPressed(false);
  }, []);

  const handleWaterRipple = useCallback(
    (pageX: number, pageY: number) => {
      causticsControllerRef.current?.addRipple(
        pageX - rootOrigin.x,
        pageY - rootOrigin.y,
        0.78,
      );
    },
    [rootOrigin.x, rootOrigin.y],
  );

  const handleCausticsGpuError = useCallback(() => {
    setCausticsGpuFailed(true);
  }, []);

  const handleBeginJourney = useCallback(() => {
    if (phase !== 'welcome') return;
    beginJourneyHaptic();
    transitionDoneRef.current = false;
    setPhase('transitioning');

    const useGpu = !reducedMotion && !causticsGpuFailed;
    const duration = reducedMotion ? REDUCED_TRANSITION_MS : TRANSITION_DURATION_MS;

    // 1. Launch the golden radial light wave from the CTA & calm the water into ambient mode.
    if (useGpu) {
      causticsControllerRef.current?.beginFocusPull(ctaCenterX, ctaCenterY);
    }

    // 2. Simultaneously drive Welcome Z-exit, Pager Z-depth entrance, and teal → slate.
    transitionProgress.set(
      withTiming(1, { duration, easing: TRANSITION_EASE }),
    );
    slate.set(
      withTiming(SLATE_FIRST_PAGE, {
        duration: reducedMotion ? REDUCED_TRANSITION_MS : duration,
        easing: SLATE_EASE,
      }),
    );

    // 3. Wake Slide 1's video right as the golden wave sweeps past screen center.
    if (reducedMotion) {
      setVideoPlaybackReady(true);
    } else {
      playWakeTimerRef.current = setTimeout(() => {
        setVideoPlaybackReady(true);
      }, VIDEO_WAKE_DELAY_MS);
    }

    // 4. Enable full slide interaction & unmount Welcome cleanly once settled.
    //    WelcomeCausticsStage stays alive softly behind the slides until phase === 'loading'.
    transitionTimerRef.current = setTimeout(
      completeWelcomeTransition,
      reducedMotion ? REDUCED_TRANSITION_MS + 20 : FOCUS_PULL_SETTLE_MS,
    );
  }, [
    causticsGpuFailed,
    completeWelcomeTransition,
    ctaCenterX,
    ctaCenterY,
    phase,
    reducedMotion,
    slate,
    transitionProgress,
  ]);

  const contemplationTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const contemplationStartedRef = useRef(false);

  useEffect(() => {
    return () => {
      if (playWakeTimerRef.current) clearTimeout(playWakeTimerRef.current);
      if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
      contemplationTimersRef.current.forEach(clearTimeout);
      contemplationTimersRef.current = [];
      clearPaintingPictureCache();
    };
  }, []);

  const finishOnboarding = useCallback(() => {
    try {
      addTasksPlayer.pause();
      completeTasksPlayer.pause();
      voicePlayer.pause();
    } catch {
      // Players may already be released.
    }
    setPhase('loading');
    setDucked(false);
  }, [addTasksPlayer, completeTasksPlayer, voicePlayer, setDucked]);

  // Starts the contemplation countdown only after the user swipes up and the
  // suspended gold dust coalesces into "Partha-Sarathi".
  const handleImageFormed = useCallback(() => {
    if (contemplationStartedRef.current) return;
    contemplationStartedRef.current = true;

    const fadeTimer = setTimeout(
      fadeOut,
      Math.max(0, CONTEMPLATION_DELAY - AUDIO_FADE_OUT_DURATION),
    );
    const doneTimer = setTimeout(() => {
      completeOnboarding();
      router.replace('/');
    }, CONTEMPLATION_DELAY);
    contemplationTimersRef.current = [fadeTimer, doneTimer];
  }, [fadeOut, completeOnboarding]);

  // Duck the ambient bed while the voice demo plays, and softly dim the
  // ambient water caustics as the user approaches the gold-dust finale.
  const handleActivePageChange = useCallback(
    (page: number) => {
      const step = onboardingSteps[page];
      setDucked(step?.type === 'feature' && step.videoUrl === VOICE_BY_SARVAM_VIDEO_URL);
      const lastIdx = Math.max(1, onboardingSteps.length - 1);
      causticsControllerRef.current?.setSlideProgress(page / lastIdx);
    },
    [setDucked],
  );

  const handleSaveReminder = useCallback(async () => {
    // User explicitly tapped "Set Reminder" → save time + request permission
    // here and now. Skip users never reach this (Skip → onFinish directly),
    // and since the store defaults to disabled, index.tsx won't prompt them.
    setIsSavingReminder(true);
    try {
      await setReminderTime(selectedTime.getHours(), selectedTime.getMinutes());
      await initializeNotifications();
    } finally {
      setIsSavingReminder(false);
    }
  }, [selectedTime, setReminderTime, initializeNotifications]);

  const handleOpenTimePicker = useCallback(() => {
    buttonPressHaptic();
    setShowPicker(true);
  }, []);

  const handleValueChange = useCallback(
    (_event: any, date: Date) => {
      if (Platform.OS === 'android') setShowPicker(false);
      setSelectedTime(date);
      selectionHaptic();
    },
    [],
  );

  const handleDismiss = useCallback(() => {
    setShowPicker(false);
  }, []);

  const showWelcomeLayer = phase === 'welcome' || phase === 'transitioning';
  // Stays softly breathing behind the slides after Focus Pull, unmounting
  // cleanly before LoadingScreen mounts its Partha-Sarathi WebGPU stage.
  const showCausticsGpu = phase !== 'loading' && !reducedMotion && !causticsGpuFailed;

  // ─── Render ────────────────────────────────────────────────────
  return (
    <View
      ref={rootRef}
      onLayout={measureRootOrigin}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <StatusBar hidden />

      <View style={StyleSheet.absoluteFill}>
        <BlurBackground vivid />
      </View>

      <View style={[styles.overlay, { backgroundColor: theme.overlay }]} />

      <Animated.View pointerEvents="none" style={[styles.overlay, slateStyle]}>
        <LinearGradient
          colors={isDarkMode ? SLATE_GRADIENT.dark : SLATE_GRADIENT.light}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* Full-bleed WebGPU Sacred Water Caustics & sparse drifting gold motes */}
      {showCausticsGpu && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <WelcomeCausticsStage
            canvasWidth={screenWidth}
            canvasHeight={screenHeight}
            ctaCenterX={ctaCenterX}
            ctaCenterY={ctaCenterY}
            isDarkMode={isDarkMode}
            controllerRef={causticsControllerRef}
            onError={handleCausticsGpuError}
          />
        </View>
      )}

      <SafeAreaView
        style={styles.safeArea}
        edges={phase === 'loading' ? ['bottom', 'left', 'right'] : undefined}
      >
        {phase !== 'loading' && (
          <View style={styles.stageFill}>
            {/* Staged underneath Welcome so VideoView is pre-attached on frame 0 */}
            <View style={StyleSheet.absoluteFill}>
              <OnboardingPager
                theme={theme}
                isDarkMode={isDarkMode}
                selectedTime={selectedTime}
                showPicker={showPicker}
                isSavingReminder={isSavingReminder}
                players={players}
                onValueChange={handleValueChange}
                onDismiss={handleDismiss}
                onOpenTimePicker={handleOpenTimePicker}
                onSaveReminder={handleSaveReminder}
                onFinish={finishOnboarding}
                scrollProgress={scrollProgress}
                onActivePageChange={handleActivePageChange}
                entranceProgress={transitionProgress}
                interactive={phase === 'onboarding'}
                isSlidesActive={videoPlaybackReady}
              />
            </View>

            {showWelcomeLayer && (
              <View
                pointerEvents={phase === 'welcome' ? 'auto' : 'none'}
                style={StyleSheet.absoluteFill}
              >
                <WelcomeScreen
                  theme={theme}
                  isDarkMode={isDarkMode}
                  transitionProgress={transitionProgress}
                  onCtaAnchorChange={handleCtaAnchorChange}
                  onWaterRipple={handleWaterRipple}
                  onPressIn={handleWelcomePressIn}
                  onPressOut={handleWelcomePressOut}
                  onBegin={handleBeginJourney}
                />
              </View>
            )}
          </View>
        )}

        {phase === 'loading' && (
          <LoadingScreen
            theme={theme}
            preloadedPicture={gitaPicture}
            preloadFailed={gitaPictureFailed}
            onImageFormed={handleImageFormed}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
  },
  safeArea: {
    flex: 1,
  },
  stageFill: {
    flex: 1,
  },
});
