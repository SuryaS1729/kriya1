// app/read.tsx
import { useDeferredValue, useMemo, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Link, useLocalSearchParams } from 'expo-router';
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import {
  TEXTS,
  downloadText,
  getSectionVerses,
  getTextMeta,
  getTextSections,
  getTextTotal,
  isKnownText,
  isTextDownloaded,
  locateIndex,
  searchText,
  type TextSlug,
} from '../lib/texts';
import { textIndex } from '../lib/progress';
import { useKriya } from '../lib/store';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { buttonPressHaptic, errorHaptic, selectionHaptic } from '../lib/haptics';
import { showAppToast } from '../lib/appToast';
import { TranslationLanguageMenu } from '../components/TranslationLanguageMenu';
import Feather from '@react-native-vector-icons/feather/static';

// Traditional chapter titles of the Bhagavad Gita (not stored in the DB).
const CHAPTER_NAMES = [
  'Arjuna Vishada Yoga',
  'Sankhya Yoga',
  'Karma Yoga',
  'Jnana Karma Sanyasa Yoga',
  'Karma Sanyasa Yoga',
  'Dhyana Yoga',
  'Jnana Vijnana Yoga',
  'Akshara Brahma Yoga',
  'Raja Vidya Raja Guhya Yoga',
  'Vibhuti Yoga',
  'Vishvarupa Darshana Yoga',
  'Bhakti Yoga',
  'Kshetra Kshetrajna Vibhaga Yoga',
  'Gunatraya Vibhaga Yoga',
  'Purushottama Yoga',
  'Daivasura Sampad Vibhaga Yoga',
  'Shraddhatraya Vibhaga Yoga',
  'Moksha Sanyasa Yoga',
];

// App palette (matches History): slate cards, navy for the selected state.
const COLORS = {
  dark: {
    field: 'rgba(52, 76, 103, 0.5)',
    fieldBorder: 'rgba(139, 165, 225, 0.25)',
    card: '#16283d',
    selected: 'rgba(52, 76, 103, 0.55)',
    current: 'rgba(52, 76, 103, 0.55)',
    accent: '#8ba5e1',
    sep: 'rgba(93, 123, 158, 0.25)',
    divider: 'rgba(139, 165, 225, 0.2)',
    text: '#f9fafb',
    body: '#d1d5db',
    muted: '#9ca3af',
  },
  light: {
    field: 'rgba(255, 255, 255, 0.85)',
    fieldBorder: '#e2e8f0',
    card: 'rgba(255, 255, 255, 0.85)',
    selected: '#e9effa',
    current: '#e9effa',
    accent: '#2e4fa3',
    sep: '#e2e8f0',
    divider: '#d5dceb',
    text: '#0f172a',
    body: '#334155',
    muted: '#64748b',
  },
};

