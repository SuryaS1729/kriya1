// Scripture picker: a carousel of texts, each with its gold 3D model, a
// description, and the button that links the text to tasks (completing a
// task unlocks its next verse; see lib/progress.ts). Always dark: the gold
// models are lit for a dark stage. Everything around them uses the app's
// dark blue language (History's background, accents and selected states).
import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router } from 'expo-router';
import Feather from '@react-native-vector-icons/feather/static';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableScale } from 'pressto';
import Animated, { cubicBezier, Easing, FadeIn, FadeInDown, useReducedMotion } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Defs, Ellipse, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useKriya } from '../lib/store';
import { SCRIPTURES, type Scripture } from '../lib/scriptures';
import { getTextMeta } from '../lib/texts';
import { ensureTextReady } from '../lib/ensureTextReady';
import { showAppToast } from '../lib/appToast';
import { buttonPressHaptic, errorHaptic, selectionHaptic, taskCompleteHaptic } from '../lib/haptics';
import { ScriptureStage } from '../components/scriptures/ScriptureStage';
import BlurBackground from '../components/BlurBackground';

const MODELS = SCRIPTURES.map(s => s.model);
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const CSS_EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);
const CSS_EASE_IN_OUT = cubicBezier(0.77, 0, 0.175, 1);
const HEADER_HEIGHT = 52;
const DOT_SIZE = 6;
const DOT_GAP = 10;
const DOT_STEP = DOT_SIZE + DOT_GAP;
const PILL_WIDTH = 14;
const PILL_OFFSET = (PILL_WIDTH - DOT_SIZE) / 2;

// The app's dark palette (see app/history.tsx).
const C = {
  bg: '#000',
  accent: '#8ba5e1',     // links, highlights
  selected: '#2b4382',   // selected / primary fill
  surface: '#16283dcc',  // raised controls
  border: '#2a4466',
  text: '#ffffff',
  body: '#cbd5e1',
  muted: '#94a3b8',
  gold: '#d9b25f',       // only for the model placeholder
};

