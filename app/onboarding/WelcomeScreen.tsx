import React, { useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableScale } from 'pressto';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
  withRepeat,
  withSequence,
  cancelAnimation,
  Easing,
  type SharedValue,
} from 'react-native-reanimated';

import {
  Theme,
  SHIMMER_SLIDE_DURATION,
  SHIMMER_PAUSE_DURATION,
  SHIMMER_START_DELAY,
} from '../../lib/onboarding/constants';
import { softImpactHaptic } from '../../lib/haptics';

export type WelcomeCtaAnchor = {
  x: number;
  y: number;
};

type WelcomeScreenProps = {
  theme: Theme;
  isDarkMode: boolean;
  /** Shared UI-thread transition progress: 0 = welcome resting, 1 = slides settled. */
  transitionProgress: SharedValue<number>;
  /** Reports exact window-space center of the CTA button for the GPU wave origin. */
  onCtaAnchorChange?: (anchor: WelcomeCtaAnchor) => void;
  /** Emits gentle water ripples when the user touches anywhere on the open welcome stage. */
  onWaterRipple?: (pageX: number, pageY: number) => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  onBegin: () => void;
};

export default function WelcomeScreen({
  theme,
  isDarkMode,
  transitionProgress,
  onCtaAnchorChange,
  onWaterRipple,
  onPressIn,
  onPressOut,
  onBegin,
}: WelcomeScreenProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const ctaAnchorRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const begunRef = useRef(false);
  const shimmerTranslateX = useSharedValue(-220);

  const measureCtaAnchor = useCallback(() => {
    const node = ctaAnchorRef.current;
    if (!node || !onCtaAnchorChange) return;
    node.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      onCtaAnchorChange({
        x: x + width * 0.5,
        y: y + height * 0.5,
      });
    });
  }, [onCtaAnchorChange]);

  useEffect(() => {
    const raf = requestAnimationFrame(measureCtaAnchor);
    return () => cancelAnimationFrame(raf);
  }, [measureCtaAnchor, screenWidth, screenHeight]);

  useEffect(() => {
    // Reduced motion: no looping shimmer — the static pill stands alone.
    if (reducedMotion) return;
    const timer = setTimeout(() => {
      shimmerTranslateX.set(
        withRepeat(
          withSequence(
            withTiming(-220, { duration: 0 }),
            withTiming(420, { duration: SHIMMER_SLIDE_DURATION, easing: Easing.linear }),
            withTiming(420, { duration: SHIMMER_PAUSE_DURATION }),
          ),
          -1,
          false,
        ),
      );
    }, SHIMMER_START_DELAY);

    return () => {
      clearTimeout(timer);
      cancelAnimation(shimmerTranslateX);
    };
  }, [shimmerTranslateX, reducedMotion]);

  // ─── Quiet Z-axis exhale choreography (100% UI thread) ───
  const animatedTitleStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.44);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      opacity: 1 - eased,
      transform: reducedMotion
        ? []
        : [{ translateY: -12 * eased }, { scale: 1 + 0.024 * eased }],
    };
  });

  const animatedSubtitleStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.36);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      opacity: 1 - eased,
      transform: reducedMotion ? [] : [{ translateY: -8 * eased }],
    };
  });

  const animatedCtaStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.38);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      opacity: 1 - eased,
      transform: reducedMotion
        ? []
        : [{ translateY: 6 * eased }, { scale: 1 - 0.03 * eased }],
    };
  });

  const animatedShimmerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shimmerTranslateX.get() }],
  }));

  const handleTouchStart = useCallback(
    (e: GestureResponderEvent) => {
      if (begunRef.current || reducedMotion || !onWaterRipple) return;
      const { pageX, pageY } = e.nativeEvent;
      if (Number.isFinite(pageX) && Number.isFinite(pageY)) {
        onWaterRipple(pageX, pageY);
      }
    },
    [onWaterRipple, reducedMotion],
  );

  const handlePressIn = useCallback(() => {
    if (begunRef.current) return;
    softImpactHaptic();
    onPressIn?.();
  }, [onPressIn]);

  const handlePressOut = useCallback(() => {
    if (begunRef.current) return;
    onPressOut?.();
  }, [onPressOut]);

  const handleBegin = useCallback(() => {
    if (begunRef.current) return;
    begunRef.current = true;
    onBegin();
  }, [onBegin]);

  const pillBorderColor = isDarkMode
    ? 'rgba(255, 255, 255, 0.44)'
    : 'rgba(26, 54, 93, 0.36)';
  const pillBackgroundColor = isDarkMode
    ? 'rgba(255, 255, 255, 0.025)'
    : 'rgba(255, 255, 255, 0.12)';
  const pillTextColor = isDarkMode ? 'rgba(255, 255, 255, 0.95)' : theme.text;
  const ctaBorderColor = isDarkMode
    ? 'rgba(255, 255, 255, 0.28)'
    : 'rgba(26, 54, 93, 0.24)';
  const ctaBackground = isDarkMode
    ? 'rgba(3, 38, 46, 0.36)'
    : 'rgba(232, 246, 248, 0.54)';
  const shimmerColors = isDarkMode
    ? ([
        'rgba(255, 255, 255, 0)',
        'rgba(255, 255, 255, 0.05)',
        'rgba(255, 255, 255, 0.09)',
        'rgba(255, 255, 255, 0.04)',
        'rgba(255, 255, 255, 0)',
      ] as const)
    : ([
        'rgba(255, 255, 255, 0)',
        'rgba(255, 255, 255, 0.14)',
        'rgba(255, 255, 255, 0.28)',
        'rgba(255, 255, 255, 0.10)',
        'rgba(255, 255, 255, 0)',
      ] as const);

  const heroLift = Math.round(screenHeight * 0.085);
  const footerBottomPad = Math.max(74, Math.round(screenHeight * 0.095));

  return (
    <View style={styles.root} onTouchStart={handleTouchStart}>
      {/* Upper-third hero floating freely over the sacred water caustics */}
      <View style={[styles.heroStage, { paddingBottom: heroLift }]}>
        <Animated.View style={[styles.titleBlock, animatedTitleStyle]}>
          <Text style={[styles.title, { color: theme.text }]}>kriya</Text>
          <Text style={[styles.tagline, { color: theme.textSecondary }]}>
            ancient wisdom, modern rhythm
          </Text>
        </Animated.View>
      </View>

      {/* Quiet metadata pill + floating frosted-glass CTA */}
      <View style={[styles.footer, { paddingBottom: footerBottomPad }]}>
        <Animated.View
          style={[
            styles.subtitlePill,
            animatedSubtitleStyle,
            {
              borderColor: pillBorderColor,
              backgroundColor: pillBackgroundColor,
            },
          ]}
        >
          <Text style={[styles.subtitle, { color: pillTextColor }]}>
            free • offline • no signup • open source
          </Text>
        </Animated.View>

        <View
          ref={ctaAnchorRef}
          onLayout={measureCtaAnchor}
          style={styles.ctaAnchor}
        >
          <Animated.View style={[styles.ctaWrap, animatedCtaStyle]}>
            <PressableScale
              onPressIn={handlePressIn}
              onPressOut={handlePressOut}
              onPress={handleBegin}
              rippleColor="transparent"
              accessibilityRole="button"
              accessibilityLabel="Begin the Journey"
              style={[
                styles.actionButton,
                {
                  backgroundColor: ctaBackground,
                  borderColor: ctaBorderColor,
                  shadowColor: isDarkMode ? '#001c22' : '#1a365d',
                },
              ]}
            >
              <View pointerEvents="none" style={styles.shimmerContainer}>
                <Animated.View style={[styles.shimmerOverlay, animatedShimmerStyle]}>
                  <LinearGradient
                    colors={shimmerColors}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.shimmerGradient}
                  />
                </Animated.View>
              </View>
              <Text style={[styles.buttonText, { color: theme.text }]}>
                Begin the Journey
              </Text>
            </PressableScale>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  heroStage: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  titleBlock: {
    alignItems: 'center',
  },
  title: {
    fontSize: 80,
    textAlign: 'center',
    fontFamily: 'Instrument Serif',
    fontStyle: 'italic',
    letterSpacing: 2,
    fontWeight: '200',
    textShadowColor: 'rgba(0, 0, 0, 0.24)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 14,
  },
  tagline: {
    marginTop: 4,
    fontSize: 17,
    textAlign: 'center',
    letterSpacing: 0.6,
    fontFamily: 'Cedarville Cursive',
    textShadowColor: 'rgba(0, 0, 0, 0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  footer: {
    width: '100%',
    alignItems: 'center',
    gap: 22,
  },
  subtitlePill: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    alignItems: 'center',
    borderWidth: 0.9,
    borderRadius: 999,
  },
  subtitle: {
    fontSize: 8.5,
    textAlign: 'center',
    letterSpacing: 1.1,
    fontWeight: '300',
    fontFamily: 'Space Mono',
  },
  ctaAnchor: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaWrap: {
    alignItems: 'center',
  },
  actionButton: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: 36,
    paddingVertical: 15,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 4,
  },
  shimmerContainer: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
    borderRadius: 999,
  },
  shimmerOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 110,
    transform: [{ skewX: '-15deg' }],
  },
  shimmerGradient: {
    flex: 1,
    width: '100%',
  },
  buttonText: {
    fontSize: 13,
    letterSpacing: 2.1,
    fontFamily: 'Space Mono',
  },
});
