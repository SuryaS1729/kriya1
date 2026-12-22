import React, { useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Linking,
  useWindowDimensions,
} from 'react-native';
import Feather from "@react-native-vector-icons/feather/static";
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  type SharedValue,
} from 'react-native-reanimated';

import type { FeatureStep as FeatureStepType, Theme } from '../../lib/onboarding/constants';
import type { VideoPlayer } from 'expo-video';

const SARVAM_URL = 'https://www.sarvam.ai/';
const VAGDHENU_URL = 'https://prathosh.in/vagdhenu/';

export type VideoRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type FeatureSlideProps = {
  step: FeatureStepType;
  theme: Theme;
  isActive: boolean;
  player?: VideoPlayer | null;
  /** Gates mounting the native VideoView/ExoPlayer so off-screen slides don't hold decoders. */
  shouldMountVideo?: boolean;
  /** Mutes silent demo loops while keeping voiceover slides audible. */
  muted?: boolean;
  /** Optional shared 0->1 reveal progress driven by the Welcome -> Slides morph. */
  entranceProgress?: SharedValue<number>;
  /** Reports exact resting window-space rect of the square video frame. */
  onVideoRectChange?: (rect: VideoRect) => void;
};

/** Inline replica of the "View in English" toggle pill */
function TranslateButton({ isDark }: { isDark: boolean }) {
  return (
    <View style={[
      styles.inlineToggleButton,
      { backgroundColor: isDark ? '#4b556365' : '#ffffffff' },
    ]}>
      <Text style={[
        styles.inlineToggleText,
        { color: isDark ? '#f9fafb' : '#000000ff' },
      ]}>
        View in English
      </Text>
    </View>
  );
}

/** Inline replica of the book-open "read more" pill */
function ReadMoreButton({ isDark }: { isDark: boolean }) {
  return (
    <View style={[
      styles.inlineDescButton,
      { backgroundColor: isDark ? '#4b556365' : '#ffffffff' },
    ]}>
      <Feather name="book-open" size={14} color={isDark ? '#f9fafb' : '#000000ff'} />
    </View>
  );
}

/**
 * Renders description text with inline button components by splitting
 * on {{translate}} and {{readmore}} placeholders. Everything is inside
 * a single <Text> so wrapping is handled natively.
 */
function RichDescription({
  description,
  textStyle,
  isDark,
}: {
  description: string;
  textStyle: object;
  isDark: boolean;
}) {
  const parts = description.split(/({{translate}}|{{readmore}})/);
  return (
    <Text style={textStyle}>
      {parts.map((part, i) => {
        if (part === '{{translate}}') return <TranslateButton key={i} isDark={isDark} />;
        if (part === '{{readmore}}') return <ReadMoreButton key={i} isDark={isDark} />;
        return part;
      })}
    </Text>
  );
}

/** Mounts a scoped VideoPlayer that automatically releases when unmounted. */
function LazyVideo({
  videoUrl,
  isActive,
  muted,
}: {
  videoUrl: string;
  isActive: boolean;
  muted: boolean;
}) {
  const player = useVideoPlayer(videoUrl, (p) => {
    p.loop = true;
    p.muted = muted;
    p.audioMixingMode = 'mixWithOthers';
  });
  const wasActiveRef = useRef(false);

  useEffect(() => {
    if (isActive) {
      wasActiveRef.current = true;
      player.play();
    } else if (wasActiveRef.current) {
      wasActiveRef.current = false;
      try {
        player.pause();
        player.currentTime = 0;
      } catch {
        // Player may already be released.
      }
    }
    return () => {
      try {
        player.pause();
      } catch {
        // Player may already be released.
      }
    };
  }, [isActive, player]);

  return (
    <VideoView
      style={styles.video}
      player={player}
      nativeControls={false}
      allowsPictureInPicture={false}
      surfaceType="textureView"
    />
  );
}

