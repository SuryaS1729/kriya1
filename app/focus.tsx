import React, { useEffect, useRef, useCallback, useState } from 'react';
import { AppState, View, Text, StyleSheet, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from "@react-native-vector-icons/feather/static";
import { buttonPressHaptic, selectionHaptic, errorHaptic, focusCompleteHaptic } from '../lib/haptics';
import { useLocalSearchParams, router } from 'expo-router';
import Animated, { useSharedValue, withTiming, useAnimatedStyle, interpolateColor, Easing } from 'react-native-reanimated';

import BlurBackground from '../components/BlurBackground';
import BlurEdge from '../components/BlurEdge';
import { StatusBar } from 'expo-status-bar';
import { useKriya } from '../lib/store';

const AnimatedFeather = Animated.createAnimatedComponent(Feather);
const SESSION_SECONDS = 25 * 60;

const DARK_THEME = {
  container: '#0f172a',
  text: '#f8fafc',
  mutedText: '#94a3b8',
  primaryButton: ['#2a4d73', '#132138ff'] as [string, string],
  playIconColor: ['#c3d4ee', '#a0b4bcff'] as [string, string],
  secondaryButton: '#122035ff',
  successButton: '#10b981',
  iconColor: ['#ffffff', '#a0b4bcff'] as [string, string],
  blurOverlay: ['#00000088', '#00000000'] as [string, string],
  blurOverlayBottom: ['#00000000', '#00000064'] as [string, string],
};

const LIGHT_THEME = {
  container: '#ffffffb2',
  text: '#1e293bb9',
  mutedText: '#64748b',
  primaryButton: ['#e9effa', '#d1d1d1ff'] as [string, string],
  playIconColor: ['#7493d7', '#7b7b7bff'] as [string, string],
  secondaryButton: '#d1d1d1ff',
  successButton: '#34d399',
  iconColor: ['#ffffffff', '#7b7b7bff'] as [string, string],
  blurOverlay: ['#ffffff88', '#ffffff00'] as [string, string],
  blurOverlayBottom: ['#ffffff00', '#ffffff64'] as [string, string],
};

type FocusTheme = typeof DARK_THEME;

// Isolated countdown display so the 1-second tick only re-renders these two
// Text nodes — not BlurBackground, BlurEdge, or the animated buttons.
const FocusCountdown = React.memo(function FocusCountdown({
  isRunning,
  sessionCompleted,
  resetNonce,
  themeColors,
  onComplete,
}: {
  isRunning: boolean;
  sessionCompleted: boolean;
  resetNonce: number;
  themeColors: FocusTheme;
  onComplete: () => void;
}) {
  const [timeLeft, setTimeLeft] = useState(SESSION_SECONDS);
  const remainingRef = useRef(SESSION_SECONDS);
  const endTimeRef = useRef<number | null>(null);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    remainingRef.current = SESSION_SECONDS;
    endTimeRef.current = null;
    completedRef.current = false;
    setTimeLeft(SESSION_SECONDS);
  }, [resetNonce]);

  useEffect(() => {
    if (!isRunning || sessionCompleted) {
      endTimeRef.current = null;
      return;
    }

    endTimeRef.current = Date.now() + remainingRef.current * 1000;

    const syncRemaining = () => {
      if (endTimeRef.current === null || completedRef.current) return;
      const secs = Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000));
      remainingRef.current = secs;
      setTimeLeft(secs);
      if (secs === 0 && !completedRef.current) {
        completedRef.current = true;
        endTimeRef.current = null;
        onCompleteRef.current();
      }
    };

    const interval = setInterval(syncRemaining, 1000);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncRemaining();
    });

    return () => {
      clearInterval(interval);
      appStateSub.remove();
      if (endTimeRef.current !== null && !completedRef.current) {
        remainingRef.current = Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000));
        endTimeRef.current = null;
      }
    };
  }, [isRunning, sessionCompleted]);

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;

  return (
    <>
      <Text style={[styles.timerText, { color: themeColors.text }]}>
        {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
      </Text>
      <Text style={[styles.timerLabel, { color: themeColors.mutedText }]}>
        {timeLeft === 0 ? 'Session Complete!' : isRunning ? 'Focus Time' : 'Paused'}
      </Text>
      {sessionCompleted && (
        <Text style={[styles.completedText, { color: themeColors.successButton }]}>
          🎯 Focus session recorded!
        </Text>
      )}
    </>
  );
});

