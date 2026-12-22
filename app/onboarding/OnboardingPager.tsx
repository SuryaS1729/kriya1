import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Platform,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { PressableScale } from 'pressto';
import AntDesign from "@react-native-vector-icons/ant-design/static";

import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedReaction,
  useReducedMotion,
  withTiming,
  withSpring,
  cancelAnimation,
  FadeIn,
  Easing,
  ReduceMotion,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  onboardingSteps,
  Theme,
  VOICE_BY_SARVAM_VIDEO_URL,
} from '../../lib/onboarding/constants';
import FeatureSlide, { type VideoRect } from './FeatureSlide';
import ReminderSlide from './ReminderSlide';
import { buttonPressHaptic, selectionHaptic } from '../../lib/haptics';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const NAV_ENTER = FadeIn.delay(100)
  .duration(250)
  .reduceMotion(ReduceMotion.System);

// Critically-damped springs (dampingRatio: 1 → zero overshoot):
// - Button step uses a 550ms perceptual spring (Reanimated's gentle preset:
//   ~44% at 100ms, ~80% at 200ms, ~94% at 300ms) so Next/Back feels snappy
//   on tap without whipping across the viewport.
// - Swipe release uses a 400ms settle spring handing off finger velocity.
const STEP_SPRING = { duration: 550, dampingRatio: 1 } as const;
const SWIPE_SETTLE_DURATION = 400;
const REDUCED_FADE_DURATION = 150;

