import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import Feather from "@react-native-vector-icons/feather/static";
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
} from 'react-native-reanimated';

import {
  Theme,
  CHEVRON_BOUNCE_DURATION,
  SHIMMER_SLIDE_DURATION,
  SHIMMER_PAUSE_DURATION,
  SHIMMER_START_DELAY,
} from '../../lib/onboarding/constants';
import { beginJourneyHaptic } from '../../lib/haptics';

// ─── Motion spec (per animate-expo skill) ──────────────────────────
// Exits stay gentle: slow ease-out for a calm, unhurried farewell.
// Constant motion stays linear; reduced-motion exits stay quick.
const EASE_GENTLE = Easing.bezier(0.33, 1, 0.68, 1);
const EXIT_SLIDE_DURATION = 550;
const EXIT_FADE_DURATION = 500;
const REDUCED_EXIT_FADE_DURATION = 150;
const CHEVRON_EASE = Easing.bezier(0.42, 0, 0.58, 1);

type WelcomeScreenProps = {
  theme: Theme;
  onBegin: () => void;
};

export default function WelcomeScreen({ theme, onBegin }: WelcomeScreenProps) {
  const { height: SCREEN_HEIGHT } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  // ─── Animated values ───────────────────────────────────────────
  const titleTranslateY = useSharedValue(0);
  const titleOpacity = useSharedValue(1);
  const subtitleTranslateY = useSharedValue(0);
  const subtitleOpacity = useSharedValue(1);
  const cardTranslateY = useSharedValue(0);
  const cardOpacity = useSharedValue(1);
  const shimmerTranslateX = useSharedValue(-200);
  const chevronTranslateY = useSharedValue(0);

  // Chevron bob: 0 → 4px and back, forever. Same curve the old EaseView
  // used ('easeInOut' = cubic-bezier(0.42, 0, 0.58, 1)).
  React.useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(chevronTranslateY);
      chevronTranslateY.set(0);
      return;
    }
    chevronTranslateY.set(
      withRepeat(
        withTiming(4, { duration: CHEVRON_BOUNCE_DURATION, easing: CHEVRON_EASE }),
        -1,
        true,
      ),
    );
    return () => cancelAnimation(chevronTranslateY);
  }, [chevronTranslateY, reducedMotion]);

  const animatedChevronStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: chevronTranslateY.get() }],
  }));

  const beginTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitingRef = React.useRef(false);

  React.useEffect(() => {
    return () => {
      if (beginTimerRef.current) clearTimeout(beginTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    // Reduced motion: no looping shimmer — the static button stands alone.
    if (reducedMotion) return;
    const timer = setTimeout(() => {
      shimmerTranslateX.value = withRepeat(
        withSequence(
          withTiming(-200, { duration: 0 }),
          withTiming(400, { duration: SHIMMER_SLIDE_DURATION, easing: Easing.linear }),
          withTiming(400, { duration: SHIMMER_PAUSE_DURATION }),
        ),
        -1,
        false,
      );
    }, SHIMMER_START_DELAY);

    return () => {
      clearTimeout(timer);
      cancelAnimation(shimmerTranslateX);
    };
  }, [shimmerTranslateX, reducedMotion]);

  // ─── Animated styles ───────────────────────────────────────────
  const animatedTitleStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: titleTranslateY.get() }],
    opacity: titleOpacity.get(),
  }));

  const animatedSubtitleStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: subtitleTranslateY.get() }],
    opacity: subtitleOpacity.get(),
  }));

  const animatedCardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: cardTranslateY.get() }],
    opacity: cardOpacity.get(),
  }));



  const animatedShimmerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shimmerTranslateX.get() }],
  }));

  // ─── Handle "Begin the Journey" ────────────────────────────────
  const handleBegin = () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    beginJourneyHaptic();

    // Reduced motion: keep the opacity state change, drop all translation.
    if (reducedMotion) {
      titleOpacity.set(withTiming(0, { duration: REDUCED_EXIT_FADE_DURATION }));
      subtitleOpacity.set(withTiming(0, { duration: REDUCED_EXIT_FADE_DURATION }));
      cardOpacity.set(withTiming(0, { duration: REDUCED_EXIT_FADE_DURATION }));
      beginTimerRef.current = setTimeout(onBegin, REDUCED_EXIT_FADE_DURATION);
      return;
    }

    // Slide title up, subtitle up, card down — then notify parent.
    titleTranslateY.set(withTiming(-200, { duration: EXIT_SLIDE_DURATION, easing: EASE_GENTLE }));
    titleOpacity.set(withTiming(0, { duration: EXIT_FADE_DURATION }));
    subtitleTranslateY.set(withTiming(-100, { duration: EXIT_SLIDE_DURATION, easing: EASE_GENTLE }));
    subtitleOpacity.set(withTiming(0, { duration: EXIT_FADE_DURATION }));
    cardTranslateY.set(withTiming(300, { duration: EXIT_SLIDE_DURATION, easing: EASE_GENTLE }));
    cardOpacity.set(withTiming(0, { duration: EXIT_FADE_DURATION }));

    beginTimerRef.current = setTimeout(onBegin, EXIT_SLIDE_DURATION);
  };

  return (
    <>
      {/* Title block */}
      <View style={styles.content}>
        <Animated.View style={[styles.titleContainer, animatedTitleStyle]}>
          <Text style={[styles.title, { color: theme.text }]}>kriya</Text>
          <Text style={[styles.tagline, { color: theme.textSecondary }]}>
              ancient wisdom, modern rhythm
          </Text>
        </Animated.View>

        <Animated.View
          style={[
            styles.subtitleContainer,
            animatedSubtitleStyle,
            { borderColor: theme.text },
          ]}
        >
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            free • offline • no signup • open source
          </Text>
        </Animated.View>
      </View>

      {/* Bottom card */}
      <Animated.View
        style={[
          styles.bottomCard,
          animatedCardStyle,
          { backgroundColor: theme.cardBackground, height: SCREEN_HEIGHT * 0.3 },
        ]}
      >
        <View style={styles.cardContent}>
          {/* Static when reduced motion is on: the loop never starts. */}
          <Animated.View style={[styles.arrowContainer, animatedChevronStyle]}>
            <Feather name="chevrons-down" size={30} color={theme.arrowColor} />
          </Animated.View>

          <PressableScale
            onPress={handleBegin}
            rippleColor="transparent"
            style={[
              styles.actionButton,
              { backgroundColor: theme.buttonBackground, borderColor: theme.border },
            ]}
          >
            <View style={styles.shimmerContainer}>
              <Animated.View style={[styles.shimmerOverlay, animatedShimmerStyle]}>
                <LinearGradient
                  colors={[
                    'rgba(255, 255, 255, 0)',
                    'rgba(255, 255, 255, 0.051)',
                    'rgba(255, 255, 255, 0.051)',
                    'rgba(255, 255, 255, 0.04)',
                    'rgba(255, 255, 255, 0)',
                  ]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.shimmerGradient}
                />
              </Animated.View>
            </View>
            <Text style={[styles.buttonText, { color: theme.text }]}>Begin the Journey</Text>
            {/* <Text style={styles.lotusIcon}>🪷</Text> */}
          </PressableScale>
        </View>
      </Animated.View>
    </>
  );
}

