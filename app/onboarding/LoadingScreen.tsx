import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import type * as images from '@typegpu/kit/images';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedReaction,
  useReducedMotion,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  Theme,
  GITA_IMAGE_URL,
  LOADING_TEXTS,
} from '../../lib/onboarding/constants';
import { selectionHaptic, useParticleRevealHaptics } from '../../lib/haptics';
import WaveDotsLoader from '../../components/WaveDotsLoader';
import ParticleRevealStage, {
  type ParticleRevealController,
} from '../../components/onboarding/ParticleRevealStage';
import { loadPaintingPicture } from '../../components/onboarding/loadPaintingPicture';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

// Hybrid Apple-style commit threshold: 48% of the swipe distance, evaluated on
// `distance + projectedVelocity` so either a deliberate pull OR a brisk flick commits.
const COMMIT_THRESHOLD = 0.48;
const DETENT_HYSTERESIS = 0.05;

// Tactile gold-dust grain spacing & rate limit while scrubbing upward.
const GRAIN_STEP = 0.058;
const GRAIN_MIN_INTERVAL_MS = 32;

// Ghost thumb-trail hint timing: ~1.45s upward stroke + ~1.95s quiet stillness.
const TRAIL_START_DELAY = 900;
const TRAIL_CYCLE_DURATION = 3400;
const TRAIL_MAX_HEIGHT = 148;
const TRAIL_START_Y = 76;
const TRAIL_TRAVEL_DISTANCE = 152;

