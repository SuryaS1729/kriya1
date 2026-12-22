import { create } from 'zustand';
import { persist, devtools, type PersistStorage, type StorageValue } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  getTasksForDay,
  insertTaskForDay,
  insertTasksForDay,
  onTaskProgressChange,
  setTaskCompleted,
  removeTask as dbRemoveTask,
  type Task,
} from './tasks';
import { startOfDayMs } from './date';
import { getTotalShlokas } from './shloka';
import { ANDROID_CHANNEL_ID, ensureAndroidNotificationChannel } from './reminders';
import { currentShlokaIndex, getLinkedText, migrateToPerTextCounts, setLinkedText as dbSetLinkedText, textIndex } from './progress';
import { isDbReady } from './dbReady';
import type { ShlokaRow } from './shloka';
import { GITA, getTextTotal, getTextVerseAt, type TextSlug, type TextVerse } from './texts';

const DAILY_REMINDER_TYPE = 'task_reminder';

// Configure notification handler - Updated to match official docs
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export interface Bookmark {
  id: number;
  shlokaIndex: number;
  /** Text the verse belongs to; missing on bookmarks made before the library (= Gita). */
  textSlug?: TextSlug;
  /** "Adhyaya 1, Valli 2, Shloka 3"; missing on old Gita bookmarks. */
  label?: string;
  chapter: number;
  verse: number;
  text: string;
  translation: string;
  createdAt: string;
}

export type ContentLanguage = 'en';

// Indian-language translations (downloaded as R2 JSON files, kept out of SQLite).
export type TranslationDisplayLanguage = 'en' | 'gu' | 'hi' | 'kn' | 'ml' | 'mr' | 'or' | 'ta' | 'te';

export type ShlokaSnapshot = {
  slug: TextSlug;
  index: number;
  data: TextVerse | null;
};

type PersistedKriyaState = {
  isDarkMode: boolean;
  language: ContentLanguage;
  bookmarks: Bookmark[];
  hasCompletedOnboarding: boolean;
  focusSessions: Record<number, number>;
  notificationsEnabled: boolean;
  reminderTime: { hour: number; minute: number };
  translationLanguage: TranslationDisplayLanguage;
  downloadedTranslations: TranslationDisplayLanguage[];
  profilePhotoName: string | null;
};

interface KriyaState {
  ready: boolean;
  hasHydrated: boolean;
  markHydrated: () => void;
  language: ContentLanguage;
  tasksToday: Task[];
  shlokaSnapshot: ShlokaSnapshot;
  // actions
  init: () => void;
  refresh: () => void;
  addTaskForDay: (title: string, dayKey: number) => void;
  addTasksForDay: (titles: string[], dayKey: number) => void;
  toggleTask: (id: number) => void;
  removeTask: (id: number) => void;

  // derived (index-based; no id) — the verse of the text linked to tasks
  currentShloka: () => ShlokaSnapshot;

  // Text linked to tasks (DB is the source of truth; mirrored here so screens re-render)
  linkedText: TextSlug;
  setLinkedText: (slug: TextSlug) => void;
  // Bumped when a library text is downloaded/updated so screens re-read it
  libraryVersion: number;
  bumpLibraryVersion: () => void;

  // history api
  todayKey: () => number;
  getTasksForDay: (dayKey: number) => Task[];

  // dark mode
  isDarkMode: boolean;
  toggleDarkMode: () => void;

  // bookmarks
  bookmarks: Bookmark[];
  addBookmark: (shlokaIndex: number, shlokaData: ShlokaRow & { label?: string }, textSlug?: TextSlug) => void;
  removeBookmark: (shlokaIndex: number, textSlug?: TextSlug) => void;
  isBookmarked: (shlokaIndex: number, textSlug?: TextSlug) => boolean;

  // onboarding
  hasCompletedOnboarding: boolean;
  completeOnboarding: () => void;

  // focus sessions
  focusSessions: Record<number, number>; // dayKey -> number of sessions
  addFocusSession: (dayKey?: number) => void;

  // Indian-language translation layer (R2 JSON, isolated from SQLite)
  translationLanguage: TranslationDisplayLanguage;
  setTranslationLanguage: (language: TranslationDisplayLanguage) => void;
  downloadedTranslations: TranslationDisplayLanguage[];
  setDownloadedTranslations: (languages: TranslationDisplayLanguage[]) => void;

  // Optional profile photo. File name only (inside documentDirectory/profile/),
  // because the absolute iOS container path changes between app updates.
  profilePhotoName: string | null;
  setProfilePhotoName: (name: string | null) => void;

  // Notification properties
  notificationsEnabled: boolean;
  reminderTime: { hour: number; minute: number };