// ─── Styles ────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  content: {
    flex: 1,
    justifyContent: 'space-evenly',
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  titleContainer: {
    marginTop: -100,
  },
  title: {
    fontSize: 80,
    textAlign: 'center',
    fontFamily: 'Instrument Serif',
    fontStyle: 'italic',
    letterSpacing: 2,
    fontWeight: '200',
    textShadowColor: 'rgba(0, 0, 0, 0.25)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12,
  },
  tagline: {
    fontSize: 12,
    textAlign: 'center',
    letterSpacing: 0.8,
    fontWeight: '400',
    marginTop: 10,
    fontFamily: 'Source Serif Pro',
    textShadowColor: 'rgba(0, 0, 0, 0.3)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  subtitleContainer: {
    padding: 10,
    alignItems: 'center',
    borderWidth: 0.5,
    borderRadius: 30,
    paddingHorizontal: 13,
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 8,
    textAlign: 'center',
    letterSpacing: 1,
    fontWeight: '300',
    fontFamily: 'Space Mono',
  },
  bottomCard: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    overflow: 'hidden',
  },
  cardContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    paddingVertical: 40,

  },
  arrowContainer: {
    alignItems: 'center',


  },
  actionButton: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 29,
    borderWidth: 1.25,
    marginTop: 16,
    marginBottom: 34,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#00fff783',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 7,
    elevation: 6,
    transform: [{ translateY: -2 }],

  },
  shimmerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    borderRadius: 25,
  },
  shimmerOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 100,
    transform: [{ skewX: '-15deg' }],
  },
  shimmerGradient: {
    flex: 1,
    width: '100%',
  },
  buttonText: {
    fontSize: 13,
    letterSpacing: 2,

    fontFamily: 'Space Mono',

  },
});