export default function Read() {
  const isDarkMode = useKriya(s => s.isDarkMode);
  const linkedText = useKriya(s => s.linkedText);
  const libraryVersion = useKriya(s => s.libraryVersion);
  const bumpLibraryVersion = useKriya(s => s.bumpLibraryVersion);
  const c = isDarkMode ? COLORS.dark : COLORS.light;

  // Which text is open: the route's `book` (from a verse screen), else the
  // text linked to tasks. Switchable from the title menu.
  const params = useLocalSearchParams<{ book?: string | string[] }>();
  const routeBook = Array.isArray(params.book) ? params.book[0] : params.book;
  const [book, setBook] = useState<TextSlug>(() =>
    isKnownText(routeBook) && isTextDownloaded(routeBook) ? routeBook : linkedText
  );
  const [downloading, setDownloading] = useState<TextSlug | null>(null);

  // libraryVersion is read so the sections are re-read after a text is
  // downloaded or updated in the background.
  const sections = useMemo(
    () => (libraryVersion >= 0 ? getTextSections(book, CHAPTER_NAMES) : []),
    [book, libraryVersion]
  );

  // Where the reader is in this text (same verse Home shows when it's the
  // linked text; otherwise where they left it). Read once per text.
  // linkedText is read so this recomputes when the user switches the link.
  const current = useMemo(() => {
    if (!linkedText) return null;
    return locateIndex(sections, textIndex(book, getTextTotal(book)));
  }, [book, sections, linkedText]);

  // Selected section, remembered per text; defaults to the reader's section.
  const [picked, setPicked] = useState<{ book: TextSlug; id: string } | null>(null);
  const sectionId = picked?.book === book ? picked.id : (current?.section.id ?? sections[0]?.id);
  const section = sections.find(sec => sec.id === sectionId) ?? sections[0];

  const [query, setQuery] = useState('');
  const trimmedQuery = query.trim();
  const deferredQuery = useDeferredValue(trimmedQuery);

  const verses = useMemo(
    () => (section ? getSectionVerses(book, section) : []),
    [book, section]
  );
  const results = useMemo(
    () => (deferredQuery ? searchText(book, deferredQuery) : []),
    [book, deferredQuery]
  );

  // Pre-flatten Link asChild styles once per theme instead of per FlashList row.
  const resultRowStyle = useMemo(
    () => StyleSheet.flatten([styles.resultRow, { backgroundColor: c.card }]),
    [c]
  );
  const currentVerseRowStyle = useMemo(
    () => StyleSheet.flatten([styles.vRow, { backgroundColor: c.current }]),
    [c]
  );
  const renderVerseSeparator = useMemo(
    () => function VerseSeparator() {
      return <View style={[styles.sep, { backgroundColor: c.sep }]} />;
    },
    [c]
  );

  const handleSectionSelect = (id: string) => {
    selectionHaptic();
    setPicked({ book, id });
  };

  // Title menu: switch text, downloading it first if needed.
  const selectBook = async (slug: TextSlug) => {
    if (slug === book) return;
    selectionHaptic();
    if (isTextDownloaded(slug)) {
      setBook(slug);
      setQuery('');
      return;
    }
    if (downloading) return;
    const title = getTextMeta(slug).title;
    setDownloading(slug);
    showAppToast({ type: 'info', text1: `Downloading ${title}…`, duration: 60_000, position: 'bottom' });
    try {
      await downloadText(slug);
      bumpLibraryVersion();
      setBook(slug);
      setQuery('');
      showAppToast({ type: 'success', text1: `${title} downloaded`, duration: 2000, position: 'bottom' });
    } catch (err) {
      console.warn('[Read] Text download failed:', err);
      errorHaptic();
      showAppToast({ type: 'error', text1: `Couldn't download ${title}`, duration: 2500, position: 'bottom' });
    } finally {
      setDownloading(null);
    }
  };

  const meta = getTextMeta(book);

  return (
    <LinearGradient
      colors={isDarkMode ? ['#344c67ff', '#000000ff'] : ['#ffffffff', '#9FABC8']}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <StatusBar style={isDarkMode ? "light" : "dark"} />

        <View style={styles.titleRow}>
          <TranslationLanguageMenu
            isDarkMode={isDarkMode}
            actions={TEXTS.map(t => ({
              id: t.slug,
              title: t.slug === linkedText ? `${t.title} · linked to tasks` : t.title,
              state: (t.slug === book ? 'on' : 'off') as 'on' | 'off',
            }))}
            onPressAction={e => { void selectBook(e.nativeEvent.event as TextSlug); }}
          >
            <View style={styles.titleButton} accessibilityRole="button" accessibilityLabel={`${meta.title}. Change text`}>
              <Text style={[styles.title, styles.titleInline, { color: isDarkMode ? '#f9fafb' : '#000000' }]}>
                {meta.title}
              </Text>
              {downloading ? (
                <ActivityIndicator size="small" color={c.accent} />
              ) : (
                <Feather name="chevron-down" size={20} color={c.muted} />
              )}
            </View>
          </TranslationLanguageMenu>
        </View>

        <View style={[styles.search, { backgroundColor: c.field, borderColor: c.fieldBorder }]}>
          <TextInput
            placeholder="Search shlokas . . ."
            value={query}
            onChangeText={setQuery}
            style={[styles.searchInput, { color: c.text }]}
            returnKeyType="search"
            autoCorrect={false}
            placeholderTextColor={c.muted}
          />
          {query.length > 0 && (
            <Pressable
              onPress={() => {
                selectionHaptic();
                setQuery('');
              }}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <Feather name="x" size={18} color={c.muted} />
            </Pressable>
          )}
        </View>

        {trimmedQuery ? (
          // SEARCH RESULTS
          <FlashList
            key={`search-${book}`}
            data={results}
            keyExtractor={(r) => String(r.index)}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={[styles.emptyTitle, { color: c.text }]}>
                  No verses match “{trimmedQuery}”
                </Text>
                <Text style={[styles.emptyHint, { color: c.muted }]}>
                  Try a different word or a shorter phrase.
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <Link
                href={{ pathname: '/shloka/[id]', params: { id: String(item.index), book } }}
                replace asChild
              >
                <Pressable
                  // Link asChild needs a single style object, not an array.
                  style={resultRowStyle}
                  android_ripple={{ color: '#cccccc18'}}
                  onPress={() => buttonPressHaptic()}
                >
                  <Text style={[styles.resultMeta, { color: c.accent }]}>
                    {item.short}
                  </Text>
                  <Text style={[styles.resultText, { color: c.text }]} numberOfLines={2}>
                    {item.translation || item.shloka}
                  </Text>
                </Pressable>
              </Link>
            )}
            contentContainerStyle={{ paddingBottom: 40 }}
          />
        ) : (
          <View style={styles.split}>
            {/* SECTIONS LIST (Gita chapters, Katha vallis…) */}
            <View style={styles.left}>
              <FlashList
                key={`sections-${book}`}
                data={sections}
                keyExtractor={(sec) => sec.id}
                showsVerticalScrollIndicator={false}
                // Open with the reader's section in view.
                initialScrollIndex={Math.max(0, sections.findIndex(sec => sec.id === current?.section.id) - 2)}
                renderItem={({ item }) => {
                  const sel = item.id === section?.id;
                  return (
                    <Pressable
                      onPress={() => handleSectionSelect(item.id)}
                      style={[
                        styles.chRow,
                        { backgroundColor: sel ? c.selected : 'transparent' }
                      ]}
                      android_ripple={{ color: '#cccccc18'}}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.title}, ${item.n} verses`}
                      accessibilityState={{ selected: sel }}
                    >
                      <Text style={[styles.chText, { color: sel ? c.text : c.body }]}>
                        {item.short}
                      </Text>
                      <Text style={[styles.chMeta, { color: c.muted }]}>
                        {item.n}
                      </Text>
                    </Pressable>
                  );
                }}
              />
            </View>

            {/* Hairline between the two columns */}
            <View style={[styles.divider, { backgroundColor: c.divider }]} />

            {/* VERSES LIST FOR SELECTED SECTION */}
            <View style={styles.right}>
              <View style={[styles.chapterHeader, { borderBottomColor: c.sep }]}>
                <Text style={[styles.chapterHeaderTitle, { color: c.text }]}>
                  {section?.title ?? ''}
                </Text>
                <Text style={[styles.chapterHeaderMeta, { color: c.muted }]}>
                  {verses.length} verses
                </Text>
              </View>
              <FlashList
                // Remount per section: each starts at the top, and the
                // reader's section opens scrolled to the verse they're on.
                key={`${book}:${section?.id}`}
                data={verses}
                keyExtractor={(v) => String(v.index)}
                initialScrollIndex={section && section.id === current?.section.id ? Math.max(0, current.verse - 3) : undefined}
                renderItem={({ item }) => {
                  const isCurrent = !!current && section?.id === current.section.id && item.verse === current.verse;
                  return (
                    <Link
                      href={{ pathname: '/shloka/[id]', params: { id: String(item.index), book } }}
                      replace
                      asChild
                    >
                      <Pressable
                        // Link asChild needs a single style object, not an array.
                        style={isCurrent ? currentVerseRowStyle : styles.vRow}
                        android_ripple={{ color: '#cccccc18'}}
                        onPress={() => buttonPressHaptic()}
                        accessibilityLabel={isCurrent ? `Verse ${item.verse}, where you are now` : undefined}
                      >
                        <Text style={[styles.vNum, { color: isCurrent ? c.accent : c.text }]}>
                          {item.verse}
                        </Text>
                        <Text style={[styles.vText, { color: c.body }]} numberOfLines={2}>
                          {item.translation || item.shloka}
                        </Text>
                      </Pressable>
                    </Link>
                  );
                }}
                ItemSeparatorComponent={renderVerseSeparator}
              />
            </View>
          </View>
        )}
      </SafeAreaView>
    </LinearGradient>
  );
}

// ...existing styles remain the same...
const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, paddingHorizontal: 16 },
  titleRow: { alignItems: 'flex-start', marginTop: 12, marginBottom: 8 },
  titleButton: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  titleInline: { marginTop: 0, marginBottom: 0 },
  title: {
    fontSize: 22,
    fontWeight: '600',
    marginTop: 12,
    marginBottom: 8,
    fontFamily: "Space Mono",
    fontStyle:'italic'
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    marginBottom: 10,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 16,
  },
  empty: {
    alignItems: 'center',
    paddingTop: 48,
    paddingHorizontal: 24,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontFamily: 'Source Serif Pro',
    textAlign: 'center',
  },
  emptyHint: {
    fontSize: 13,
    textAlign: 'center',
  },
  split: { flex: 1, flexDirection: 'row', gap: 0 }, // Changed gap to 0 since we have divider
  left: { flex: 1, maxWidth: 96 },
  right: { flex: 1 },
  chRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginVertical:4,
    borderRadius: 10,
  },
  chText: {
    fontSize: 18,
    fontWeight: '600',
    fontFamily: "Source Serif Pro",
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
  },
  chapterHeader: {
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 10,
    marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chapterHeaderTitle: {
    fontSize: 16,
    fontFamily: 'Source Serif Pro',
    fontWeight: '600',
  },
  chapterHeaderMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  chMeta: {
    fontSize: 12,
    fontFamily: "Alegreya",
  },
  vRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  vNum: {
    width: 24,
    textAlign: 'center',
    fontWeight: '700',
    fontFamily: "Source Serif Pro",
  },
  vText: {
    flex: 1,
  },
  resultRow: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  resultMeta: {
    fontSize: 12,
    fontFamily: "Source Serif Pro",
    fontWeight: '600',
  },
  resultText: {
    fontSize: 16,
    fontFamily: "Alegreya",
    marginTop: 4,
  },
  sep: { height: 1 },
});
