// app/shloka/[id].tsx
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useLocalSearchParams, router } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  ActivityIndicator,
} from 'react-native';
import { TranslationLanguageMenu } from '../../components/TranslationLanguageMenu';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, withSequence, Easing, runOnJS } from 'react-native-reanimated';
import {
  getPrevNextIndices,
  getTranslationForLanguage,
  getCommentaryForLanguage,
} from '../../lib/shloka';
import { GITA, getTextMeta, getTextTotal, getTextVerseAt, isKnownText, type TextVerse } from '../../lib/texts';

import { StatusBar } from 'expo-status-bar';
import { useKriya } from '../../lib/store';
import { buttonPressHaptic, errorHaptic, selectionHaptic, taskCompleteHaptic, bookmarkHaptic } from '../../lib/haptics';
import { shlokaRecitation, voiceoverAudio, type VoiceoverLanguage } from '../../lib/tts';
import { useAudioPlayer } from 'expo-audio';
import { showAppToast } from '../../lib/appToast';
import {
  TRANSLATION_LANGUAGE_LIST,
  downloadTranslation,
  getTranslation,
  getCommentary,
  getTranslatedShloka,
  type ShlokaDisplayLanguage,
} from '../../lib/translationService';

import AntDesign from "@react-native-vector-icons/ant-design/static";
import FontAwesome5 from "@react-native-vector-icons/fontawesome5/static";
import MaterialIcons from "@react-native-vector-icons/material-icons/static";
import Ionicons from "@react-native-vector-icons/ionicons/static";

const PILL_W = 180;
const SHLOKA_FADE_OUT_MS = 140;
const SHLOKA_FADE_IN_MS = 800;
const SHLOKA_LIFT_PX = 15;