export default function ScripturesScreen() {
  const linkedText = useKriya(s => s.linkedText);
  const setLinkedText = useKriya(s => s.setLinkedText);
  useKriya(s => s.libraryVersion); // re-render when a text is downloaded
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const [index, setIndex] = useState(() => {
    const i = SCRIPTURES.findIndex(s => s.slug === linkedText);
    return i < 0 ? 0 : i;
  });
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [gpuFailed, setGpuFailed] = useState(false);
  const handleGpuError = useCallback(() => setGpuFailed(true), []);
  const current = SCRIPTURES[index];
  const isLinked = current.slug != null && current.slug === linkedText;

  const step = (d: number) => {
    selectionHaptic();
    setIndex(i => (i + d + SCRIPTURES.length) % SCRIPTURES.length);
  };

  const link = async (s: Scripture) => {
    if (!s.slug || busy || s.slug === linkedText) return;
    buttonPressHaptic();
    setBusy(true);
    try {
      if (!(await ensureTextReady(s.slug))) return;
      setLinkedText(s.slug);
      taskCompleteHaptic();
      showAppToast({
        type: 'success',
        text1: `Tasks now unlock ${getTextMeta(s.slug).title}`,
        duration: 2200,
        position: 'top',
      });
    } catch (err) {
      console.warn('[Scriptures] Link failed:', err);
      errorHaptic();
      showAppToast({ type: 'error', text1: "Couldn't switch text", duration: 2500, position: 'bottom' });
    } finally {
      setBusy(false);
    }
  };

  // Open the text in the reader (downloading it first if needed).
  const read = async (s: Scripture) => {
    if (!s.slug || opening) return;
    buttonPressHaptic();
    setOpening(true);
    try {
      if (!(await ensureTextReady(s.slug))) return;
      router.push({ pathname: '/read', params: { book: s.slug } });
    } finally {
      setOpening(false);
    }
  };

  // Swipe the text area to move through the carousel too.
  const swipe = Gesture.Exclusive(
    Gesture.Fling().direction(1).runOnJS(true).onEnd(() => step(-1)), // right
    Gesture.Fling().direction(2).runOnJS(true).onEnd(() => step(1)),  // left
  );

  const stageHeight = Math.round(height * 0.46);

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      {/* Same moving background and tint as History */}
      <BlurBackground />
      <LinearGradient
        colors={['rgba(52, 76, 103, 0.8)', 'rgba(0, 0, 0, 0.6)']}
        style={StyleSheet.absoluteFill}
      />

      {/* A cool halo behind the model (makes the gold read warmer) and a
          soft pool of light beneath it */}
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="34%" rx="62%" ry="38%">
            <Stop offset="0" stopColor="#8ba5e1" stopOpacity="0.22" />
            <Stop offset="0.6" stopColor="#2b4382" stopOpacity="0.08" />
            <Stop offset="1" stopColor="#000000" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="pool" cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor="#c7d4f2" stopOpacity="0.20" />
            <Stop offset="1" stopColor="#c7d4f2" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#glow)" />
        <Ellipse cx="50%" cy={insets.top + HEADER_HEIGHT + stageHeight * 0.9} rx="34%" ry="18" fill="url(#pool)" />
      </Svg>

      <SafeAreaView style={styles.safe}>
        {/* Header */}
        <View style={styles.header}>
          <PressableScale
            onPress={() => router.back()}
            hitSlop={16}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.headerSide}
          >
            <Feather name="arrow-left" size={24} color={C.text} />
          </PressableScale>
          <Text style={styles.headerTitle}>Scriptures</Text>
          <View style={styles.headerSide} />
        </View>

        {/* 3D stage */}
        <View style={{ height: stageHeight }}>
          {!gpuFailed && (
            <ScriptureStage
              models={MODELS}
              activeIndex={index}
              onError={handleGpuError}
            />
          )}
          {(current.model == null || gpuFailed) && (
            <Animated.View
              key={`ph-${index}`}
              entering={FadeIn.duration(500).delay(220).easing(EASE_OUT)}
              style={styles.placeholder}
              pointerEvents="none"
            >
              <Text style={styles.placeholderGlyph}>ॐ</Text>
            </Animated.View>
          )}
        </View>

        {/* Text */}
        <GestureDetector gesture={swipe}>
          <View style={styles.info}>
            <Animated.View
              key={current.id}
              entering={FadeInDown.duration(460).delay(160).easing(EASE_OUT).withInitialValues({ opacity: 0, transform: [{ translateY: 10 }] })}
              style={styles.infoInner}
            >
              <Text style={styles.title}>{current.title}</Text>

              <View style={styles.metaRow}>
                <View style={styles.rule} />
                <Text style={styles.meta}>{current.structure}</Text>
                {isLinked && (
                  <>
                    <Text style={styles.metaDot}>·</Text>
                    <Feather name="link" size={11} color={C.accent} />
                    <Text style={[styles.meta, { color: C.accent }]}>Linked</Text>
                  </>
                )}
                <View style={styles.rule} />
              </View>

              <Text style={styles.description}>{current.description}</Text>
            </Animated.View>
          </View>
        </GestureDetector>

        {/* Dots */}
        <View style={styles.dots}>
          <View style={styles.dotsTrack}>
            {SCRIPTURES.map((s, i) => (
              <Animated.View
                key={s.id}
                style={[
                  styles.dot,
                  reducedMotion && i === index && styles.dotReducedActive,
                  reducedMotion && {
                    transitionProperty: 'backgroundColor',
                    transitionDuration: 150,
                    transitionTimingFunction: CSS_EASE_OUT,
                  },
                ]}
              />
            ))}
            {!reducedMotion && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.dotPill,
                  {
                    transform: [{ translateX: index * DOT_STEP - PILL_OFFSET }],
                    transitionProperty: 'transform',
                    transitionDuration: 220,
                    transitionTimingFunction: CSS_EASE_IN_OUT,
                  },
                ]}
              />
            )}
          </View>
        </View>

        {/* Controls */}
        <View style={styles.controls}>
          <PressableScale
            onPress={() => step(-1)}
            style={styles.arrow}
            accessibilityRole="button"
            accessibilityLabel="Previous scripture"
          >
            <Feather name="chevron-left" size={24} color={C.body} />
          </PressableScale>

          <PrimaryButton
            scripture={current}
            isLinked={isLinked}
            busy={busy}
            onPress={() => { void link(current); }}
          />

          {current.slug != null && !current.comingSoon && (
            <PressableScale
              onPress={() => { void read(current); }}
              style={[styles.arrow, styles.readButton]}
              accessibilityRole="button"
              accessibilityLabel={`Read ${current.title}`}
            >
              {opening ? (
                <ActivityIndicator size="small" color={C.accent} />
              ) : (
                <Feather name="book-open" size={20} color={C.accent} />
              )}
            </PressableScale>
          )}

          <PressableScale
            onPress={() => step(1)}
            style={styles.arrow}
            accessibilityRole="button"
            accessibilityLabel="Next scripture"
          >
            <Feather name="chevron-right" size={24} color={C.body} />
          </PressableScale>
        </View>
      </SafeAreaView>
    </View>
  );
}

