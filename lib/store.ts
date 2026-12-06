import { create } from 'zustand';
import { persist, createJSONStorage, devtools } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import {
  getTasksForDay,
  getDistinctPastDays,
  getCompletedTaskCount,
  insertTask,
  insertTaskForDay,
  setTaskCompleted,
  removeTask as dbRemoveTask,
  type Task,
} from './tasks';
import { getTotalShlokas } from './shloka';
import { rescheduleTaskReminders } from './reminders';
import { currentShlokaIndex, getLinkedText, migrateToPerTextCounts, setLinkedText as dbSetLinkedText, textIndex } from './progress';
import { isDbReady } from './dbReady';
import type { ShlokaRow } from './shloka';
import { GITA, getTextTotal, getTextVerseAt, type TextSlug, type TextVerse } from './texts';

// Configure notification handler - Updated to match official docs
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// Add this helper function
function getDateKey(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

// Add bookmark interface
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

interface KriyaState {
  ready: boolean;
  hasHydrated: boolean;
  markHydrated: () => void;
  language: ContentLanguage;
  setLanguage: (language: ContentLanguage) => void;
  tasksToday: Task[];
  // actions
  init: () => void;
  refresh: () => void;
  addTask: (title: string) => void;
  addTaskForDay: (title: string, dayKey: number) => void;
  toggleTask: (id: number) => void;
  removeTask: (id: number) => void;

  // derived (index-based; no id) — the verse of the text linked to tasks
  currentShloka: () => { slug: TextSlug; index: number; data: TextVerse | null };

  // Text linked to tasks (DB is the source of truth; mirrored here so screens re-render)
  linkedText: TextSlug;
  setLinkedText: (slug: TextSlug) => void;
  // Bumped when a library text is downloaded/updated so screens re-read it
  libraryVersion: number;
  bumpLibraryVersion: () => void;

  // history api
  todayKey: () => number;
  listHistoryDays: (limit?: number) => { day_key: number; count: number }[];
  getTasksForDay: (dayKey: number) => Task[];

  // dark mode
  isDarkMode: boolean;
  toggleDarkMode: () => void;

  // bookmarks
  bookmarks: Bookmark[];
  addBookmark: (shlokaIndex: number, shlokaData: ShlokaRow & { label?: string }, textSlug?: TextSlug) => void;
  removeBookmark: (shlokaIndex: number, textSlug?: TextSlug) => void;
  isBookmarked: (shlokaIndex: number, textSlug?: TextSlug) => boolean;
  getBookmarks: () => Bookmark[];

  // onboarding
  hasCompletedOnboarding: boolean;
  completeOnboarding: () => void;

  // Enhanced refresh
  clearCache: () => void;
  hardRefresh: () => void;

  // focus sessions
  focusSessions: Record<number, number>; // dayKey -> number of sessions
  getFocusSessionsForDay: (dayKey: number) => number;
  addFocusSession: (dayKey?: number) => void; // Make dayKey optional

  // Add this new function
  getTotalCompletedTasks: () => number;
  // Cache for getTotalCompletedTasks; null = needs recompute
  _totalCompletedCache: number | null;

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
  notificationToken: string | null;

  // Notification methods
  setReminderTime: (hour: number, minute: number) => Promise<void>;
  toggleNotifications: () => Promise<boolean>;
  initializeNotifications: () => Promise<boolean>;


}

// Updated helper function for notifications - Following official docs exactly
async function registerForPushNotificationsAsync() {


  // Set up Android notification channel - Updated channel name
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('kriyaNotificationChannel', {
      name: 'Kriya Daily Reminders',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF231F7C',
       showBadge: true,
      enableLights: true,
      enableVibrate: true,
    });
  }

  // Only local notifications are used here (the return value is not a push
  // token), so the permission must be requested on simulators too — the old
  // `Device.isDevice` gate was false there and silently skipped the prompt.
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    // console.log('Failed to get push token for push notification!');
    return null;
  }

  // console.log('✅ Local notification permissions granted');
  return 'local-notifications-enabled'; // Return a simple success indicator
}

// Updated scheduling function - Using proper trigger format
async function scheduleTaskReminder(hour: number, minute: number) {
  // Cancel existing reminders
  await Notifications.cancelAllScheduledNotificationsAsync();
  
  // Calculate reminder time (10 minutes before)
  let reminderHour = hour;
  let reminderMinute = minute - 10;
  
  if (reminderMinute < 0) {
    reminderMinute += 60;
    reminderHour -= 1;
  }
  
  if (reminderHour < 0) {
    reminderHour += 24;
  }
  
  // Schedule daily reminder using proper trigger format
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "Time to Plan Your Day",
      body: "Take a moment to write down your tasks before your day begins. Set your intentions mindfully.",
      data: { type: 'task_reminder' },
      sound: true,
       ...(Platform.OS === 'android' && {
        color: '#1e40afff',
      }),
  
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: reminderHour,
      minute: reminderMinute,
    },
  });

  // cancelAll above wiped per-task reminders too — bring them back.
  await rescheduleTaskReminders();
  
  // console.log(`✅ Daily reminder scheduled for ${reminderHour.toString().padStart(2, '0')}:${reminderMinute.toString().padStart(2, '0')}`);
}