export default function ShlokaDetail() {
  // --- Always-on hooks ---
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string | string[]; book?: string | string[] }>();
  // Which text this is (Gita when absent, for old links/bookmarks).
  const rawBook = Array.isArray(params.book) ? params.book[0] : params.book;
  const book = isKnownText(rawBook) ? rawBook : GITA;
  const isGita = book === GITA;
  const libraryVersion = useKriya(s => s.libraryVersion);
  const isDarkMode = useKriya(s => s.isDarkMode);
  const translationLanguage = useKriya(s => s.translationLanguage);
  const setTranslationLanguage = useKriya(s => s.setTranslationLanguage);
  const downloadedTranslations = useKriya(s => s.downloadedTranslations);
  const setDownloadedTranslations = useKriya(s => s.setDownloadedTranslations);

  // Language currently being downloaded from the in-screen language menu.
  const [downloadingLanguage, setDownloadingLanguage] = useState<ShlokaDisplayLanguage | null>(null);

  // Treat URL param as *index* (0-based)
  const initialIndex = useMemo(() => {
    const raw = Array.isArray(params.id) ? params.id[0] : params.id;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [params.id]);

  // The URL param is the source of truth for the current shloka. When the
  // route changes externally (prev/next or a deep link), the derived value
  // below picks it up on the next render, so no effect-sync is needed.
  const [row, setRow] = useState<TextVerse | null>(null);

  // Indian-language translation (R2 JSON). Loaded only when a downloaded,
  // non-English language is selected; never triggers a network request.
  const [translationText, setTranslationText] = useState<string | null>(null);
  const [commentaryText, setCommentaryText] = useState<string | null>(null);
  const [shlokaText, setShlokaText] = useState<string | null>(null);
  const [translationLang, setTranslationLang] = useState<ShlokaDisplayLanguage>('en');

  useEffect(() => {
    let cancelled = false;
    // Keep a translation loaded while browsing verses in the same language.
    if (!isGita || translationLanguage === 'en' || !row || !downloadedTranslations.includes(translationLanguage)) {
      setTranslationText(null);
      setCommentaryText(null);
      setShlokaText(null);
      setTranslationLang('en');
      return;
    }
    (async () => {
      const [t, c, s] = await Promise.all([
        getTranslation(row.chapter_number, row.verse_number, translationLanguage),
        getCommentary(row.chapter_number, row.verse_number, translationLanguage),
        getTranslatedShloka(row.chapter_number, row.verse_number, translationLanguage),
      ]);
      if (!cancelled) {
        setTranslationText(t);
        setCommentaryText(c);
        setShlokaText(s);
        setTranslationLang(translationLanguage);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isGita, row, translationLanguage, downloadedTranslations]);

  const [totalState, setTotal] = useState<{ book: string; total: number }>(() => {
    try {
      return { book, total: getTextTotal(book) };
    } catch {
      return { book, total: 0 };
    }
  });
  // Recount when the text changes (same screen reused with another book).
  const total = totalState.book === book ? totalState.total : (() => {
    try { return getTextTotal(book); } catch { return 0; }
  })();
  // DB may not be ready on first mount (store init happens after DB opens);
  // refill the total once the store reports ready.
  const isReady = useKriya(s => s.ready);
  useEffect(() => {
    if (!isReady) return;
    let nextTotal = 0;
    try {
      nextTotal = getTextTotal(book);
    } catch {
      // DB still unavailable — keep total at 0.
    }
    setTotal(prev => (prev.book === book && prev.total === nextTotal ? prev : { book, total: nextTotal }));
  }, [isReady, book, libraryVersion]);

  const hasLoadedOnce = useRef(false);
  const transitionIdRef = useRef(0);
  const pendingRowRef = useRef<TextVerse | null>(null);
  const bookmarkLongPressRef = useRef(false);

  // Clamp the route param when it falls outside the available shlokas.
  const currentIndex = useMemo(() => {
    if (initialIndex == null) return null;
    if (total <= 0) return initialIndex;
    return Math.min(initialIndex, total - 1);
  }, [initialIndex, total]);

  // Keep the URL in sync when the index was clamped (or will be clamped) so
  // that prev/next navigation and deep links always reference a valid shloka.
  const clampedIndex = currentIndex != null && initialIndex != null && currentIndex !== initialIndex;
  useEffect(() => {
    if (clampedIndex && currentIndex != null) {
      router.setParams({ id: String(currentIndex) });
    }
  }, [clampedIndex, currentIndex]);

  // Smooth verse transition on index change.
  const fade = useSharedValue(1);
  const contentTranslateY = useSharedValue(0);

  const commitRowAndFadeIn = useCallback((transitionId: number) => {
    if (transitionId !== transitionIdRef.current) return;
    setRow(pendingRowRef.current);
    fade.value = 0;
    contentTranslateY.value = SHLOKA_LIFT_PX;
    fade.value = withTiming(1, {
      duration: SHLOKA_FADE_IN_MS,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
    contentTranslateY.value = withTiming(0, {
      duration: SHLOKA_FADE_IN_MS,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
  }, [fade, contentTranslateY]);

  useEffect(() => {
    if (currentIndex == null) {
      transitionIdRef.current += 1;
      setRow(null);
      fade.value = 1;
      contentTranslateY.value = 0;
      return;
    }
    let nextRow: TextVerse | null = null;
    try {
      nextRow = getTextVerseAt(book, currentIndex) ?? null;
    } catch {
      nextRow = null;
    }
    if (!hasLoadedOnce.current) {
      hasLoadedOnce.current = true;
      setRow(nextRow);
      fade.value = 1;
      contentTranslateY.value = 0;
      return;
    }

    pendingRowRef.current = nextRow;
    const transitionId = ++transitionIdRef.current;

    fade.value = withTiming(0, {
      duration: SHLOKA_FADE_OUT_MS,
      easing: Easing.out(Easing.quad),
    }, (finished) => {
      if (!finished) return;
      runOnJS(commitRowAndFadeIn)(transitionId);
    });
  }, [book, libraryVersion, currentIndex, fade, contentTranslateY, commitRowAndFadeIn]);

  const animatedFadeStyle = useAnimatedStyle(() => {
    return {
      opacity: fade.value,
      transform: [{ translateY: contentTranslateY.value }],
    };
  });

  // prev/next indices from current index and total
  const { prevIndex, nextIndex } = getPrevNextIndices(currentIndex ?? 0, total);

const goPrev = () => {
  if (prevIndex == null) return;
  selectionHaptic(); // Changed from direct Haptics call - light haptic for navigation
  router.setParams({ id: String(prevIndex) });
};

const goNext = () => {
  if (nextIndex == null) return;
  selectionHaptic(); // Changed from direct Haptics call - light haptic for navigation
  router.setParams({ id: String(nextIndex) });
};

const handleBookPress = () => {
  buttonPressHaptic(); // Changed from direct Haptics call - medium haptic for navigation
  router.replace({ pathname: '/read', params: { book } });
};

  // A library text that isn't in the DB (e.g. a stale bookmark after a reinstall).
  const notDownloaded = !isGita && isReady && total === 0;
  const invalidIndex = currentIndex == null || notDownloaded;
  const loading = !row && !invalidIndex;

  const addBookmark = useKriya(s => s.addBookmark);
  const removeBookmark = useKriya(s => s.removeBookmark);

  // Subscribe only to this verse's boolean bookmark state.
  const bookmarked = useKriya(
    s =>
      currentIndex !== null &&
      s.bookmarks.some(b => b.shlokaIndex === currentIndex && (b.textSlug ?? GITA) === book)
  );

  // Add animation ref (remove rotation ref)
  const bookmarkScale = useSharedValue(1);

  const toggleBookmark = () => {
    // On some RN versions, onLongPress can be followed by onPress on release.
    // Ignore that trailing onPress so long press only navigates.
    if (bookmarkLongPressRef.current) {
      bookmarkLongPressRef.current = false;
      return;
    }
    if (currentIndex === null) return;
    const rowForBookmark = row ?? getTextVerseAt(book, currentIndex);
    if (!rowForBookmark) return;

    // Enhanced haptic feedback based on action
    if (bookmarked) {
      selectionHaptic(); // Light haptic for removing bookmark
    } else {
      bookmarkHaptic(); // Stamp for adding a bookmark
    }

    // Snappier animation sequence - no rotation
    // Simple bounce animation
    bookmarkScale.value = withSequence(
      withTiming(1.2, { duration: 100 }),
      withTiming(1, { duration: 100 })
    );

    // Update state and show appropriate toast
    if (bookmarked) {
      removeBookmark(currentIndex, book);
      showRemovedToast();
    } else {
      addBookmark(currentIndex, rowForBookmark, book);
      showSavedToast();
    }
  };

  const animatedBookmarkStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: bookmarkScale.value }],
    };
  });

  const showSavedToast = () => {
    showAppToast({
      type: 'success',
      text1: 'Saved to bookmarks',
      duration: 1800,
      position: 'bottom',
    });
  };

  const showRemovedToast = () => {
    showAppToast({
      type: 'info',
      text1: 'Bookmark removed',
      duration: 1500,
      position: 'bottom',
    });
  };

  // Add long press handler
  const handleLongPressBookmark = () => {
    bookmarkLongPressRef.current = true;
    // Stronger haptic feedback for long press
    buttonPressHaptic(); // Medium haptic for navigation to bookmarks

    // Navigate to bookmarks page
    router.push('/bookmarks');
  };

  // TTS state
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const ttsAbortRef = useRef(false);
  const isMountedRef = useRef(true);
  const playbackSessionRef = useRef(0);
  const audioPlayer = useAudioPlayer(null);

  const safelyPauseAudio = useCallback(() => {
    try {
      audioPlayer.pause();
    } catch {
      // The native player may already be released while the screen is changing.
    }
  }, [audioPlayer]);

  // Mark unmounted without pausing (allows background playback if user navigates away).
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      ttsAbortRef.current = true;
      playbackSessionRef.current += 1;
    };
  }, []);

  // Stop audio when navigating to a different verse/book on this screen.
  const prevVerseKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${book}:${currentIndex ?? ''}`;
    if (prevVerseKeyRef.current !== null && prevVerseKeyRef.current !== key) {
      ttsAbortRef.current = true;
      playbackSessionRef.current += 1;
      safelyPauseAudio();
      setTtsPlaying(false);
      setTtsLoading(false);
    }
    prevVerseKeyRef.current = key;
  }, [book, currentIndex, safelyPauseAudio]);

  const playAudio = async (audioUri: string): Promise<boolean> => {
    const sessionId = ++playbackSessionRef.current;

    try {
      if (!isMountedRef.current || ttsAbortRef.current || sessionId !== playbackSessionRef.current) {
        return false;
      }

      // Play directly from the cached local file URI — no base64 decode or temp copy.
      audioPlayer.replace({ uri: audioUri });
      audioPlayer.play();

      const startedAt = Date.now();
      return new Promise((resolve) => {
        const checkStatus = setInterval(() => {
          if (!isMountedRef.current) {
            clearInterval(checkStatus);
            // Screen unmounted: leave current track playing in background, stop chaining.
            resolve(false);
            return;
          }
          if (sessionId !== playbackSessionRef.current || ttsAbortRef.current) {
            clearInterval(checkStatus);
            safelyPauseAudio();
            resolve(false);
            return;
          }
          if (!audioPlayer.playing && audioPlayer.currentTime > 0) {
            clearInterval(checkStatus);
            resolve(true);
            return;
          }
          // Safety net: if native player never started within 8s, don't poll forever.
          if (!audioPlayer.playing && audioPlayer.currentTime === 0 && Date.now() - startedAt > 8000) {
            clearInterval(checkStatus);
            resolve(false);
          }
        }, 100);
      });
    } catch (error) {
      console.error('[TTS] Playback error:', error);
      return false;
    }
  };

  const handlePlayPress = async () => {
    if (!row) return;

    // If already playing, stop
    if (ttsPlaying) {
      ttsAbortRef.current = true;
      playbackSessionRef.current += 1;
      safelyPauseAudio();
      setTtsPlaying(false);
      setTtsLoading(false);
      return;
    }

    buttonPressHaptic();
    ttsAbortRef.current = false;
    setTtsLoading(true);
    setTtsPlaying(true);

    try {
      // Voiceover follows the translate-button language: the shloka recitation
      // is identical across languages, only the translation/commentary audio
      // switches. Gate on downloaded text so we only request a language's
      // folder when its translation is actually loaded; voiceoverAudio()
      // falls back to the English recording when that language's file is
      // missing in R2.
      const hasDownloadedText =
        translationLanguage !== 'en' &&
        downloadedTranslations.includes(translationLanguage) &&
        (translationText != null || commentaryText != null);
      const voiceLang: VoiceoverLanguage = hasDownloadedText
        ? (translationLanguage as VoiceoverLanguage)
        : 'en';

      // Presence check only (recordings are pre-generated in R2).
      const displayedTranslation =
        voiceLang !== 'en'
          ? (translationText ?? getTranslationForLanguage(row) ?? '')
          : (getTranslationForLanguage(row) ?? '');
      const displayedCommentary =
        voiceLang !== 'en'
          ? (commentaryText ?? getCommentaryForLanguage(row))
          : getCommentaryForLanguage(row);
      let speakText = '';
      if (displayedTranslation) speakText += `Translation. ${displayedTranslation}`;
      if (displayedCommentary) speakText += ` ... Commentary. ${displayedCommentary}`;

      // Fetch both audio files in parallel from cache/R2 recordings.
      // The shloka recitation is always the authentic Sanskrit recording.
      const [shlokaUri, voiceover] = await Promise.all([
        shlokaRecitation(row.chapter_number, row.verse_number),
        speakText ? voiceoverAudio(voiceLang, row.chapter_number, row.verse_number) : Promise.resolve(null),
      ]);
      const spokenUri = voiceover?.uri ?? null;

      if (ttsAbortRef.current || !shlokaUri) {
        if (isMountedRef.current) {
          setTtsLoading(false);
          setTtsPlaying(false);
        }
        return;
      }

      // Play shloka first
      if (isMountedRef.current) setTtsLoading(false);
      const shlokaComplete = await playAudio(shlokaUri);
      if (!shlokaComplete || ttsAbortRef.current) {
        if (isMountedRef.current) setTtsPlaying(false);
        return;
      }

      // Then play the translation (and commentary) audio
      if (spokenUri) {
        await playAudio(spokenUri);
      }

      taskCompleteHaptic();
    } catch (error) {
      console.error('[TTS] Error:', error);
    } finally {
      if (isMountedRef.current) {
        setTtsLoading(false);
        setTtsPlaying(false);
      }
    }
  };

  const handleSharePress = () => {
    if (!row || currentIndex === null) return;
    buttonPressHaptic();
    router.push({
      pathname: '/share2',
      params: {
        id: String(currentIndex),
        book,
      },
    });
  };

  // Language selection (native menu via Expo UI). Selecting a language that
  // isn't downloaded yet fetches it here instead of sending the user to My
  // Journey; the Settings page still offers the same download independently.
  const selectLanguage = async (code: ShlokaDisplayLanguage) => {
    selectionHaptic();
    if (code === 'en' || downloadedTranslations.includes(code)) {
      setTranslationLanguage(code);
      return;
    }
    if (downloadingLanguage) {
      showAppToast({
        type: 'info',
        text1: 'Download in progress',
        duration: 1600,
        position: 'bottom',
      });
      return;
    }

    const name = TRANSLATION_LANGUAGE_LIST.find(l => l.code === code)?.name ?? 'Translation';
    setDownloadingLanguage(code);
    showAppToast({
      type: 'info',
      text1: `Downloading ${name}…`,
      duration: 60_000,
      position: 'bottom',
    });

    try {
      await downloadTranslation(code);
      const latestDownloaded = useKriya.getState().downloadedTranslations;
      setDownloadedTranslations(Array.from(new Set([...latestDownloaded, code])));
      setTranslationLanguage(code);
      taskCompleteHaptic();
      showAppToast({
        type: 'success',
        text1: `${name} downloaded`,
        duration: 2200,
        position: 'bottom',
      });
    } catch (err) {
      console.warn('[Shloka] Translation download failed:', err);
      errorHaptic();
      showAppToast({
        type: 'error',
        text1: `Couldn't download ${name}`,
        duration: 2500,
        position: 'bottom',
      });
    } finally {
      if (isMountedRef.current) setDownloadingLanguage(null);
    }
  };

