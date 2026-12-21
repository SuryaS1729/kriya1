import React, { useCallback, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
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

export type WelcomeRingAnchor = {
  x: number;
  y: number;
  radius: number;
};

type WelcomeScreenProps = {
  theme: Theme;
  isDarkMode: boolean;
  /** Shared UI-thread transition progress: 0 = welcome resting, 1 = slides settled. */
  transitionProgress: SharedValue<number>;
  /** Reports exact window-space center of the hero emblem for the TypeGPU cymatic rings. */
  onRingAnchorChange?: (anchor: WelcomeRingAnchor) => void;
  /** Shown only under reduced motion or WebGPU fallback. */
  showStaticFallbackRing?: boolean;
  onPressIn?: () => void;
  onPressOut?: () => void;
  onBegin: () => void;
};

export default function WelcomeScreen({
  theme,
  isDarkMode,
  transitionProgress,
  onRingAnchorChange,
  showStaticFallbackRing = false,
  onPressIn,
  onPressOut,
  onBegin,
}: WelcomeScreenProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const heroAnchorRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const begunRef = useRef(false);
  const shimmerTranslateX = useSharedValue(-220);

  const ringRadius = Math.min(screenWidth * 0.36, screenHeight * 0.19, 148);

  const measureHeroAnchor = useCallback(() => {
    const node = heroAnchorRef.current;
    if (!node || !onRingAnchorChange) return;
    node.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      onRingAnchorChange({
        x: x + width * 0.5,
        y: y + height * 0.5,
        radius: ringRadius,
      });
    });
  }, [onRingAnchorChange, ringRadius]);

  useEffect(() => {
    const raf = requestAnimationFrame(measureHeroAnchor);
    return () => cancelAnimationFrame(raf);
  }, [measureHeroAnchor, screenWidth, screenHeight]);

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

  // ─── UI-thread exit choreography synchronized to the GPU aperture morph ───
  const animatedTitleStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.42);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      opacity: 1 - eased,
      transform: reducedMotion
        ? []
        : [{ translateY: -18 * eased }, { scale: 1 + 0.03 * eased }],
    };
  });

  const animatedSubtitleStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.34);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      opacity: 1 - eased,
      transform: reducedMotion ? [] : [{ translateY: -8 * eased }],
    };
  });

  const animatedCtaStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.36);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      opacity: 1 - eased,
      transform: reducedMotion
        ? []
        : [{ translateY: 14 * eased }, { scale: 1 - 0.04 * eased }],
    };
  });

  const animatedFallbackRingStyle = useAnimatedStyle(() => {
    const p = transitionProgress.get();
    const t = Math.min(1, p / 0.44);
    return {
      opacity: 1 - t,
    };
  });

  const animatedShimmerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shimmerTranslateX.get() }],
  }));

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

  const goldHairline = isDarkMode
    ? 'rgba(255, 224, 150, 0.28)'
    : 'rgba(138, 96, 26, 0.26)';
  const ctaBorderColor = isDarkMode
    ? 'rgba(255, 226, 158, 0.42)'
    : 'rgba(142, 98, 26, 0.34)';
  const ctaBackground = isDarkMode
    ? 'rgba(3, 38, 46, 0.62)'
    : 'rgba(232, 246, 248, 0.78)';
  const shimmerColors = isDarkMode
    ? ([
        'rgba(255, 232, 175, 0)',
        'rgba(255, 232, 175, 0.08)',
        'rgba(255, 245, 214, 0.14)',
        'rgba(255, 232, 175, 0.06)',
        'rgba(255, 232, 175, 0)',
      ] as const)
    : ([
        'rgba(180, 130, 40, 0)',
        'rgba(180, 130, 40, 0.06)',
        'rgba(255, 255, 255, 0.32)',
        'rgba(180, 130, 40, 0.05)',
        'rgba(180, 130, 40, 0)',
      ] as const);

  return (
    <View style={styles.root}>
      {/* Upper-center sacred hero — aligned right inside the TypeGPU cymatic ring */}
      <View style={styles.heroStage}>
        <View
          ref={heroAnchorRef}
          onLayout={measureHeroAnchor}
          style={[
            styles.heroAnchor,
            { width: ringRadius * 2, height: ringRadius * 2 },
          ]}
        >
          {showStaticFallbackRing && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.fallbackRing,
                animatedFallbackRingStyle,
                {
                  width: ringRadius * 2,
                  height: ringRadius * 2,
                  borderRadius: ringRadius,
                  borderColor: goldHairline,
                },
              ]}
            />
          )}

          <Animated.View style={[styles.titleBlock, animatedTitleStyle]}>
            <Text style={[styles.title, { color: theme.text }]}>kriya</Text>
            <Text style={[styles.tagline, { color: theme.textSecondary }]}>
              ancient wisdom, modern rhythm
            </Text>
          </Animated.View>
        </View>
      </View>

      {/* Lower quiet metadata & floating glass CTA */}
      <View style={styles.footer}>
        <Animated.View
          style={[
            styles.subtitlePill,
            animatedSubtitleStyle,
            { borderColor: goldHairline },
          ]}
        >
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            free • offline • no signup • open source
          </Text>
        </Animated.View>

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
                shadowColor: isDarkMode ? '#ffd87a' : '#7a5a1e',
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
    paddingTop: 12,
  },
  heroAnchor: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  fallbackRing: {
    position: 'absolute',
    borderWidth: 1,
  },
  titleBlock: {
    alignItems: 'center',
    marginBottom: 8,
  },
  title: {
    fontSize: 80,
    textAlign: 'center',
    fontFamily: 'Instrument Serif',
    fontStyle: 'italic',
    letterSpacing: 2,
    fontWeight: '200',
    textShadowColor: 'rgba(0, 0, 0, 0.22)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12,
  },
  tagline: {
    fontSize: 12.5,
    textAlign: 'center',
    letterSpacing: 0.9,
    fontWeight: '400',
    marginTop: 8,
    fontFamily: 'Source Serif Pro',
    textShadowColor: 'rgba(0, 0, 0, 0.25)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  footer: {
    width: '100%',
    alignItems: 'center',
    paddingBottom: 38,
    gap: 24,
  },
  subtitlePill: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    alignItems: 'center',
    borderWidth: 0.75,
    borderRadius: 999,
  },
  subtitle: {
    fontSize: 8.5,
    textAlign: 'center',
    letterSpacing: 1.1,
    fontWeight: '300',
    fontFamily: 'Space Mono',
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