// Exponential-decay momentum projection (Apple's UIScrollView form).
function project(velocity: number, decelerationRate = 0.998) {
  'worklet';
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

// Progressive resistance past the first/last slide.
function rubberband(overshoot: number, dimension: number, constant = 0.55) {
  'worklet';
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

type OnboardingPagerProps = {
  theme: Theme;
  isDarkMode: boolean;
  selectedTime: Date;
  showPicker: boolean;
  isSavingReminder: boolean;
  onValueChange: (event: any, date: Date) => void;
  onDismiss: () => void;
  onOpenTimePicker: () => void;
  onSaveReminder: () => Promise<void>;
  onFinish: () => void;
  /** 0 on the first page → 1 on the last, updated on the UI thread. */
  scrollProgress?: SharedValue<number>;
  onActivePageChange?: (page: number) => void;
  /** Shared 0 → 1 progress driven by the Welcome → Slides aperture morph. */
  entranceProgress?: SharedValue<number>;
  /** Enables swipe & button interaction once the welcome veil clears. */
  interactive?: boolean;
  /** Gates video playback so pre-mounted slides stay poised at frame 0 during welcome. */
  isSlidesActive?: boolean;
  /** Reports exact resting window-space rect of the first slide's video frame. */
  onFirstVideoRectChange?: (rect: VideoRect) => void;
};

export default function OnboardingPager({
  theme,
  isDarkMode,
  selectedTime,
  showPicker,
  isSavingReminder,
  onValueChange,
  onDismiss,
  onOpenTimePicker,
  onSaveReminder,
  onFinish,
  scrollProgress,
  onActivePageChange,
  entranceProgress,
  interactive = true,
  isSlidesActive = true,
  onFirstVideoRectChange,
}: OnboardingPagerProps) {
  const { width: windowWidth } = useWindowDimensions();
  const [pageWidth, setPageWidth] = useState(windowWidth);
  const [currentPage, setCurrentPage] = useState(0);
  const reducedMotion = useReducedMotion();

  const lastPageIndex = onboardingSteps.length - 1;

  const contentOpacity = useSharedValue(entranceProgress ? 1 : 0);
  const pagerOpacity = useSharedValue(1);
  const pageWidthSV = useSharedValue(windowWidth);
  const activePageSV = useSharedValue(0);
  const translateX = useSharedValue(0);
  const dragStartX = useSharedValue(0);

  // Standalone fallback fade-in if mounted without an external entrance driver.
  React.useEffect(() => {
    if (entranceProgress) {
      contentOpacity.set(1);
      return;
    }
    contentOpacity.set(
      withTiming(1, {
        duration: reducedMotion ? 0 : 250,
        easing: EASE_OUT,
      }),
    );
  }, [contentOpacity, entranceProgress, reducedMotion]);

  // Keep parent's slate gradient synced continuously on the UI thread.
  useAnimatedReaction(
    () => {
      const w = pageWidthSV.get();
      if (w <= 0 || lastPageIndex <= 0) return 0;
      return Math.min(1, Math.max(0, -translateX.get() / (w * lastPageIndex)));
    },
    (progress, prev) => {
      if (prev === null || progress === prev) return;
      if (scrollProgress) {
        scrollProgress.set(progress);
      }
    },
  );

  const animatedContentStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.get(),
  }));

  const animatedChromeStyle = useAnimatedStyle(() => {
    if (!entranceProgress) return { opacity: 1 };
    const p = entranceProgress.get();
    if (reducedMotion) {
      return { opacity: Math.max(0, Math.min(1, p)) };
    }
    // Dots & nav settle gently last (0.48 → 1.0) so focus lands on the emerging video first.
    const raw = Math.max(0, Math.min(1, (p - 0.48) / 0.52));
    const eased = 1 - (1 - raw) * (1 - raw) * (1 - raw);
    return {
      opacity: eased,
      transform: [{ translateY: (1 - eased) * 12 }],
    };
  });

  const animatedTrackStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
    opacity: pagerOpacity.get(),
  }));

  const handlePagerLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const nextWidth = e.nativeEvent.layout.width;
      if (nextWidth > 0 && nextWidth !== pageWidthSV.get()) {
        pageWidthSV.set(nextWidth);
        setPageWidth(nextWidth);
        cancelAnimation(translateX);
        translateX.set(-activePageSV.get() * nextWidth);
      }
    },
    [activePageSV, pageWidthSV, translateX],
  );

  const onSwipePageCommit = useCallback(
    (page: number) => {
      setCurrentPage(page);
      onActivePageChange?.(page);
      selectionHaptic();
    },
    [onActivePageChange],
  );

  const pan = usePanGesture({
    enabled: interactive,
    activeOffsetX: [-10, 10],
    failOffsetY: [-10, 10],
    onActivate: () => {
      'worklet';
      cancelAnimation(translateX);
      dragStartX.set(translateX.get());
    },
    onUpdate: (e) => {
      'worklet';
      const w = pageWidthSV.get();
      if (w <= 0) return;
      const minX = -lastPageIndex * w;
      const raw = dragStartX.get() + e.translationX;
      if (raw > 0) {
        translateX.set(rubberband(raw, w));
      } else if (raw < minX) {
        translateX.set(minX + rubberband(raw - minX, w));
      } else {
        translateX.set(raw);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      const w = pageWidthSV.get();
      if (w <= 0) return;
      const current = activePageSV.get();
      const targetPage = e.canceled
        ? current
        : Math.max(
            0,
            Math.min(
              lastPageIndex,
              current +
                Math.max(
                  -1,
                  Math.min(
                    1,
                    Math.round(-(translateX.get() + project(e.velocityX)) / w) - current,
                  ),
                ),
            ),
          );
      const targetX = -targetPage * w;

      if (targetPage !== current) {
        activePageSV.set(targetPage);
        scheduleOnRN(onSwipePageCommit, targetPage);
      }

      if (reducedMotion) {
        translateX.set(targetX);
        if (targetPage !== current) {
          pagerOpacity.set(0.35);
          pagerOpacity.set(
            withTiming(1, { duration: REDUCED_FADE_DURATION, easing: EASE_OUT }),
          );
        }
      } else {
        translateX.set(
          withSpring(targetX, {
            duration: SWIPE_SETTLE_DURATION,
            dampingRatio: 1,
            velocity: e.canceled ? 0 : e.velocityX,
          }),
        );
      }
    },
  });

  const animateToPage = useCallback(
    (nextPage: number) => {
      const clamped = Math.max(0, Math.min(lastPageIndex, nextPage));
      activePageSV.set(clamped);
      setCurrentPage(clamped);
      onActivePageChange?.(clamped);

      const targetX = -clamped * pageWidthSV.get();
      if (reducedMotion) {
        cancelAnimation(translateX);
        translateX.set(targetX);
        pagerOpacity.set(0.35);
        pagerOpacity.set(
          withTiming(1, { duration: REDUCED_FADE_DURATION, easing: EASE_OUT }),
        );
      } else {
        translateX.set(withSpring(targetX, STEP_SPRING));
      }
    },
    [
      activePageSV,
      lastPageIndex,
      onActivePageChange,
      pageWidthSV,
      pagerOpacity,
      reducedMotion,
      translateX,
    ],
  );

  const goBack = () => {
    if (!interactive) return;
    if (currentPage > 0) {
      buttonPressHaptic();
      animateToPage(currentPage - 1);
    }
  };

  const goNext = async () => {
    if (!interactive || isSavingReminder) return;
    buttonPressHaptic();

    const step = onboardingSteps[currentPage];

    // If this is the reminder step, save before advancing.
    if (step.type === 'reminder') {
      await onSaveReminder();
    }

    if (currentPage >= onboardingSteps.length - 1) {
      onFinish();
    } else {
      animateToPage(currentPage + 1);
    }
  };

  const handleSkip = () => {
    if (!interactive) return;
    selectionHaptic();
    onFinish();
  };

  const activeStep = onboardingSteps[currentPage];
  const isReminderStep = activeStep.type === 'reminder';
  const isLastStep = currentPage >= onboardingSteps.length - 1;

  return (
    <Animated.View
      pointerEvents={interactive ? 'auto' : 'none'}
      style={[styles.container, animatedContentStyle]}
    >
      {/* Pager */}
      <GestureDetector gesture={pan}>
        <View style={styles.pager} onLayout={handlePagerLayout}>
          <Animated.View
            style={[
              styles.track,
              { width: pageWidth * onboardingSteps.length },
              animatedTrackStyle,
            ]}
          >
            {onboardingSteps.map((step, index) => (
              <View key={index} style={[styles.pageContainer, { width: pageWidth }]}>
                {step.type === 'reminder' ? (
                  <ReminderSlide
                    step={step}
                    theme={theme}
                    isDarkMode={isDarkMode}
                    selectedTime={selectedTime}
                    showPicker={showPicker}
                    onValueChange={onValueChange}
                    onDismiss={onDismiss}
                    onOpenTimePicker={onOpenTimePicker}
                  />
                ) : (
                  <FeatureSlide
                    step={step}
                    theme={theme}
                    isActive={isSlidesActive && index === currentPage}
                    shouldMountVideo={
                      index === 0
                        ? !isSlidesActive || currentPage <= 1
                        : isSlidesActive && Math.abs(index - currentPage) <= 1
                    }
                    muted={step.videoUrl !== VOICE_BY_SARVAM_VIDEO_URL}
                    entranceProgress={index === 0 ? entranceProgress : undefined}
                    onVideoRectChange={index === 0 ? onFirstVideoRectChange : undefined}
                  />
                )}
              </View>
            ))}
          </Animated.View>
        </View>
      </GestureDetector>

      {/* Progress dots + Navigation bar — choreographed together with the aperture morph */}
      <Animated.View style={animatedChromeStyle}>
        <View style={styles.progressContainer}>
          {onboardingSteps.map((_, index) => {
            const isActive = index === currentPage;
            return (
              <Animated.View
                key={index}
                style={[
                  styles.progressDot,
                  { backgroundColor: isActive ? theme.text : theme.progressDot },
                  !reducedMotion && {
                    transitionProperty: ['transform', 'opacity'],
                    transitionDuration: 150,
                  },
                  {
                    opacity: isActive ? 1 : 0.6,
                    transform: [{ scale: isActive ? 1.5 : 1 }],
                  },
                ]}
              />
            );
          })}
        </View>

        <Animated.View
          entering={entranceProgress ? undefined : NAV_ENTER}
          style={styles.navigationContainer}
        >
          {/* Back button — hidden on first page */}
          {currentPage > 0 ? (
            <PressableScale
              onPress={goBack}
              rippleColor="transparent"
              style={styles.navSideButton}
            >
              <AntDesign name="arrow-left" size={20} color={theme.textTertiary} />
            </PressableScale>
          ) : (
            <View style={styles.navSideButton} />
          )}

          {/* Center: Next / Set Reminder */}
          <PressableScale
            onPress={isSavingReminder ? undefined : goNext}
            rippleColor="transparent"
            style={[
              styles.nextButton,
              {
                backgroundColor: theme.buttonBackgroundSecondary,
                borderColor: theme.border,
                opacity: isSavingReminder ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.nextText, { color: theme.text }]}>
              {isReminderStep
                ? isSavingReminder
                  ? 'Saving...'
                  : 'Set Reminder'
                : isLastStep
                  ? 'Finish'
                  : 'Next'}
            </Text>
            <AntDesign name="arrow-right" size={20} color={theme.text} />
          </PressableScale>

          {/* Skip button */}
          <PressableScale
            onPress={handleSkip}
            rippleColor="transparent"
            style={styles.navSideButton}
          >
            <Text style={[styles.skipText, { color: theme.textTertiary }]}>Skip</Text>
          </PressableScale>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  pager: {
    flex: 1,
    overflow: 'hidden',
  },
  track: {
    flex: 1,
    flexDirection: 'row',
  },
  pageContainer: {
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  progressContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 16,
  },
  progressDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginHorizontal: 4,
  },
  navigationContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingBottom: Platform.OS === 'ios' ? 20 : 30,
    paddingTop: 10,
  },
  navSideButton: {
    width: 60,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  nextButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 25,
    borderWidth: 1,
  },
  nextText: {
    fontSize: 16,
    fontWeight: '500',
    marginRight: 8,
    fontFamily: 'Space Mono',
  },
  skipText: {
    fontSize: 14,
    fontFamily: 'Space Mono',
  },
});