const headerHeight = insets.top + 12 + 36 + 12; // safeArea + paddingTop + buttonHeight + paddingBottom

// ...existing code...
return (
  <SafeAreaView style={{ flex: 1 }} edges={['right', 'bottom', 'left']}>
    <StatusBar hidden={true} />

    <LinearGradient
      colors={isDarkMode ? ['#344c67ff', '#000000ff'] : ['#ffffffff', '#ffffffff']}
      style={StyleSheet.absoluteFill}
    />

    {/* Sticky Header */}
    <View style={[
      styles.stickyHeader,
      {
        paddingTop: insets.top + 12,
      }
    ]}>
      {/* Close Button */}
      <Pressable
        onPress={() => {
          buttonPressHaptic(); // Add haptic for close button
          router.back();
        }}
        hitSlop={16}
        style={[
          styles.circularButton,
          { backgroundColor: isDarkMode ? 'rgba(23, 29, 63, 0.75)' : 'rgba(117, 117, 117, 0.08)' }
        ]}
      >
        <Text style={[styles.closeIcon, { color: isDarkMode ? '#d1d5db' : '#18464aff' }]}>✕</Text>
      </Pressable>

      {/* Action Buttons */}
      <View style={styles.headerActions}>
        {/* Language selector — native menu (Expo UI) with English + all Indian languages.
            Gita only: the other texts have English translations only. */}
        {isGita && (
        <TranslationLanguageMenu
          isDarkMode={isDarkMode}
          actions={[
            { id: 'en', title: 'English', state: translationLanguage === 'en' ? 'on' : 'off' },
            ...TRANSLATION_LANGUAGE_LIST.map(lang => ({
              id: lang.code,
              title: lang.name,
              state: (translationLanguage === lang.code ? 'on' : 'off') as 'on' | 'off',
            })),
          ]}
          onPressAction={e => selectLanguage(e.nativeEvent.event as ShlokaDisplayLanguage)}
        >
          <View
            hitSlop={16}
            style={[
              styles.circularButton,
              { backgroundColor: isDarkMode ? 'rgba(23, 29, 63, 0.75)' : 'rgba(117, 117, 117, 0.08)' }
            ]}
          >
            <Ionicons name="language" size={18} color={isDarkMode ? '#ffffffff' : '#18464aff'} />
          </View>
        </TranslationLanguageMenu>
        )}
        {/* Bookmark Button */}
        <Pressable
          onPress={toggleBookmark}
          onLongPress={handleLongPressBookmark}
          hitSlop={16}
          style={[
            styles.circularButton,
            { backgroundColor: isDarkMode ? 'rgba(23, 29, 63, 0.75)' : 'rgba(117, 117, 117, 0.08)'  }
          ]}
        >
          <Animated.View style={animatedBookmarkStyle}>
            <MaterialIcons
              name={bookmarked ? "bookmark" : "bookmark-border"}
              size={20}
              color={bookmarked
                ? (isDarkMode ? '#fbbf24' : '#ff7700ff')
                : (isDarkMode ? '#d1d5db' : '#18464aff')
              }
            />
          </Animated.View>
        </Pressable>

        {/* Play TTS Button — recordings exist for the Gita only */}
        {isGita && (
        <Pressable
          onPress={handlePlayPress}
          hitSlop={16}
          style={[
            styles.circularButton,
            { backgroundColor: isDarkMode ? 'rgba(23, 29, 63, 0.75)' : 'rgba(117, 117, 117, 0.08)' }
          ]}
        >
          {ttsLoading ? (
            <ActivityIndicator size="small" color={isDarkMode ? '#ffffffff' : '#18464aff'} />
          ) : (
            <FontAwesome5
              name={ttsPlaying ? 'stop' : 'play'}
              size={14}
              iconStyle="solid"
              color={ttsPlaying
                ? (isDarkMode ? '#f87171' : '#dc2626')
                : (isDarkMode ? '#ffffffff' : '#18464aff')
              }
            />
          )}
        </Pressable>
        )}

        {/* Share Button */}
        <Pressable
          onPress={handleSharePress}
          hitSlop={16}
          style={[
            styles.circularButton,
            { backgroundColor: isDarkMode ? 'rgba(23, 29, 63, 0.75)' : 'rgba(117, 117, 117, 0.08)'  }
          ]}
        >
          <FontAwesome5 name="share" size={16} iconStyle="solid" color={isDarkMode ? '#ffffffff' : '#18464aff'} />
        </Pressable>
      </View>
    </View>

    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingTop: headerHeight + 20, // Dynamic top padding
        paddingHorizontal: 22,
        paddingBottom: 120,
      }}
    >
      {/* Body states - removed old header row */}
      {invalidIndex ? (
        <View style={styles.center}>
          <Text style={{ color: isDarkMode ? '#d1d5db' : '#545454' }}>
            {notDownloaded
              ? `${getTextMeta(book).title} isn't downloaded. Open it from My Journey to download it.`
              : 'Invalid shloka index.'}
          </Text>
        </View>
      ) : loading ? (
        <View style={styles.center}>
          <Text style={{ color: isDarkMode ? '#d1d5db' : '#545454' }}>Loading…</Text>
        </View>
      ) : (
        <Animated.View style={animatedFadeStyle}>
          {!isGita && (
            <Text style={[styles.headerTitle, styles.bookTitle, { color: isDarkMode ? '#9ca3af' : '#6b7280' }]}>
              {getTextMeta(book).title}
            </Text>
          )}
          <Text style={[styles.headerTitle, { color: isDarkMode ? '#d1d5db' : '#545454' }]}>
            {row!.label}
          </Text>

          {/* Devanagari verse — hidden for non-Devanagari languages when the
              localized verse is available, so only the language's own script shows. */}
          {(translationLang === 'en' || translationLang === 'hi' || translationLang === 'mr' || !shlokaText) ? (
            <Text style={[styles.sa, { color: isDarkMode ? '#e5e7eb' : '#545454' }]} selectable>
              {row!.text}
            </Text>
          ) : null}

          {/* Localized verse in the language's own script — skipped for Hindi/Marathi
              since they share Devanagari with the Sanskrit verse above. */}
          {translationLang !== 'en' && translationLang !== 'hi' && translationLang !== 'mr' && shlokaText ? (
            <Text
              style={[
                styles.shlokaIndic,
                translationLang === 'te' ? styles.te : styles.translationIndic,
                { color: isDarkMode ? '#e5e7eb' : '#545454' },
              ]}
              selectable
            >
              {shlokaText}
            </Text>
          ) : null}

          {translationLang === 'en' && row!.transliteration ? (
            <>
              <Text style={[styles.section, { color: isDarkMode ? '#9ca3af' : '#4a4a4aff' }]}>
                Transliteration :
              </Text>
              <Text style={[styles.en, { color: isDarkMode ? '#d1d5db' : '#545454' }]} selectable>
                {row!.transliteration}
              </Text>
            </>
          ) : null}

          <Text style={[styles.section, { color: isDarkMode ? '#9ca3af' : '#4a4a4aff' }]}>
            Translation :
          </Text>
          <Text
            style={[
              styles.en,
              translationLang === 'te'
                ? styles.te
                : translationLang !== 'en' && styles.translationIndic,
              { color: isDarkMode ? '#d1d5db' : '#545454' }
            ]}
            selectable={true}
          >
            {translationLang !== 'en'
              ? (translationText ?? (translationLanguage !== 'en'
                  ? 'Translation not downloaded'
                  : getTranslationForLanguage(row!) ?? '—'))
              : (getTranslationForLanguage(row!) ?? '—')}
          </Text>

          {translationLang !== 'en'
            ? (commentaryText || getCommentaryForLanguage(row!)) ? (
                <>
                  <Text style={[styles.section, { color: isDarkMode ? '#9ca3af' : '#4a4a4aff' }]}>
                    Commentary :
                  </Text>
                  <Text
                    style={[
                      styles.en,
                      translationLang === 'te' ? styles.te : styles.translationIndic,
                      { color: isDarkMode ? '#d1d5db' : '#545454' }
                    ]}
                    selectable
                  >
                    {commentaryText ?? getCommentaryForLanguage(row!)}
                  </Text>
                </>
              ) : null
            : getCommentaryForLanguage(row!) ? (
                <>
                  <Text style={[styles.section, { color: isDarkMode ? '#9ca3af' : '#4a4a4aff' }]}>
                    Commentary :
                  </Text>
                  <Text style={[styles.en, { color: isDarkMode ? '#d1d5db' : '#545454' }]} selectable>
                    {getCommentaryForLanguage(row!)}
                  </Text>
                </>
              ) : null}
        </Animated.View>
      )}
    </ScrollView>

    {/* Floating pill navigation - unchanged */}
    {!invalidIndex && (
      <View
        style={[
          styles.pillWrap,
          {
            bottom: insets.bottom + 20,
            backgroundColor: isDarkMode ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255)',
            borderColor: isDarkMode ? 'rgba(71, 85, 105, 0.6)' : '#18464aff',
          },
        ]}
      >
        <Pressable
          onPress={goPrev}
          disabled={prevIndex == null}
          hitSlop={12}
          style={[styles.pillBtn, prevIndex == null && styles.disabled]}
          android_ripple={{ color: '#cccccc18', radius: 18 }}
        >
          <AntDesign
            style={[styles.pillIcon, { color: prevIndex == null ? (isDarkMode ? '#4b5563' : '#9ca3af') : (isDarkMode ? '#ffffffff' : '#18464aff') }]}
            name="arrow-left"
            size={32}
          />
        </Pressable>

        <Pressable
        onPress={handleBookPress}
        hitSlop={12}
        style={styles.pillBtn}
        android_ripple={{ color: '#cccccc18', radius: 24 }}>
          <FontAwesome5 name="book" size={20} iconStyle="solid" color={isDarkMode ? '#f9fafb' : '#18464aff'} />
        </Pressable>

        <Pressable
          onPress={goNext}
          disabled={nextIndex == null}
          hitSlop={12}
          style={[styles.pillBtn, nextIndex == null && styles.disabled]}
          android_ripple={{ color: '#cccccc18', radius: 18 }}
        >
          <AntDesign
            style={[styles.pillIcon, { color: nextIndex == null ? (isDarkMode ? '#4b5563' : '#9ca3af') : (isDarkMode ? '#ffffffff' : '#18464aff') }]}
            name="arrow-right"
            size={32}
          />
        </Pressable>
      </View>
    )}
  </SafeAreaView>
);
}