  // Notification methods
  setReminderTime: (hour: number, minute: number) => Promise<void>;
  toggleNotifications: () => Promise<boolean>;
  initializeNotifications: () => Promise<boolean>;
}

const EMPTY_SHLOKA: ShlokaSnapshot = { slug: GITA, index: 0, data: null };

function computeCurrentShloka(): ShlokaSnapshot {
  if (!isDbReady()) return EMPTY_SHLOKA;
  try {
    let slug = getLinkedText();
    let total = getTextTotal(slug);
    // A linked library text should always be in the DB; if it somehow
    // isn't, show the Gita rather than an empty card (link unchanged).
    if (total === 0 && slug !== GITA) {
      slug = GITA;
      total = getTextTotal(GITA);
    }
    if (total === 0) return { slug, index: 0, data: null };
    const idx = textIndex(slug, total);
    return { slug, index: idx, data: getTextVerseAt(slug, idx) };
  } catch {
    return EMPTY_SHLOKA;
  }
}

function sameSnapshot(a: ShlokaSnapshot, b: ShlokaSnapshot): boolean {
  return (
    a.slug === b.slug &&
    a.index === b.index &&
    a.data?.text === b.data?.text &&
    a.data?.label === b.data?.label
  );
}

function reminderHourMinute(hour: number, minute: number) {
  let reminderHour = hour;
  let reminderMinute = minute - 10;
  if (reminderMinute < 0) {
    reminderMinute += 60;
    reminderHour -= 1;
  }
  if (reminderHour < 0) {
    reminderHour += 24;
  }
  return { reminderHour, reminderMinute };
}

async function ensureNotificationPermission(): Promise<boolean> {
  await ensureAndroidNotificationChannel();

  // Only local notifications are used here, so request permission on simulators too.
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  return finalStatus === 'granted';
}

async function cancelDailyRemindersOnly(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const item of scheduled) {
    if (item.content.data?.type === DAILY_REMINDER_TYPE) {
      await Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => {});
    }
  }
}

async function scheduleDailyReminder(hour: number, minute: number, skipIfMatching = false) {
  const { reminderHour, reminderMinute } = reminderHourMinute(hour, minute);
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const existingDaily = scheduled.filter((n) => n.content.data?.type === DAILY_REMINDER_TYPE);

  if (skipIfMatching && existingDaily.length === 1) {
    const trigger = existingDaily[0].trigger as { hour?: number; minute?: number } | null;
    if (trigger && trigger.hour === reminderHour && trigger.minute === reminderMinute) {
      return;
    }
  }

  for (const item of existingDaily) {
    await Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => {});
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: "Time to Plan Your Day",
      body: "Take a moment to write down your tasks before your day begins. Set your intentions mindfully.",
      data: { type: DAILY_REMINDER_TYPE },
      sound: true,
      ...(Platform.OS === 'android' && {
        color: '#1e40afff',
      }),
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: reminderHour,
      minute: reminderMinute,
      ...(Platform.OS === 'android' && { channelId: ANDROID_CHANNEL_ID }),
    },
  });
}

// Shallow-diffing PersistStorage wrapper: Zustand v5 invokes storage.setItem on
// EVERY set(), even when only unpersisted runtime fields (tasksToday, ready,
// shlokaSnapshot, libraryVersion, hasHydrated) changed. Comparing persisted
// field references before JSON.stringify eliminates redundant serialization and
// AsyncStorage writes while keeping the exact same 'kriya-storage' schema.
let lastPersisted: PersistedKriyaState | null = null;
let lastPersistedVersion: number | undefined;

function persistedEqual(a: PersistedKriyaState | null, b: PersistedKriyaState): boolean {
  if (!a) return false;
  return (
    a.isDarkMode === b.isDarkMode &&
    a.language === b.language &&
    a.bookmarks === b.bookmarks &&
    a.hasCompletedOnboarding === b.hasCompletedOnboarding &&
    a.focusSessions === b.focusSessions &&
    a.notificationsEnabled === b.notificationsEnabled &&
    a.reminderTime === b.reminderTime &&
    a.translationLanguage === b.translationLanguage &&
    a.downloadedTranslations === b.downloadedTranslations &&
    a.profilePhotoName === b.profilePhotoName
  );
}