export default function FocusMode() {
  const { title } = useLocalSearchParams();
  const insets = useSafeAreaInsets();
  const isDarkMode = useKriya(s => s.isDarkMode);
  const addFocusSession = useKriya(s => s.addFocusSession);

  const [isRunning, setIsRunning] = useState(true);
  const [sessionCompleted, setSessionCompleted] = useState(false);
  const [resetNonce, setResetNonce] = useState(0);
  const fadeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const themeColors = isDarkMode ? DARK_THEME : LIGHT_THEME;

  // Animated values for content fade (everything except buttons)
  const contentOpacity = useSharedValue(1);
  // Animated value for button color transition
  const buttonColorProgress = useSharedValue(0);

  const restoreOpacity = useCallback((duration = 300) => {
    contentOpacity.value = withTiming(1, {
      duration,
      easing: Easing.out(Easing.cubic),
    });
    buttonColorProgress.value = withTiming(0, {
      duration,
      easing: Easing.out(Easing.cubic),
    });
  }, [contentOpacity, buttonColorProgress]);

  const handleSessionComplete = useCallback(() => {
    focusCompleteHaptic();
    setIsRunning(false);
    setSessionCompleted(true);
    addFocusSession();
    restoreOpacity(300);
  }, [addFocusSession, restoreOpacity]);

  // Dim non-essential elements 5s into an active session
  useEffect(() => {
    if (!isRunning) return;

    if (fadeTimeoutRef.current) {
      clearTimeout(fadeTimeoutRef.current);
    }

    fadeTimeoutRef.current = setTimeout(() => {
      contentOpacity.value = withTiming(0.2, {
        duration: 700,
        easing: Easing.inOut(Easing.quad),
      });
      buttonColorProgress.value = withTiming(1, {
        duration: 700,
        easing: Easing.inOut(Easing.quad),
      });
    }, 5000);

    return () => {
      if (fadeTimeoutRef.current) {
        clearTimeout(fadeTimeoutRef.current);
      }
    };
  }, [isRunning, contentOpacity, buttonColorProgress]);

  const toggleTimer = useCallback(() => {
    if (isRunning) {
      selectionHaptic();
      restoreOpacity(200);
    } else {
      buttonPressHaptic();
    }
    setIsRunning((prev) => !prev);
  }, [isRunning, restoreOpacity]);

  const handleExit = useCallback(() => {
    if (!sessionCompleted) {
      errorHaptic();
    } else {
      buttonPressHaptic();
    }
    router.back();
  }, [sessionCompleted]);

  const resetTimer = useCallback(() => {
    selectionHaptic();
    setResetNonce((n) => n + 1);
    setIsRunning(false);
    setSessionCompleted(false);
    restoreOpacity(200);
  }, [restoreOpacity]);

  const animatedFadeStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const animatedButtonStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.primaryButton
    ),
  }));

  const animatedPlayIconStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.playIconColor
    ),
  }));

  const animatedIconStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.iconColor
    ),
  }));

  return (
    <View style={[styles.container, { backgroundColor: themeColors.container }]}>
      <StatusBar hidden={true} />

      {/* Animated Background with opacity control */}
      <Animated.View style={[StyleSheet.absoluteFill, animatedFadeStyle]}>
        <BlurBackground />

        {/* Top Edge Blur */}
        <BlurEdge
          height={80 + insets.top}
          colors={themeColors.blurOverlay}
          style={[styles.blur, styles.topBlur]}
        />

        {/* Bottom Edge Blur */}
        <BlurEdge
          height={50 + insets.bottom}
          colors={themeColors.blurOverlayBottom}
          style={[styles.blur, styles.bottomBlur]}
        />
      </Animated.View>

      {/* Content */}
      <View style={[styles.content, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        {/* Task Title - Positioned at the top */}
        <Animated.View style={[styles.titleContainer, animatedFadeStyle]}>
          <Text style={[styles.taskTitle, { color: themeColors.text }]}>
            {title || 'Focus Session'}
          </Text>
        </Animated.View>

        {/* Timer - Centered */}
        <Animated.View style={[styles.timerContainer, animatedFadeStyle]}>
          <FocusCountdown
            isRunning={isRunning}
            sessionCompleted={sessionCompleted}
            resetNonce={resetNonce}
            themeColors={themeColors}
            onComplete={handleSessionComplete}
          />
        </Animated.View>

        {/* Actions - Positioned at the bottom */}
        <View style={styles.actions}>
          {!sessionCompleted ? (
            <>
              {/* Play/Pause Button */}
              <Pressable onPress={toggleTimer}>
                <Animated.View style={[styles.actionButton, animatedButtonStyle]}>
                  <AnimatedFeather
                    name={isRunning ? 'pause' : 'play'}
                    size={24}
                    style={animatedPlayIconStyle}
                  />
                </Animated.View>
              </Pressable>

              {/* Exit Button */}
              <Pressable onPress={handleExit} style={[styles.actionButton, { backgroundColor: themeColors.secondaryButton }]}>
                <AnimatedFeather name="x" size={24} style={animatedIconStyle} />
              </Pressable>
            </>
          ) : (
            <>
              {/* New Session Button */}
              <Pressable onPress={resetTimer} style={[styles.actionButton, { backgroundColor: themeColors.successButton }]}>
                <Feather name="refresh-cw" size={24} color="#ffffff" />
              </Pressable>

              {/* Done Button */}
              <Pressable onPress={handleExit} style={[styles.actionButton, { backgroundColor: themeColors.secondaryButton }]}>
                <Feather name="check" size={24} color="#ffffff" />
              </Pressable>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'space-evenly',
    alignItems: 'center',
    zIndex: 1,
    paddingVertical: 20,
  },
  titleContainer: {
    alignItems: 'center',
    marginBottom: 5,
  },
  taskTitle: {
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 0.5,
    fontFamily: "Instrument Serif",
    fontStyle: "italic",
  },
  timerText: {
    fontSize: 64,
    fontWeight: '300',
    fontVariant: ['tabular-nums'],
  },
  timerLabel: {
    fontSize: 16,
    fontWeight: '500',
    marginTop: 8,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  completedText: {
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 16,
  },
  blur: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 2,
  },
  topBlur: {
    top: 0,
  },
  bottomBlur: {
    bottom: 0,
  },
  timerContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: 10,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 20,
    width: '100%',
    marginTop: 10,
  },
  actionButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
});