function PrimaryButton({
  scripture,
  isLinked,
  busy,
  onPress,
}: {
  scripture: Scripture;
  isLinked: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  if (scripture.comingSoon || scripture.slug == null) {
    return (
      <View style={[styles.primary, styles.primaryOutline, styles.primaryMuted]}>
        <Feather name="clock" size={15} color={C.muted} />
        <Text style={[styles.primaryText, { color: C.muted }]}>Coming soon</Text>
      </View>
    );
  }
  if (isLinked) {
    return (
      <View style={[styles.primary, styles.primaryOutline]} accessibilityState={{ selected: true }}>
        <Feather name="check" size={16} color={C.accent} />
        <Text style={[styles.primaryText, { color: C.accent }]}>Linked to tasks</Text>
      </View>
    );
  }
  return (
    <PressableScale
      onPress={onPress}
      style={styles.primaryWrap}
      accessibilityRole="button"
      accessibilityLabel={`Link ${scripture.title} to tasks`}
    >
      {/* Deep slate-blue (the app's History/Read gradient, lifted), a soft
          sheen on the top half and a hairline light edge */}
      <LinearGradient
        colors={['#3d5a94', '#2a4274', '#1f3358']}
        locations={[0, 0.55, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={[styles.primary, styles.primaryCta]}
      >
        <LinearGradient
          colors={['rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0)']}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 0.5 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {busy ? (
          <ActivityIndicator size="small" color={C.text} />
        ) : (
          <>
            <Feather name="link" size={15} color="#c7d4f2" />
            <Text style={[styles.primaryText, { color: '#f1f5fd' }]}>Link to tasks</Text>
          </>
        )}
      </LinearGradient>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    height: HEADER_HEIGHT,
  },
  headerSide: { width: 64 },
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '600' },

  placeholder: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  placeholderGlyph: { color: C.gold, fontSize: 120, opacity: 0.85 },

  info: { flex: 1, paddingHorizontal: 32, justifyContent: 'center' },
  infoInner: { alignItems: 'center' },
  // Full column width: in a centered (shrink-to-fit) parent, Android measures
  // custom-font text too narrow, wraps the last word and clips the new line.
  title: { color: C.text, fontFamily: 'Cedarville Cursive', fontSize: 34, lineHeight: 64, textAlign: 'center', alignSelf: 'stretch' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 0 },
  rule: { width: 24, height: StyleSheet.hairlineWidth, backgroundColor: C.border },
  meta: { color: C.muted, fontFamily: 'Space Mono', fontSize: 11 },
  metaDot: { color: C.muted, fontSize: 11 },
  description: {
    color: C.body,
    fontFamily: 'Source Serif Pro',
    fontSize: 15,
    lineHeight: 23,
    textAlign: 'left',
    marginTop: 16,
    width: '100%', // full column width so every description starts at the same left edge
    maxWidth: 360,
  },

  dots: { alignItems: 'center', paddingBottom: 24 },
  dotsTrack: { flexDirection: 'row', alignItems: 'center', gap: DOT_GAP },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, backgroundColor: '#94a3b855' },
  dotPill: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: PILL_WIDTH,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    backgroundColor: C.accent,
  },
  dotReducedActive: { backgroundColor: C.accent },

  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingBottom: 18,
    gap: 14,
  },
  arrow: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readButton: { borderColor: '#8ba5e166', backgroundColor: '#2b438240' },
  primaryWrap: { flex: 1 },
  primary: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryCta: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(199, 212, 242, 0.45)',
  },
  primaryOutline: { borderWidth: 1, borderColor: '#8ba5e166', backgroundColor: '#2b438240' },
  primaryMuted: { borderColor: C.border, backgroundColor: C.surface },
  primaryText: { fontFamily: 'Source Serif Pro', fontSize: 16 },
});