const dedupedAsyncStorage: PersistStorage<PersistedKriyaState> = {
  getItem: async (name) => {
    const raw = await AsyncStorage.getItem(name);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as StorageValue<PersistedKriyaState>;
    lastPersisted = parsed?.state ?? null;
    lastPersistedVersion = parsed?.version;
    return parsed;
  },
  setItem: async (name, value) => {
    if (value.version === lastPersistedVersion && persistedEqual(lastPersisted, value.state)) {
      return;
    }
    lastPersisted = value.state;
    lastPersistedVersion = value.version;
    await AsyncStorage.setItem(name, JSON.stringify(value));
  },
  removeItem: async (name) => {
    lastPersisted = null;
    lastPersistedVersion = undefined;
    await AsyncStorage.removeItem(name);
  },
};

export const useKriya = create<KriyaState>()(
  devtools(
    persist(
      (set, get) => ({
        ready: false,
        hasHydrated: false,
        markHydrated: () => set({ hasHydrated: true }),
        language: 'en',
        tasksToday: [],
        shlokaSnapshot: EMPTY_SHLOKA,
        linkedText: GITA,
        libraryVersion: 0,
        bumpLibraryVersion: () =>
          set((state) => ({
            libraryVersion: state.libraryVersion + 1,
            shlokaSnapshot: computeCurrentShloka(),
          })),
        setLinkedText: (slug) => {
          dbSetLinkedText(slug, getTextTotal);
          set({
            linkedText: getLinkedText(),
            shlokaSnapshot: computeCurrentShloka(),
          });
        },
        isDarkMode: true,
        bookmarks: [],
        hasCompletedOnboarding: false,
        focusSessions: {},

        // Default notification settings — off until the user explicitly
        // enables them from My Journey → Notification Settings (history.tsx).
        // This keeps the onboarding flow permission-free.
        notificationsEnabled: false,
        reminderTime: { hour: 8, minute: 0 }, // 8:00 AM default

        // Indian-language translation layer defaults (English = SQLite content)
        translationLanguage: 'en',
        setTranslationLanguage: (translationLanguage) => set({ translationLanguage }),
        downloadedTranslations: [],
        setDownloadedTranslations: (downloadedTranslations) => set({ downloadedTranslations }),

        profilePhotoName: null,
        setProfilePhotoName: (profilePhotoName) => set({ profilePhotoName }),

        init: () => {
          if (!isDbReady()) {
            return;
          }
          try {
            const total = getTotalShlokas();
            // One-time move to per-text completion counts (see lib/progress.ts).
            // Must run before anything reads a text's position.
            try {
              migrateToPerTextCounts(getTextTotal);
            } catch (e) {
              console.warn('[Progress] per-text migration failed:', e);
            }
            // Runs the one-time count-based migration early (see lib/progress.ts).
            if (total > 0) currentShlokaIndex(total);

            set({
              tasksToday: getTasksForDay(startOfDayMs()),
              linkedText: getLinkedText(),
              shlokaSnapshot: computeCurrentShloka(),
              ready: true,
            });
          } catch {
            set({ ready: true, tasksToday: [], shlokaSnapshot: EMPTY_SHLOKA });
          }
        },

        refresh: () => {
          try {
            const nextTasks = getTasksForDay(startOfDayMs());
            const nextSnap = computeCurrentShloka();
            const prevSnap = get().shlokaSnapshot;
            set({
              tasksToday: nextTasks,
              shlokaSnapshot: sameSnapshot(prevSnap, nextSnap) ? prevSnap : nextSnap,
            });
          } catch {
            // Keep existing snapshot on transient DB error.
          }
        },

        addTaskForDay: (title, dayKey) => {
          insertTaskForDay(title, dayKey);
          if (dayKey === startOfDayMs()) {
            set({ tasksToday: getTasksForDay(dayKey) });
          }
        },

        addTasksForDay: (titles, dayKey) => {
          if (titles.length === 0) return;
          insertTasksForDay(titles, dayKey);
          if (dayKey === startOfDayMs()) {
            set({ tasksToday: getTasksForDay(dayKey) });
          }
        },

        toggleTask: (id) => {
          const t = get().tasksToday.find((x) => x.id === id);
          if (!t) return;
          const next = !t.completed;
          setTaskCompleted(id, next, null);
          set((state) => ({
            tasksToday: state.tasksToday.map((x) =>
              x.id === id
                ? { ...x, completed: next, completed_at: next ? Date.now() : null }
                : x
            ),
          }));
        },

        removeTask: (id) => {
          dbRemoveTask(id);
          set((state) => ({
            tasksToday: state.tasksToday.filter((x) => x.id !== id),
          }));
        },

        currentShloka: () => {
          const snap = get().shlokaSnapshot;
          if (snap.data || !isDbReady()) return snap;
          return computeCurrentShloka();
        },

        todayKey: () => startOfDayMs(),

        getTasksForDay: (dayKey: number) => getTasksForDay(dayKey),

        toggleDarkMode: () => {
          set((state) => ({ isDarkMode: !state.isDarkMode }));
        },

        addBookmark: (shlokaIndex, shlokaData, textSlug = GITA) => {
          if (get().isBookmarked(shlokaIndex, textSlug)) return;

          const newBookmark: Bookmark = {
            id: Date.now(),
            shlokaIndex,
            textSlug,
            label: shlokaData.label,
            chapter: shlokaData.chapter_number,
            verse: shlokaData.verse_number,
            text: shlokaData.text,
            translation: shlokaData.translation_2 ?? shlokaData.description ?? '',
            createdAt: new Date().toISOString(),
          };

          set((state) => ({
            bookmarks: [...state.bookmarks, newBookmark],
          }));
        },

        removeBookmark: (shlokaIndex, textSlug = GITA) => {
          set((state) => ({
            bookmarks: state.bookmarks.filter(
              (b) => !(b.shlokaIndex === shlokaIndex && (b.textSlug ?? GITA) === textSlug)
            ),
          }));
        },

        isBookmarked: (shlokaIndex, textSlug = GITA) => {
          return get().bookmarks.some(
            (b) => b.shlokaIndex === shlokaIndex && (b.textSlug ?? GITA) === textSlug
          );
        },

        completeOnboarding: () => {
          set({ hasCompletedOnboarding: true });
        },

        addFocusSession: (dayKey?: number) => {
          const today = dayKey ?? startOfDayMs();
          set((state) => ({
            focusSessions: {
              ...state.focusSessions,
              [today]: (state.focusSessions[today] || 0) + 1,
            },
          }));
        },

        setReminderTime: async (hour: number, minute: number) => {
          set({ reminderTime: { hour, minute } });

          if (get().notificationsEnabled) {
            await scheduleDailyReminder(hour, minute, false);
          }
        },

        toggleNotifications: async () => {
          const { notificationsEnabled } = get();
          if (!notificationsEnabled) {
            return get().initializeNotifications();
          }
          set({ notificationsEnabled: false });
          await cancelDailyRemindersOnly();
          return false;
        },

        initializeNotifications: async () => {
          try {
            const granted = await ensureNotificationPermission();
            if (!granted) {
              if (get().notificationsEnabled) {
                set({ notificationsEnabled: false });
              }
              await cancelDailyRemindersOnly();
              return false;
            }

            if (!get().notificationsEnabled) {
              set({ notificationsEnabled: true });
            }

            const { reminderTime } = get();
            await scheduleDailyReminder(reminderTime.hour, reminderTime.minute, true);
            return true;
          } catch {
            if (get().notificationsEnabled) {
              set({ notificationsEnabled: false });
            }
            await cancelDailyRemindersOnly();
            return false;
          }
        },
      }),
      {
        name: 'kriya-storage',
        storage: dedupedAsyncStorage,
        // TELUGU DISABLED: force English on every load so a persisted 'te' state
        // cannot re-enable Telugu features while they are paused.
        onRehydrateStorage: () => (state) => {
          if (state) {
            state.language = 'en';
            const valid: TranslationDisplayLanguage[] = ['en', 'gu', 'hi', 'kn', 'ml', 'mr', 'or', 'ta', 'te'];
            const downloaded = (state.downloadedTranslations ?? []).filter(
              (l): l is TranslationDisplayLanguage => valid.includes(l)
            );
            state.downloadedTranslations = downloaded;
            if (state.translationLanguage !== 'en' && !downloaded.includes(state.translationLanguage)) {
              state.translationLanguage = 'en';
            }
            state.markHydrated();
          } else {
            useKriya.setState({ hasHydrated: true });
          }
        },
        partialize: (state): PersistedKriyaState => ({
          isDarkMode: state.isDarkMode,
          language: state.language,
          bookmarks: state.bookmarks,
          hasCompletedOnboarding: state.hasCompletedOnboarding,
          focusSessions: state.focusSessions,
          notificationsEnabled: state.notificationsEnabled,
          reminderTime: state.reminderTime,
          translationLanguage: state.translationLanguage,
          downloadedTranslations: state.downloadedTranslations,
          profilePhotoName: state.profilePhotoName,
        }),
      }
    ),
    { enabled: __DEV__ }
  )
);

// Keep shlokaSnapshot synchronized whenever any screen toggles or deletes a task
// directly through lib/tasks.ts (today, yesterday, all-tasks, calendar, add).
onTaskProgressChange(() => {
  if (!isDbReady()) return;
  const next = computeCurrentShloka();
  const prev = useKriya.getState().shlokaSnapshot;
  if (!sameSnapshot(prev, next)) {
    useKriya.setState({ shlokaSnapshot: next });
  }
});