// ...existing styles remain the same...
const styles = StyleSheet.create({
  bookTitle: {
    fontSize: 16,
    marginBottom: 6,
  },
  headerTitle: {
    fontFamily:"Source Serif Pro",
    fontSize: 23,
    fontStyle: 'normal',
    fontWeight: '500',
    marginBottom: 42,
    textAlign:'center',
  },
  section: {
    fontSize: 18,
    marginTop: 8,
    fontFamily:"Source Serif Pro",
    fontWeight:"600",
    fontStyle:"normal",
    paddingVertical:10,
    marginVertical:10
  },
  sa: {
    fontSize: 20,
    lineHeight: 20,
    fontFamily:"Kalam",
    fontWeight:"400",
    fontStyle:"normal",
    paddingTop:6,
    textAlign:'center',
    marginBottom:10
  },
  en: {
    fontSize: 19,
    lineHeight: 26,
    fontFamily:"Alegreya",
    fontWeight:"400",
    fontStyle:"normal"
  },
  te: {
    fontFamily: "NTR",
    fontSize: 22,
    lineHeight: 34,
    fontWeight: "400",
    fontStyle: "normal"
  },
  // Indian-language translation fallback (font mirrors styles.te; the system
  // font renders scripts NTR does not cover, e.g. Devanagari/Gujarati/Tamil).
  translationIndic: {
    fontSize: 19,
    lineHeight: 30,
    fontWeight: "400",
    fontStyle: "normal"
  },
  // Localized shloka verse (R2 `shloka` field) — same Indic font handling as
  // translations, but centered like the Sanskrit verse above it.
  shlokaIndic: {
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 10,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  pillWrap: {
    position: 'absolute',
    left: '50%',
    width: PILL_W,
    height: 48,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingHorizontal: 10,
    transform: [{ translateX: -PILL_W / 2 }],
    borderWidth: 2,
  },
  pillBtn: { paddingHorizontal: 8, paddingVertical: 6 },
  pillIcon: { fontSize: 21, fontWeight: '700' },
  disabled: { opacity: 1 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
   stickyHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingBottom: 12,
    backgroundColor: "transparent",
  },

  circularButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },

  closeIcon: {
    fontSize: 16,
    fontWeight: '700'
  },

});