export default function FeatureSlide({
  step,
  theme,
  isActive,
  player: preloadedPlayer,
  shouldMountVideo = true,
  muted = false,
  entranceProgress,
  onVideoRectChange,
}: FeatureSlideProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const videoSlotRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const preloadedWasActiveRef = useRef(false);

  const measureVideoSlot = useCallback(() => {
    const node = videoSlotRef.current;
    if (!node || !onVideoRectChange) return;
    node.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      onVideoRectChange({ x, y, width, height });
    });
  }, [onVideoRectChange]);

  useEffect(() => {
    if (!onVideoRectChange) return;
    const raf = requestAnimationFrame(measureVideoSlot);
    return () => cancelAnimationFrame(raf);
  }, [measureVideoSlot, onVideoRectChange, windowWidth, windowHeight]);

  useEffect(() => {
    if (!preloadedPlayer || !step.videoUrl) return;

    if (isActive) {
      preloadedWasActiveRef.current = true;
      preloadedPlayer.play();
    } else if (preloadedWasActiveRef.current) {
      preloadedWasActiveRef.current = false;
      try {
        preloadedPlayer.pause();
        preloadedPlayer.currentTime = 0;
      } catch {
        // Player may already be released.
      }
    }

    return () => {
      try {
        preloadedPlayer.pause();
      } catch {
        // Player may already be released.
      }
    };
  }, [isActive, preloadedPlayer, step.videoUrl]);

  const animatedMediaStyle = useAnimatedStyle(() => {
    if (!entranceProgress) return { opacity: 1 };
    const p = entranceProgress.get();
    if (reducedMotion) {
      const t = Math.max(0, Math.min(1, p));
      return { opacity: t };
    }
    // Quiet focus pull: settles gently into view (0.22 -> 0.86) without theatrical jump.
    const raw = Math.max(0, Math.min(1, (p - 0.22) / 0.64));
    const eased = 1 - (1 - raw) * (1 - raw) * (1 - raw);
    return {
      opacity: eased,
      transform: [
        { translateY: (1 - eased) * 14 },
        { scale: 0.96 + 0.04 * eased },
      ],
    };
  });

  const animatedTextStyle = useAnimatedStyle(() => {
    if (!entranceProgress) return { opacity: 1 };
    const p = entranceProgress.get();
    if (reducedMotion) {
      const t = Math.max(0, Math.min(1, p));
      return { opacity: t };
    }
    // Glides up softly behind the video card (0.36 -> 0.92).
    const raw = Math.max(0, Math.min(1, (p - 0.36) / 0.56));
    const eased = 1 - (1 - raw) * (1 - raw) * (1 - raw);
    return {
      opacity: eased,
      transform: [{ translateY: (1 - eased) * 10 }],
    };
  });

  const isDark = theme.text === 'white';
  const hasPlaceholders = step.description.includes('{{');
  const frameBorderColor = isDark
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(26, 54, 93, 0.12)';

  return (
    <View style={styles.container}>
      {/* Video section — fixed in the upper area; untransformed slot provides exact GPU morph target */}
      <View style={styles.mediaSection}>
        {step.videoUrl ? (
          <View
            ref={videoSlotRef}
            onLayout={onVideoRectChange ? measureVideoSlot : undefined}
            style={styles.videoSlot}
          >
            <Animated.View
              style={[
                styles.videoContainer,
                { borderColor: frameBorderColor },
                animatedMediaStyle,
              ]}
            >
              {preloadedPlayer ? (
                <VideoView
                  style={styles.video}
                  player={preloadedPlayer}
                  nativeControls={false}
                  allowsPictureInPicture={false}
                  surfaceType="textureView"
                />
              ) : shouldMountVideo ? (
                <LazyVideo videoUrl={step.videoUrl} isActive={isActive} muted={muted} />
              ) : null}
            </Animated.View>
          </View>
        ) : null}
      </View>

      {/* Text section — independent from media */}
      <Animated.View style={[styles.textSection, animatedTextStyle]}>
        <Text style={[styles.title, { color: theme.text }]}>{step.title}</Text>

        {step.showSarvamLogo && (
          <View style={styles.poweredByRow}>
            <Text style={[styles.poweredByText, { color: theme.textTertiary }]}>
              powered by
            </Text>
            <Pressable
              onPress={() => Linking.openURL(SARVAM_URL)}
              hitSlop={8}
              accessibilityLabel="Visit Sarvam"
              accessibilityHint="Opens sarvam.ai in your browser"
            >
              <Image
                source={require('../../assets/icons/sarvam.svg')}
                style={[styles.sarvamLogo, { tintColor: theme.textTertiary }]}
                contentFit="contain"
              />
            </Pressable>
            <Text style={[styles.poweredByText, { color: theme.textTertiary }]}>
              and
            </Text>
            <Pressable
              onPress={() => Linking.openURL(VAGDHENU_URL)}
              hitSlop={8}
              accessibilityLabel="Visit Vagdhenu"
              accessibilityHint="Opens the Vagdhenu page in your browser"
            >
              <Text style={[styles.vagdhenuText, { color: theme.textTertiary }]}>
                vagdhenu
              </Text>
            </Pressable>
          </View>
        )}

        {hasPlaceholders ? (
          <RichDescription
            description={step.description}
            textStyle={[styles.description, { color: theme.textSecondary }]}
            isDark={isDark}
          />
        ) : (
          <Text style={[styles.description, { color: theme.textSecondary }]}>
            {step.description}
          </Text>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 5,
  },
  mediaSection: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoSlot: {
    width: '100%',
    aspectRatio: 1,
  },
  videoContainer: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  video: {
    width: '100%',
    height: '100%',
  },
  textSection: {
    paddingBottom: 16,
    alignItems: 'center',
  },
  title: {
    fontSize: 21,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 28,
    fontFamily: 'Dancing Script',
    letterSpacing: 1,
  },
  sarvamLogo: {
    width: 60,
    height: 16,
    marginLeft: 2,
    marginBottom: 2,
    transform: [{ translateY: 3 }],
  },
  poweredByRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -20,
    marginBottom: 22,
    gap: 6,
  },
  poweredByText: {
    fontSize: 13,
    fontFamily: 'Source Serif Pro',
    marginRight: 4,
  },
  vagdhenuText: {
    fontSize: 15,
    fontFamily: 'Source Serif Pro',
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  description: {
    fontSize: 16,
    textAlign: 'center',
    lineHeight: 26,
    fontFamily: 'Source Serif Pro',
  },
  // ─── Inline button replicas ──────────────────────────────
  inlineToggleButton: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 12,
    overflow: 'hidden',
    transform: [{ translateY: 6 }],
  },
  inlineToggleText: {
    fontSize: 11,
    fontWeight: '600',
  },
  inlineDescButton: {
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 12,
    overflow: 'hidden',
    transform: [{ translateY: 5 }],
  },
});
