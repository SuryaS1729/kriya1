import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type * as images from '@typegpu/kit/images';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useReducedMotion,
  withDelay,
  withTiming,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';

import {
  Theme,
  GITA_IMAGE_URL,
  LOADING_TEXTS,
} from '../../lib/onboarding/constants';
import WaveDotsLoader from '../../components/WaveDotsLoader';
import ParticleRevealStage from '../../components/onboarding/ParticleRevealStage';
import { loadPaintingPicture } from '../../components/onboarding/loadPaintingPicture';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const PARTICLE_REVEAL_DURATION = 3600;

type LoadingScreenProps = {
  theme: Theme;
  /** Decoded painting preloaded during welcome so GPU formation starts on frame 0. */
  preloadedPicture?: images.Picture | null;
  preloadFailed?: boolean;
};

type Offset = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

export default function LoadingScreen({
  theme,
  preloadedPicture,
  preloadFailed = false,
}: LoadingScreenProps) {
  const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const [localPicture, setLocalPicture] = useState<images.Picture | null>(null);
  const [localDecodeFailed, setLocalDecodeFailed] = useState(false);
  const [gpuFailed, setGpuFailed] = useState(false);
  const [fallbackImageError, setFallbackImageError] = useState(false);
  const [currentLoadingText, setCurrentLoadingText] = useState(LOADING_TEXTS[0]);
  const [containerOffset, setContainerOffset] = useState<Offset | null>(null);
  const [slotBox, setSlotBox] = useState<Box | null>(null);

  const picture = preloadedPicture ?? localPicture;
  const decodeFailed = preloadFailed || localDecodeFailed;
  const useStaticImage = reducedMotion || gpuFailed || decodeFailed;
  const showUnavailable = fallbackImageError;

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

  const loadingOpacity = useSharedValue(0);
  const creditOpacity = useSharedValue(0);
  const loadingTextOpacity = useSharedValue(0);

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

  // Fade in the painting credit as the suspended gold dust coalesces into form.
  useEffect(() => {
    if (!useStaticImage && !picture && !showUnavailable) return;
    if (useStaticImage || showUnavailable) {
      creditOpacity.set(withTiming(0.7, { duration: 200, easing: EASE_OUT }));
      return () => cancelAnimation(creditOpacity);
    }
    creditOpacity.set(
      withDelay(1800, withTiming(0.7, { duration: 900, easing: EASE_OUT })),
    );
    return () => cancelAnimation(creditOpacity);
  }, [creditOpacity, picture, showUnavailable, useStaticImage]);

  // Cycle through loading texts.
  useEffect(() => {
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

    return () => timers.forEach(clearTimeout);
  }, [loadingTextOpacity]);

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

  const topHalfHeight = SCREEN_HEIGHT * 0.52;
  const canvasHeight = Math.max(
    Math.ceil(SCREEN_HEIGHT * 0.65),
    targetRect ? Math.ceil(targetRect.y + targetRect.height + 40) : 0,
  );

  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: loadingOpacity.get(),
  }));

  const animatedCreditStyle = useAnimatedStyle(() => ({
    opacity: creditOpacity.get(),
  }));

  const animatedTextStyle = useAnimatedStyle(() => ({
    opacity: loadingTextOpacity.get(),
  }));

  const isDarkMode = theme.text === 'white';

  return (
    <View style={styles.root}>
      {/* Full-top-bleed WebGPU layer: 7,600+ gold dust grains + star sparkles at 100% GPU speed. */}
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
            durationMs={PARTICLE_REVEAL_DURATION}
            isDarkMode={isDarkMode}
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

        <Animated.Text
          style={[styles.loadingText, animatedTextStyle, { color: theme.textSecondary }]}
        >
          {currentLoadingText}
        </Animated.Text>

        <View style={styles.spinnerWrapper}>
          <WaveDotsLoader color={theme.text} />
        </View>
      </Animated.View>
    </View>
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
  },
});