export const useKriya = create<KriyaState>()(
  devtools(
  persist(
    (set, get) => ({
      ready: false,
      hasHydrated: false,
      markHydrated: () => set({ hasHydrated: true }),
      language: 'en',
      setLanguage: (language) => set({ language }),
      tasksToday: [],
      linkedText: GITA,
      libraryVersion: 0,
      bumpLibraryVersion: () => set(state => ({ libraryVersion: state.libraryVersion + 1 })),
      setLinkedText: (slug) => {
        dbSetLinkedText(slug, getTextTotal);
        set({ linkedText: getLinkedText() });
      },
      isDarkMode: true,
      bookmarks: [],
      hasCompletedOnboarding: false,
      focusSessions: {},
      _totalCompletedCache: null,

      // Default notification settings — off until the user explicitly
      // enables them from My Journey → Notification Settings (history.tsx).
      // This keeps the onboarding flow permission-free.
      notificationsEnabled: false,
      reminderTime: { hour: 8, minute: 0 }, // 8:00 AM default
      notificationToken: null,

      // Shloka recitation is always the authentic Sanskrit recording (see lib/tts.ts).

      // Indian-language translation layer defaults (English = SQLite content)
      translationLanguage: 'en',
      setTranslationLanguage: (translationLanguage) => set({ translationLanguage }),
      downloadedTranslations: [],
      setDownloadedTranslations: (downloadedTranslations) => set({ downloadedTranslations }),

      profilePhotoName: null,
      setProfilePhotoName: (profilePhotoName) => set({ profilePhotoName }),

      init: () => {
        if (!isDbReady()) {
          // _layout will call init() again after DB is ready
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

          set({ tasksToday: getTasksForDay(get().todayKey()), linkedText: getLinkedText() });
          set({ ready: true });
        } catch (e) {
          // console.warn('Init failed:', e);
          set({ ready: true, tasksToday: [] });
        }
      },

       refresh: () => {
        try {
          set({ tasksToday: getTasksForDay(get().todayKey()), _totalCompletedCache: null });
        } catch (e) {
          // console.warn('Refresh failed:', e);
        }
      },

      clearCache: () => {
        // console.log('🧹 Clearing in-memory cache');
        // Clear tasks array to force fresh load
        set({ tasksToday: [], _totalCompletedCache: null });
      },

      hardRefresh: () => {
        // console.log('🧹 Hard refresh - clearing cache and reloading');
        try {
          // Clear cache first
          set({ tasksToday: [], _totalCompletedCache: null });
          
          // Force garbage collection of old references
          const todayKey = get().todayKey();
          const freshTasks = getTasksForDay(todayKey);
          
          set({ tasksToday: freshTasks, _totalCompletedCache: null });
        } catch (e) {
          // console.warn('Hard refresh failed:', e);
          set({ tasksToday: [], _totalCompletedCache: null });
        }
      },

      addTask: (title) => {
        insertTask(title);
        set({ tasksToday: getTasksForDay(get().todayKey()), _totalCompletedCache: null });
      },

      addTaskForDay: (title, dayKey) => {
        insertTaskForDay(title, dayKey);
        if (dayKey === get().todayKey()) {
          set({ tasksToday: getTasksForDay(get().todayKey()) });
        }
        set({ _totalCompletedCache: null });
      },

      toggleTask: (id) => {
        const t = get().tasksToday.find(x => x.id === id);
        if (!t) return;
        const next = !t.completed;
        setTaskCompleted(id, next, null);
        set(state => ({
          tasksToday: state.tasksToday.map(x =>
            x.id === id
              ? { ...x, completed: next, completed_at: next ? Date.now() : null }
              : x
          ),
          _totalCompletedCache: null,
        }));
      },

      removeTask: (id) => {
        dbRemoveTask(id);
        set(state => ({
          tasksToday: state.tasksToday.filter(x => x.id !== id),
          _totalCompletedCache: null,
        }));
      },

      currentShloka: () => {
        // Never query DB if not ready
        if (!isDbReady()) {
          return { slug: GITA, index: 0, data: null };
        }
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
        } catch (e) {
          // console.warn('currentShloka failed:', e);
          return { slug: GITA, index: 0, data: null };
        }
      },

      todayKey: () => {
        const d = new Date();
        d.setHours(0,0,0,0);
        return d.getTime();
      },

      listHistoryDays: (limit = 30) => getDistinctPastDays(limit),

      getTasksForDay: (dayKey: number) => getTasksForDay(dayKey),

      toggleDarkMode: () => {
        set((state) => ({ isDarkMode: !state.isDarkMode }));
      },

      addBookmark: (shlokaIndex, shlokaData, textSlug = GITA) => {
        if (get().isBookmarked(shlokaIndex, textSlug)) return; // Already bookmarked

        const newBookmark: Bookmark = {
          id: Date.now(), // Simple ID generation
          shlokaIndex,
          textSlug,
          label: shlokaData.label,
          chapter: shlokaData.chapter_number,
          verse: shlokaData.verse_number,
          text: shlokaData.text,
          translation: shlokaData.translation_2 ?? shlokaData.description ?? '',
          createdAt: new Date().toISOString(),
        };
        
        set(state => ({
          bookmarks: [...state.bookmarks, newBookmark]
        }));
      },

      removeBookmark: (shlokaIndex, textSlug = GITA) => {
        set(state => ({
          bookmarks: state.bookmarks.filter(
            b => !(b.shlokaIndex === shlokaIndex && (b.textSlug ?? GITA) === textSlug)
          ),
        }));
      },

      isBookmarked: (shlokaIndex, textSlug = GITA) => {
        return get().bookmarks.some(b => b.shlokaIndex === shlokaIndex && (b.textSlug ?? GITA) === textSlug);
      },

      getBookmarks: () => {
        return get().bookmarks;
      },

      completeOnboarding: () => {
        // console.log('🎯 Store: Completing onboarding...');
        set({ hasCompletedOnboarding: true });
        // console.log('🎯 Store: New state after completion:', get().hasCompletedOnboarding);
      },

      getFocusSessionsForDay: (dayKey: number) => {
        return get().focusSessions[dayKey] || 0;
      },
      
      addFocusSession: (dayKey?: number) => {
        const today = dayKey || getDateKey(new Date());
        set((state) => ({
          focusSessions: {
            ...state.focusSessions,
            [today]: (state.focusSessions[today] || 0) + 1
          }
        }));
      },

      getTotalCompletedTasks: () => {
        if (!isDbReady()) {
          return 0;
        }

        const cached = get()._totalCompletedCache;
        if (cached !== null) {
          return cached;
        }

        try {
          const total = getCompletedTaskCount();
          set({ _totalCompletedCache: total });
          return total;
        } catch (e) {
          // console.warn('getTotalCompletedTasks failed:', e);
          return 0;
        }
      },

      // Notification methods - Updated implementation
      setReminderTime: async (hour: number, minute: number) => {
        set({ reminderTime: { hour, minute } });
        
        // Reschedule notification with new time
        const state = get();
        if (state.notificationsEnabled) {
          await scheduleTaskReminder(hour, minute);
        }
      },

      toggleNotifications: async () => {
        const { notificationsEnabled } = get();
        const newState = !notificationsEnabled;

        if (newState) {
          return get().initializeNotifications();
        } else {
          set({ notificationsEnabled: false, notificationToken: null });
          await Notifications.cancelAllScheduledNotificationsAsync();
          // cancelAll above wiped per-task reminders too — bring them back.
          await rescheduleTaskReminders();
          return false;
        }
      },

      initializeNotifications: async () => {
        try {
          // console.log('🔔 Initializing notifications...');
        const result = await registerForPushNotificationsAsync();
        if (!result) {
          set({ notificationsEnabled: false, notificationToken: null });
          await Notifications.cancelAllScheduledNotificationsAsync();
          await rescheduleTaskReminders();
          return false;
        }

          set({ notificationsEnabled: true, notificationToken: result });

          const { reminderTime } = get();
          await scheduleTaskReminder(reminderTime.hour, reminderTime.minute);

          // console.log('✅ Local notifications initialized successfully');
          return true;
      } catch (error) {
        set({ notificationsEnabled: false, notificationToken: null });
        await Notifications.cancelAllScheduledNotificationsAsync();
        await rescheduleTaskReminders();
        // console.error('❌ Failed to initialize notifications:', error);
        return false;
      }
      },

    }),
    {
      name: 'kriya-storage',
      storage: createJSONStorage(() => AsyncStorage),
      // TELUGU DISABLED: force English on every load so a persisted 'te' state
      // cannot re-enable Telugu features while they are paused.
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.language = 'en';
          // Guard the translation layer: only valid codes persist, and the
          // selected language must always be one that is actually downloaded.
          const valid: TranslationDisplayLanguage[] = ['en', 'gu', 'hi', 'kn', 'ml', 'mr', 'or', 'ta', 'te'];
          const downloaded = (state.downloadedTranslations ?? []).filter((l): l is TranslationDisplayLanguage =>
            valid.includes(l)
          );
          state.downloadedTranslations = downloaded;
          if (state.translationLanguage !== 'en' && !downloaded.includes(state.translationLanguage)) {
            state.translationLanguage = 'en';
          }
          state.markHydrated();
        } else {
          // Let the app continue with defaults if persisted storage cannot be read.
          useKriya.setState({ hasHydrated: true });
        }
      },
      partialize: (state) => ({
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

        // Don't persist notification token
      }),
    }
  )
)
);
