import React, { useEffect, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from "@react-native-vector-icons/feather/static";
// Remove this line: import * as Haptics from 'expo-haptics';
// Add this instead:
import { buttonPressHaptic, selectionHaptic, errorHaptic, focusCompleteHaptic } from '../lib/haptics';
import { useLocalSearchParams, router } from 'expo-router';
import Animated, { useSharedValue, withTiming, useAnimatedStyle, interpolateColor, Easing, runOnJS } from 'react-native-reanimated';

// Import components
import BlurBackground from '../components/BlurBackground';
import BlurEdge from '../components/BlurEdge';
import { StatusBar } from 'expo-status-bar';
import { useKriya } from '../lib/store';

const AnimatedFeather = Animated.createAnimatedComponent(Feather);

export default function FocusMode() {
  const { title } = useLocalSearchParams();
  const insets = useSafeAreaInsets();
  const isDarkMode = useKriya(s => s.isDarkMode);
  const addFocusSession = useKriya(s => s.addFocusSession);

  const [timeLeft, setTimeLeft] = React.useState(25 * 60);
  const [isRunning, setIsRunning] = React.useState(true);
  const [sessionCompleted, setSessionCompleted] = React.useState(false);
  const fadeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Animated values for content fade (everything except buttons)
  const contentOpacity = useSharedValue(1);
  // Animated value for button color transition
  const buttonColorProgress = useSharedValue(0);

  // Callback functions to handle shared value updates
  const restoreOpacity = useCallback(() => {
    contentOpacity.value = withTiming(1, {
      duration: 300,
      easing: Easing.out(Easing.cubic),
    });
    buttonColorProgress.value = withTiming(0, {
      duration: 300,
      easing: Easing.out(Easing.cubic),
    });
  }, [contentOpacity, buttonColorProgress]);

  const handleSessionComplete = useCallback(() => {
    // Changed from direct Haptics call
    focusCompleteHaptic(); // Bell toll — the session is complete
    setIsRunning(false);
    setSessionCompleted(true);
    addFocusSession();
    // console.log('🎯 Focus session completed and recorded!');
    
    // Use runOnJS to safely update shared values
    runOnJS(restoreOpacity)();
  }, [addFocusSession, restoreOpacity]);

  // Timer effect
  useEffect(() => {
    if (!isRunning || sessionCompleted) return;

    const interval = setInterval(() => {
      setTimeLeft((prev) => {
        const newTime = prev > 0 ? prev - 1 : 0;
        if (newTime === 0) {
          // Use runOnJS to call the completion handler
          runOnJS(handleSessionComplete)();
        }
        return newTime;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isRunning, sessionCompleted, handleSessionComplete]);

  // Fade effect - separate useEffect
  useEffect(() => {
    if (!isRunning) return;

    // Clear any existing timeout
    if (fadeTimeoutRef.current) {
      clearTimeout(fadeTimeoutRef.current);
    }

    // Set new fade timeout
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

  // Handle pause/resume
  const toggleTimer = useCallback(() => {
    // Add different haptics for play vs pause
    if (isRunning) {
      selectionHaptic(); // Light haptic for pausing
    } else {
      buttonPressHaptic(); // Medium haptic for resuming
    }
    
    setIsRunning(!isRunning);
    
    if (isRunning) {
      // If pausing, restore full opacity immediately
      contentOpacity.value = withTiming(1, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
      buttonColorProgress.value = withTiming(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
    }
  }, [isRunning, contentOpacity, buttonColorProgress]);

  // Handle early exit
  const handleExit = useCallback(() => {
    if (timeLeft > 0 && !sessionCompleted) {
      // Session was not completed - give warning haptic
      errorHaptic(); // Warning haptic for early exit
      // console.log('🚫 Focus session exited early - not recorded');
    } else {
      // Normal exit after completion
      buttonPressHaptic(); // Light haptic for normal exit
    }
    router.back();
  }, [timeLeft, sessionCompleted]);

  // Handle reset timer
  const resetTimer = useCallback(() => {
    selectionHaptic(); // Light haptic for reset action
    setTimeLeft(25 * 60);
    setIsRunning(false);
    setSessionCompleted(false);
    contentOpacity.value = withTiming(1, {
      duration: 200,
      easing: Easing.out(Easing.cubic),
    });
    buttonColorProgress.value = withTiming(0, {
      duration: 200,
      easing: Easing.out(Easing.cubic),
    });
  }, [contentOpacity, buttonColorProgress]);

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;

  // ...existing getThemeColors function and other code remains the same...
  const getThemeColors = () => {
    if (isDarkMode) {
      return {
        container: '#0f172a',
        text: '#f8fafc',
        mutedText: '#94a3b8',
        // Play/pause: the same quiet slate-blue as Home's calendar/profile
        // buttons (fill a touch lighter so it reads as the primary action
        // next to the exit button). Second value is the dimmed state once
        // the session settles.
        primaryButton: ['#2a4d73', '#132138ff'],
        playIconColor: ['#c3d4ee', '#a0b4bcff'],
        secondaryButton: '#122035ff',
        successButton: '#10b981',
        buttonBorder: ['#2a4d73', '#273241ff'],
        iconColor: ['#ffffff', '#a0b4bcff'],
        blurOverlay: ["#00000088", "#00000000"],
        blurOverlayBottom: ["#00000000", "#00000064"],
      };
    } else {
      return {
        container: '#ffffffb2',
        text: '#1e293bb9',
        mutedText: '#64748b',
        // Light mode matches Home's buttons: pale blue fill, periwinkle icon.
        primaryButton: ['#e9effa', '#d1d1d1ff'],
        playIconColor: ['#7493d7', '#7b7b7bff'],
        secondaryButton: '#d1d1d1ff',
        successButton: '#34d399',
        buttonBorder: ['#c7d4ee', '#cbd5e1'],
        iconColor: ['#ffffffff', '#7b7b7bff'],
        blurOverlay: ["#ffffff88", "#ffffff00"],
        blurOverlayBottom: ["#ffffff00", "#ffffff64"],
      };
    }
  };

  const themeColors = getThemeColors();

  // ...existing animated styles remain the same...
  const animatedBackgroundStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const animatedContentStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const animatedButtonStyle = useAnimatedStyle(() => {
    const backgroundColor = interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.primaryButton
    );
    
    return {
      backgroundColor,
    };
  });

  const animatedButtonBorderStyle = useAnimatedStyle(() => {
    const borderColor = interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.buttonBorder
    );
    
    const borderWidth = buttonColorProgress.value * 0;
    
    return {
      borderColor,
      borderWidth,
    };
  });

  const animatedPlayIconStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.playIconColor
    ),
  }));

  const animatedIconStyle = useAnimatedStyle(() => {
    const color = interpolateColor(
      buttonColorProgress.value,
      [0, 1],
      themeColors.iconColor
    );

    return {
      color,
    };
  });

  // ...existing dynamic styles remain the same...
  const dynamicStyles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: themeColors.container,
    },
    taskTitle: {
      fontSize: 28,
      fontWeight: '700',
      color: themeColors.text,
      textAlign: 'center',
      letterSpacing: 0.5,
      fontFamily: "Instrument Serif",
      fontStyle: "italic",
    },
    timerText: {
      fontSize: 64,
      fontWeight: '300',
      color: themeColors.text,
      fontVariant: ['tabular-nums'],
    },
    timerLabel: {
      fontSize: 16,
      fontWeight: '500',
      color: themeColors.mutedText,
      marginTop: 8,
      textTransform: 'uppercase',
      letterSpacing: 1,
    },
    secondaryButton: {
      backgroundColor: themeColors.secondaryButton,
    },
    successButton: {
      backgroundColor: themeColors.successButton,
    },
    completedText: {
      fontSize: 20,
      fontWeight: '600',
      color: themeColors.successButton,
      textAlign: 'center',
      marginTop: 16,
    },
  });

  return (
    <View style={dynamicStyles.container}>
      <StatusBar hidden={true} />

      {/* Animated Background with opacity control */}
      <Animated.View style={[StyleSheet.absoluteFill, animatedBackgroundStyle]}>
        <BlurBackground />
        
        {/* Top Edge Blur */}
        <BlurEdge
          height={80 + insets.top}
          colors={themeColors.blurOverlay}
          style={[styles.blur, styles.topBlur, { top: 0 }]}
        />

        {/* Bottom Edge Blur */}
        <BlurEdge
          height={50 + insets.bottom}
          colors={themeColors.blurOverlayBottom}
          style={[styles.blur, styles.bottomBlur, { bottom: 0 }]}
        />
      </Animated.View>

      {/* Content */}
      <View style={[styles.content, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        {/* Task Title - Positioned at the top */}
        <Animated.View style={[styles.titleContainer, animatedContentStyle]}>
          <Text style={dynamicStyles.taskTitle}>
            {title || 'Focus Session'}
          </Text>
        </Animated.View>

        {/* Timer - Centered */}
        <Animated.View style={[styles.timerContainer, animatedContentStyle]}>
          <Text style={dynamicStyles.timerText}>
            {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
          </Text>
          <Text style={dynamicStyles.timerLabel}>
            {timeLeft === 0 ? 'Session Complete!' : isRunning ? 'Focus Time' : 'Paused'}
          </Text>
          {sessionCompleted && (
            <Text style={dynamicStyles.completedText}>
              🎯 Focus session recorded!
            </Text>
          )}
        </Animated.View>

        {/* Actions - Positioned at the bottom */}
        <View style={styles.actions}>
          {!sessionCompleted ? (
            <>
              {/* Play/Pause Button */}
              <Pressable onPress={toggleTimer}>
                <Animated.View style={[styles.actionButton, animatedButtonStyle, animatedButtonBorderStyle]}>
                  <AnimatedFeather
                    name={isRunning ? 'pause' : 'play'}
                    size={24}
                    style={animatedPlayIconStyle}
                  />
                </Animated.View>
              </Pressable>
              
              {/* Exit Button */}
              <Pressable onPress={handleExit} style={[styles.actionButton, dynamicStyles.secondaryButton]}>
                <AnimatedFeather name="x" size={24} style={animatedIconStyle} />
              </Pressable>
            </>
          ) : (
            <>
              {/* New Session Button */}
              <Pressable onPress={resetTimer} style={[styles.actionButton, dynamicStyles.successButton]}>
                <Feather name="refresh-cw" size={24} color="#ffffff" />
              </Pressable>
              
              {/* Done Button */}
              <Pressable onPress={handleExit} style={[styles.actionButton, dynamicStyles.secondaryButton]}>
                <Feather name="check" size={24} color="#ffffff" />
              </Pressable>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

// ...existing styles remain the same...
const styles = StyleSheet.create({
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