// Exponential-decay momentum projection (Apple's UIScrollView form).
function project(velocity: number, decelerationRate = 0.996) {
  'worklet';
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

// Progressive resistance past natural bounds.
function rubberband(overshoot: number, dimension: number, constant = 0.55) {
  'worklet';
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

function easeTrailStroke(u: number) {
  'worklet';
  const clamped = u < 0 ? 0 : u > 1 ? 1 : u;
  const g = clamped * (1.45 - 0.45 * clamped);
  return g * g * (3 - 2 * g);
}

type LoadingScreenProps = {
  theme: Theme;
  /** Decoded painting preloaded during welcome so GPU formation starts on frame 0. */
  preloadedPicture?: images.Picture | null;
  preloadFailed?: boolean;
  /** Called once the painting has materialized so onboarding can roll & finish. */
  onImageFormed?: () => void;
};

type Offset = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

export default function LoadingScreen({
  theme,
  preloadedPicture,
  preloadFailed = false,
  onImageFormed,
}: LoadingScreenProps) {
  const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const [localPicture, setLocalPicture] = useState<images.Picture | null>(null);
  const [localDecodeFailed, setLocalDecodeFailed] = useState(false);
  const [gpuFailed, setGpuFailed] = useState(false);
  const [fallbackImageError, setFallbackImageError] = useState(false);
  const [hasTouched, setHasTouched] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [imageFormed, setImageFormed] = useState(false);
  const [currentLoadingText, setCurrentLoadingText] = useState(LOADING_TEXTS[0]);
  const [containerOffset, setContainerOffset] = useState<Offset | null>(null);
  const [slotBox, setSlotBox] = useState<Box | null>(null);

  const controllerRef = useRef<ParticleRevealController | null>(null);
  const formedNotifiedRef = useRef(false);
  const committedByUserRef = useRef(false);

  const picture = preloadedPicture ?? localPicture;
  const decodeFailed = preloadFailed || localDecodeFailed;
  const useStaticImage = reducedMotion || gpuFailed || decodeFailed;
  const showUnavailable = fallbackImageError;
  const interactiveReady = !useStaticImage && !showUnavailable && Boolean(picture);

  const {
    rich: richHaptics,
    realtime: realtimeHaptics,
    playCommit: playCommitHaptic,
    playFormed: playFormedHaptic,
  } = useParticleRevealHaptics(interactiveReady);

  const swipeDistance = Math.min(280, Math.max(210, SCREEN_HEIGHT * 0.34));
  const isDarkMode = theme.text === 'white';

  // Fallback loader if LoadingScreen is ever mounted without parent preloading.
  useEffect(() => {
    if (reducedMotion || preloadedPicture !== undefined) return;
    let active = true;
    loadPaintingPicture(GITA_IMAGE_URL)
      .then((pic) => {
        if (active) setLocalPicture(pic);
      })
      .catch(() => {
        if (active) setLocalDecodeFailed(true);
      });
    return () => {
      active = false;
    };
  }, [preloadedPicture, reducedMotion]);

  // ─── Shared values ──────────────────────────────────────────────
  const loadingOpacity = useSharedValue(0);
  const swipeDistSV = useSharedValue(swipeDistance);
  const dragProgressSV = useSharedValue(0);
  const dragStartProgressSV = useSharedValue(0);
  const crossedDetentSV = useSharedValue(false);
  const isDraggingSV = useSharedValue(false);
  const dragEnergySV = useSharedValue(0);
  const lastGrainStepSV = useSharedValue(0);
  const lastGrainTimeSV = useSharedValue(0);
  const lastHapticAmpSV = useSharedValue(-1);
  const lastHapticFreqSV = useSharedValue(-1);
  const trailCycleSV = useSharedValue(0);
  const trailVisibleSV = useSharedValue(1);
  const creditOpacity = useSharedValue(0);
  const loadingTextOpacity = useSharedValue(0);
  const spinnerOpacity = useSharedValue(0);

  useEffect(() => {
    swipeDistSV.set(swipeDistance);
  }, [swipeDistSV, swipeDistance]);

  // Container fades in without scaling so measured slot geometry stays 1:1 with the GPU canvas.
  useEffect(() => {
    loadingOpacity.set(
      withTiming(1, {
        duration: reducedMotion ? 150 : 250,
        easing: EASE_OUT,
      }),
    );
    return () => cancelAnimation(loadingOpacity);
  }, [loadingOpacity, reducedMotion]);

  // Translucent white thumb-swipe ghost trail comes and goes until the user touches the screen.
  useEffect(() => {
    if (!interactiveReady || hasTouched || committed) {
      trailVisibleSV.set(withTiming(0, { duration: 150, easing: EASE_OUT }));
      cancelAnimation(trailCycleSV);
      return;
    }

    trailVisibleSV.set(1);
    trailCycleSV.set(0);
    trailCycleSV.set(
      withDelay(
        TRAIL_START_DELAY,
        withRepeat(
          withTiming(1, {
            duration: TRAIL_CYCLE_DURATION,
            easing: Easing.linear,
          }),
          -1,
          false,
        ),
      ),
    );

    return () => {
      cancelAnimation(trailCycleSV);
      cancelAnimation(trailVisibleSV);
    };
  }, [committed, hasTouched, interactiveReady, trailCycleSV, trailVisibleSV]);

  // Continuous magnetic resonance on the UI thread while dragging:
  // rises quadratically with particle density and breathes down to a quiet
  // shimmer if the user pauses mid-air instead of buzzing monotonically.
  useAnimatedReaction(
    () => ({
      dragging: isDraggingSV.get(),
      progress: dragProgressSV.get(),
      energy: dragEnergySV.get(),
    }),
    ({ dragging, progress, energy }) => {
      if (!richHaptics) return;
      if (!dragging) {
        if (lastHapticAmpSV.get() > 0) {
          realtimeHaptics.stop();
          lastHapticAmpSV.set(-1);
          lastHapticFreqSV.set(-1);
        }
        return;
      }

      const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
      if (p <= 0.015) {
        if (lastHapticAmpSV.get() > 0) {
          realtimeHaptics.stop();
          lastHapticAmpSV.set(0);
          lastHapticFreqSV.set(0);
        }
        return;
      }

      const baseAmp = 0.05 + p * p * 0.36;
      const amp = Math.min(0.55, baseAmp * (0.22 + 0.78 * energy));
      const tensionBoost = p > 0.65 ? (p - 0.65) * 0.25 : 0;
      const freq = Math.min(0.92, 0.16 + p * 0.64 + tensionBoost);

      const prevAmp = lastHapticAmpSV.get();
      const prevFreq = lastHapticFreqSV.get();
      if (
        prevAmp < 0 ||
        Math.abs(amp - prevAmp) >= 0.015 ||
        Math.abs(freq - prevFreq) >= 0.02
      ) {
        realtimeHaptics.set(amp, freq);
        lastHapticAmpSV.set(amp);
        lastHapticFreqSV.set(freq);
      }
    },
    [richHaptics, realtimeHaptics],
  );

  const dismissHintOnTouch = useCallback(() => {
    if (hasTouched) return;
    trailVisibleSV.set(withTiming(0, { duration: 150, easing: EASE_OUT }));
    setHasTouched(true);
  }, [hasTouched, trailVisibleSV]);

  const markImageFormed = useCallback(() => {
    if (formedNotifiedRef.current) return;
    formedNotifiedRef.current = true;
    if (committedByUserRef.current) {
      playFormedHaptic();
    }
    setImageFormed(true);
    onImageFormed?.();
  }, [onImageFormed, playFormedHaptic]);

  // Under reduced motion or static fallback, auto-reveal & start contemplation immediately.
  useEffect(() => {
    if (useStaticImage || showUnavailable) {
      setHasTouched(true);
      setCommitted(true);
      markImageFormed();
    }
  }, [markImageFormed, showUnavailable, useStaticImage]);

  // Roll credit, contemplation texts, and loader once the painting has formed.
  useEffect(() => {
    if (!imageFormed) return;

    creditOpacity.set(
      withTiming(0.7, {
        duration: reducedMotion ? 200 : 750,
        easing: EASE_OUT,
      }),
    );
    spinnerOpacity.set(
      withTiming(1, {
        duration: reducedMotion ? 200 : 500,
        easing: EASE_OUT,
      }),
    );

    setCurrentLoadingText(LOADING_TEXTS[0]);
    loadingTextOpacity.set(withTiming(1, { duration: 600 }));

    const timers = [
      setTimeout(() => {
        loadingTextOpacity.set(withTiming(0, { duration: 400 }));
      }, 2000),
      setTimeout(() => {
        setCurrentLoadingText(LOADING_TEXTS[1]);
        loadingTextOpacity.set(withTiming(1, { duration: 400 }));
      }, 2400),
      setTimeout(() => {
        loadingTextOpacity.set(withTiming(0, { duration: 400 }));
      }, 6400),
      setTimeout(() => {
        setCurrentLoadingText(LOADING_TEXTS[2]);
        loadingTextOpacity.set(withTiming(1, { duration: 400 }));
      }, 6800),
    ];

    return () => {
      timers.forEach(clearTimeout);
      cancelAnimation(creditOpacity);
      cancelAnimation(spinnerOpacity);
      cancelAnimation(loadingTextOpacity);
    };
  }, [creditOpacity, imageFormed, loadingTextOpacity, reducedMotion, spinnerOpacity]);

  // ─── Gesture bridge into the TypeGPU scene ──────────────────────
  const notifyDragStart = useCallback(() => {
    dismissHintOnTouch();
    controllerRef.current?.beginDrag();
  }, [dismissHintOnTouch]);

  const notifyDragUpdate = useCallback((mappedProgress: number) => {
    controllerRef.current?.updateDrag(mappedProgress);
  }, []);

  const notifyDragEnd = useCallback((velPerSec: number, shouldCommit: boolean) => {
    controllerRef.current?.endDrag(velPerSec, shouldCommit);
    if (shouldCommit) {
      committedByUserRef.current = true;
      setCommitted(true);
    }
  }, []);

  const pan = usePanGesture({
    enabled: interactiveReady && !committed,
    activeOffsetY: [-6, 6],
    onActivate: () => {
      'worklet';
      cancelAnimation(dragProgressSV);
      cancelAnimation(dragEnergySV);
      const start = Math.max(0, dragProgressSV.get());
      dragStartProgressSV.set(start);
      crossedDetentSV.set(start >= COMMIT_THRESHOLD);
      isDraggingSV.set(true);
      dragEnergySV.set(0.35);
      lastGrainStepSV.set(Math.floor(start / GRAIN_STEP));
      lastGrainTimeSV.set(Date.now());
      if (richHaptics) {
        // Feather-light "catching suspended dust" touch.
        realtimeHaptics.playDiscrete(0.18, 0.28);
      }
      scheduleOnRN(notifyDragStart);
    },
    onUpdate: (e) => {
      'worklet';
      const dist = swipeDistSV.get();
      if (dist <= 0) return;
      const raw = dragStartProgressSV.get() + -e.translationY / dist;
      let mapped: number;
      if (raw < 0) {
        mapped = rubberband(raw, 0.14);
      } else if (raw <= 0.65) {
        mapped = raw;
      } else {
        mapped = 0.65 + rubberband(raw - 0.65, 0.22);
      }

      dragProgressSV.set(mapped);

      if (richHaptics) {
        // Sustain magnetic resonance while sliding; breathe down if thumb pauses.
        dragEnergySV.set(1);
        dragEnergySV.set(
          withDelay(70, withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) })),
        );

        // Sparkling gold-dust micro-grains as particles gather or loosen.
        const p = mapped < 0 ? 0 : mapped > 1 ? 1 : mapped;
        const step = Math.floor(p / GRAIN_STEP);
        const prevStep = lastGrainStepSV.get();
        if (step !== prevStep && p > 0.03) {
          const now = Date.now();
          if (now - lastGrainTimeSV.get() >= GRAIN_MIN_INTERVAL_MS) {
            lastGrainTimeSV.set(now);
            if (step > prevStep) {
              // Rising crystalline grain tick as dust condenses.
              realtimeHaptics.playDiscrete(0.14 + p * 0.22, 0.42 + p * 0.46);
            } else {
              // Softer warm tick as dust loosens back down.
              realtimeHaptics.playDiscrete(0.10 + p * 0.10, 0.24 + p * 0.20);
            }
          }
          lastGrainStepSV.set(step);
        }
      }

      // Distinct luminous detent when crossing the commit threshold.
      if (!crossedDetentSV.get() && raw >= COMMIT_THRESHOLD) {
        crossedDetentSV.set(true);
        if (richHaptics) {
          realtimeHaptics.playDiscrete(0.72, 0.68);
        } else {
          scheduleOnRN(selectionHaptic);
        }
      } else if (crossedDetentSV.get() && raw < COMMIT_THRESHOLD - DETENT_HYSTERESIS) {
        crossedDetentSV.set(false);
        if (richHaptics) {
          realtimeHaptics.playDiscrete(0.28, 0.30);
        }
      }

      scheduleOnRN(notifyDragUpdate, mapped);
    },
    onDeactivate: (e) => {
      'worklet';
      isDraggingSV.set(false);
      cancelAnimation(dragEnergySV);
      dragEnergySV.set(0);
      lastHapticAmpSV.set(-1);
      lastHapticFreqSV.set(-1);

      const dist = swipeDistSV.get();
      if (dist <= 0) {
        if (richHaptics) realtimeHaptics.stop();
        return;
      }

      const upwardStart = dragStartProgressSV.get() * dist;
      const upwardDist = upwardStart + -e.translationY;
      const upwardVel = e.canceled ? 0 : -e.velocityY;
      const projectedUp = upwardDist + project(upwardVel, 0.996);

      const shouldCommit =
        !e.canceled &&
        (upwardDist > 16 || upwardVel > 450) &&
        projectedUp >= dist * COMMIT_THRESHOLD;

      const velPerSec = upwardVel / dist;

      if (shouldCommit) {
        playCommitHaptic();
        dragProgressSV.set(withTiming(1, { duration: 240, easing: EASE_OUT }));
      } else {
        if (richHaptics) {
          realtimeHaptics.stop();
          if (dragProgressSV.get() > 0.08) {
            // Soft receding release as particles drift back into suspension.
            realtimeHaptics.playDiscrete(0.20, 0.18);
          }
        }
        dragProgressSV.set(
          withSpring(0, {
            duration: 480,
            dampingRatio: 0.82,
            velocity: velPerSec,
          }),
        );
      }

      scheduleOnRN(notifyDragEnd, velPerSec, shouldCommit);
    },
  });

  // ─── Layout measurement ─────────────────────────────────────────
  const handleContainerLayout = useCallback((e: LayoutChangeEvent) => {
    const { x, y } = e.nativeEvent.layout;
    setContainerOffset((prev) =>
      prev && prev.x === x && prev.y === y ? prev : { x, y },
    );
  }, []);

  const handleSlotLayout = useCallback((e: LayoutChangeEvent) => {
    const { x, y, width, height } = e.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setSlotBox((prev) =>
      prev &&
      prev.x === x &&
      prev.y === y &&
      prev.width === width &&
      prev.height === height
        ? prev
        : { x, y, width, height },
    );
  }, []);

  const handleGpuError = useCallback(() => {
    setGpuFailed(true);
  }, []);

  // Painting target rect in full-top-bleed canvas coordinates (y = 0 at screen top).
  const targetRect = useMemo(() => {
    if (!containerOffset || !slotBox) return null;
    return {
      x: containerOffset.x + slotBox.x,
      y: containerOffset.y + slotBox.y,
      width: slotBox.width,
      height: slotBox.height,
    };
  }, [containerOffset, slotBox]);

  const topHalfHeight = SCREEN_HEIGHT * 0.56;
  const canvasHeight = Math.ceil(SCREEN_HEIGHT);

  // ─── Animated styles (100% UI thread, transform + opacity only) ──
  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: loadingOpacity.get(),
  }));

  const animatedTrailGroupStyle = useAnimatedStyle(() => ({
    opacity: trailVisibleSV.get(),
  }));

  // Fingertip orb: touches down gently, glides upward, evaporates into stillness.
  const animatedThumbStyle = useAnimatedStyle(() => {
    const c = trailCycleSV.get();
    if (c <= 0.001 || c >= 0.44) {
      return {
        opacity: 0,
        transform: [{ translateY: TRAIL_START_Y }, { scale: 0.92 }],
      };
    }

    const s = c / 0.44;
    const travel = easeTrailStroke((s - 0.08) / 0.8);
    const thumbY = TRAIL_START_Y - travel * TRAIL_TRAVEL_DISTANCE;

    let env = 1;
    if (s < 0.16) {
      env = s / 0.16;
    } else if (s > 0.68) {
      env = (1 - s) / 0.32;
    }
    const smoothEnv = env * env * (3 - 2 * env);
    const scale = 0.92 + 0.08 * smoothEnv;

    return {
      opacity: smoothEnv * (isDarkMode ? 0.28 : 0.44),
      transform: [{ translateY: thumbY }, { scale }],
    };
  });

  // Translucent white swipe ribbon trailing right behind the rising fingertip.
  const animatedRibbonStyle = useAnimatedStyle(() => {
    const c = trailCycleSV.get();
    if (c <= 0.001 || c >= 0.44) {
      return {
        opacity: 0,
        transform: [{ translateY: TRAIL_START_Y }, { scaleY: 0.01 }],
      };
    }

    const s = c / 0.44;
    const headTravel = easeTrailStroke((s - 0.08) / 0.8);
    const tailTravel = easeTrailStroke((s - 0.24) / 0.72);
    const spanFraction = Math.max(0.01, Math.min(1, (headTravel - tailTravel) * 1.45));

    const headY = TRAIL_START_Y - headTravel * TRAIL_TRAVEL_DISTANCE;
    const scaledHeight = TRAIL_MAX_HEIGHT * spanFraction;
    // Position the gradient so its top aligns right at the fingertip center.
    const centerY = headY + scaledHeight * 0.5;

    let env = 1;
    if (s < 0.18) {
      env = s / 0.18;
    } else if (s > 0.7) {
      env = (1 - s) / 0.3;
    }
    const smoothEnv = env * env * (3 - 2 * env);

    return {
      opacity: smoothEnv * (isDarkMode ? 0.26 : 0.40),
      transform: [{ translateY: centerY }, { scaleY: spanFraction }],
    };
  });

  const animatedCreditStyle = useAnimatedStyle(() => ({
    opacity: creditOpacity.get(),
  }));

  const animatedTextStyle = useAnimatedStyle(() => ({
    opacity: loadingTextOpacity.get(),
  }));

  const animatedSpinnerStyle = useAnimatedStyle(() => ({
    opacity: spinnerOpacity.get(),
  }));

  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.root}
        onTouchStart={dismissHintOnTouch}
        accessibilityHint="Swipe up anywhere on the screen to gather the particles"
      >
        {/* Full-bleed WebGPU layer: suspended gold dust responds 1:1 to swipe-up. */}
        {!useStaticImage && !showUnavailable && picture && targetRect && (
          <View
            pointerEvents="none"
            style={[
              styles.particleOverlay,
              { width: SCREEN_WIDTH, height: canvasHeight },
            ]}
          >
            <ParticleRevealStage
              picture={picture}
              targetRect={targetRect}
              canvasWidth={SCREEN_WIDTH}
              canvasHeight={canvasHeight}
              topHalfHeight={topHalfHeight}
              borderRadius={12}
              finalOpacity={0.9}
              isDarkMode={isDarkMode}
              controllerRef={controllerRef}
              onFormed={markImageFormed}
              onError={handleGpuError}
            />
          </View>
        )}

        <Animated.View
          style={[styles.container, { paddingTop: insets.top }, animatedContainerStyle]}
          onLayout={handleContainerLayout}
        >
          {showUnavailable ? (
            <View
              style={[
                styles.imageFallback,
                {
                  backgroundColor: theme.imageFallbackBackground,
                  borderColor: theme.border,
                  width: SCREEN_WIDTH,
                  height: SCREEN_WIDTH * 0.6,
                },
              ]}
            >
              <Text style={styles.fallbackText}>Om</Text>
              <Text style={[styles.fallbackSubText, { color: theme.textQuaternary }]}>
                Image unavailable
              </Text>
            </View>
          ) : useStaticImage ? (
            <Image
              source={{ uri: GITA_IMAGE_URL }}
              style={[styles.gitaImage, { width: SCREEN_WIDTH, height: SCREEN_WIDTH * 0.6 }]}
              resizeMode="contain"
              onError={() => setFallbackImageError(true)}
            />
          ) : (
            <View
              onLayout={handleSlotLayout}
              style={[styles.gitaImageSlot, { width: SCREEN_WIDTH, height: SCREEN_WIDTH * 0.6 }]}
            />
          )}

          <Animated.Text
            style={[styles.imageCredit, animatedCreditStyle, { color: theme.textQuaternary }]}
          >
            &quot;Partha-Sarathi&quot; by Giampaolo Tomassetti
          </Animated.Text>

          <View style={styles.lowerArea}>
            {/* Contemplation texts & loader roll once the image has materialized. */}
            <Animated.Text
              style={[styles.loadingText, animatedTextStyle, { color: theme.textSecondary }]}
            >
              {imageFormed ? currentLoadingText : ''}
            </Animated.Text>

            <Animated.View style={[styles.spinnerWrapper, animatedSpinnerStyle]}>
              {imageFormed && <WaveDotsLoader color={theme.text} />}
            </Animated.View>
          </View>
        </Animated.View>

        {/* Subtle translucent white thumb-swipe ghost trail anchored in the lower thumb zone. */}
        {interactiveReady && !committed && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.trailStage,
              { bottom: Math.max(insets.bottom + 28, SCREEN_HEIGHT * 0.06) },
              animatedTrailGroupStyle,
            ]}
          >
            <Animated.View style={[styles.trailRibbonWrap, animatedRibbonStyle]}>
              <LinearGradient
                colors={[
                  'rgba(255, 255, 255, 0.9)',
                  'rgba(255, 255, 255, 0.35)',
                  'rgba(255, 255, 255, 0)',
                ]}
                locations={[0, 0.45, 1]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={styles.trailRibbonGradient}
              />
            </Animated.View>

            <Animated.View style={[styles.thumbHalo, animatedThumbStyle]}>
              <View style={styles.thumbCore} />
            </Animated.View>
          </Animated.View>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  particleOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    marginTop: -70,
  },
  gitaImage: {
    marginBottom: 20,
    borderRadius: 12,
    opacity: 0.9,
  },
  gitaImageSlot: {
    marginBottom: 20,
    borderRadius: 12,
  },
  imageFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 20,
  },
  fallbackText: {
    fontSize: 60,
    marginBottom: 8,
  },
  fallbackSubText: {
    fontSize: 12,
    fontFamily: 'Space Mono',
  },
  imageCredit: {
    fontSize: 8,
    fontFamily: 'Space Mono',
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 30,
    fontStyle: 'italic',
    letterSpacing: 0.5,
  },
  lowerArea: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    minHeight: 150,
    width: '100%',
  },
  trailStage: {
    position: 'absolute',
    alignSelf: 'center',
    width: 84,
    height: 230,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trailRibbonWrap: {
    position: 'absolute',
    width: 34,
    height: TRAIL_MAX_HEIGHT,
    borderRadius: 17,
    overflow: 'hidden',
  },
  trailRibbonGradient: {
    flex: 1,
    width: '100%',
  },
  thumbHalo: {
    position: 'absolute',
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbCore: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
  },
  loadingText: {
    fontSize: 18,
    fontWeight: '300',
    marginTop: 44,
    textAlign: 'center',
    fontFamily: 'Source Serif Pro',
    fontStyle: 'italic',
  },
  spinnerWrapper: {
    marginTop: 40,
    marginBottom: 20,
    minHeight: 24,
  },
});
