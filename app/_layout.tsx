import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SQLiteProvider } from 'expo-sqlite';
import { ensureDatabasePresent } from '../lib/preloadDb';
import { updateInstalledTexts } from '../lib/texts';
import { setDbReady } from '../lib/dbReady';
import { useKriya } from '../lib/store';
import { setDb } from '../lib/db';
import * as NavigationBar from 'expo-navigation-bar';
import { Platform } from 'react-native';
import AppToastHost from '../components/AppToastHost';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as SystemUI from 'expo-system-ui';
import { hideSplash, SPLASH_BACKGROUND } from '../lib/splash';
import { useStartupStatus } from '../lib/startupStatus';
import StartupScreen from '../components/StartupScreen';
import { PressablesConfig } from 'pressto';
import { Easing } from 'react-native-reanimated';

// Press feedback for every pressto pressable in the app: tens of times a
// day, so near-imperceptible — 120ms on a strong ease-out, 3% scale.
// Module scope so the provider's memoized value stays stable.
const PRESS_ANIMATION = { duration: 120, easing: Easing.bezier(0.23, 1, 0.32, 1) };
const PRESS_CONFIG = { minScale: 0.97 };
const PRESS_DEFAULT_PROPS = { rippleColor: 'transparent' };

// Safety net: never leave the splash up if startup stalls.
const SPLASH_MAX_MS = 6000;

const DB_NAME = 'gita.db';
const DB_ASSET = require('../assets/db/gita.db');

let globalDbInitialized = false; // Global flag to prevent multiple initializations

// Defined at module scope so DB bootstrapping is not treated as a render-time
// side effect by the React Compiler lint rules.
async function runMigrationsSafe(db: any) {
  // base tables
  db.execSync(`
    CREATE TABLE IF NOT EXISTS tasks(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
  `);
  db.execSync(`
    CREATE TABLE IF NOT EXISTS kriya_progress(
      day_key INTEGER PRIMARY KEY,
      base_index INTEGER NOT NULL,
      day_start_ms INTEGER NOT NULL
    );
  `);
  db.execSync(`
    CREATE TABLE IF NOT EXISTS schema_migrations(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);
  // Legacy cleanup (Telugu-in-SQLite was never shipped; the bundled asset
  // no longer contains these tables): drop them on dev devices that copied
  // an older asset. Indian-language content now lives in R2 JSON files
  // (see lib/translationService.ts) and never touches SQLite.
  db.execSync(`DROP TABLE IF EXISTS telugu_translations`);
  db.execSync(`DROP TABLE IF EXISTS telugu_commentaries`);

  const cols = (db.getAllSync(`PRAGMA table_info(tasks)`) as unknown as { name: string }[]) || [];
  const has = (n: string) => cols.some(c => c.name === n);

  if (!has('completed_at')) {
    db.execSync(`ALTER TABLE tasks ADD COLUMN completed_at INTEGER`);
  }
  if (!has('day_key')) {
    db.execSync(`ALTER TABLE tasks ADD COLUMN day_key INTEGER DEFAULT 0`);
    db.execSync(`
      UPDATE tasks
      SET day_key = (CAST(created_at / 86400000 AS INTEGER) * 86400000)
      WHERE day_key = 0 OR day_key IS NULL
    `);
  }
  if (!has('shloka_id')) {
    db.execSync(`ALTER TABLE tasks ADD COLUMN shloka_id INTEGER`);
  }
  if (!has('description')) {
    db.execSync(`ALTER TABLE tasks ADD COLUMN description TEXT`);
  }
  // Text a task was completed for (the text linked to tasks at that moment).
  // NULL = Bhagavad Gita, which covers every task completed before the library.
  if (!has('text_slug')) {
    db.execSync(`ALTER TABLE tasks ADD COLUMN text_slug TEXT`);
  }

  db.execSync(`CREATE INDEX IF NOT EXISTS idx_tasks_day_key ON tasks(day_key)`);
  db.execSync(`CREATE INDEX IF NOT EXISTS idx_tasks_completed_at ON tasks(completed_at)`);

  db.execSync(`
    CREATE TABLE IF NOT EXISTS task_reminders(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      day_key INTEGER NOT NULL,
      hour INTEGER NOT NULL,
      minute INTEGER NOT NULL,
      notification_id TEXT
    );
  `);
  db.execSync(`CREATE INDEX IF NOT EXISTS idx_task_reminders_task_id ON task_reminders(task_id)`);

  // Keep verse citations out of the Sanskrit text used by text-to-speech.
  // Existing installs need this too (the bundled asset is only copied on
  // first launch), but it reads every shloka, so it runs once per database
  // and is recorded in schema_migrations.
  const CITATION_CLEANUP = 'strip_verse_citations_v1';
  const done = db.getFirstSync(
    `SELECT 1 FROM schema_migrations WHERE name = ?`,
    [CITATION_CLEANUP]
  );
  if (done) return;

  const shlokas = db.getAllSync(
    `SELECT id, chapter_number, verse_number, text FROM shlokas`
  ) as { id: number; chapter_number: number; verse_number: number; text: string }[];
  for (const shloka of shlokas) {
    const suffix = `${shloka.chapter_number}.${shloka.verse_number}`;
    const text = shloka.text || '';
    const trailingWhitespace = text.match(/\s*$/)?.[0] ?? '';
    const core = text.slice(0, text.length - trailingWhitespace.length);
    let cleanedCore = core;
    if (core.endsWith(`${suffix}।।`)) {
      cleanedCore = core.slice(0, -(`${suffix}।।`.length));
    } else if (core.endsWith(`${suffix}।`)) {
      cleanedCore = core.slice(0, -(`${suffix}।`.length));
    }
    const cleaned = cleanedCore + trailingWhitespace;
    if (cleaned !== text) {
      db.runSync(`UPDATE shlokas SET text = ? WHERE id = ?`, [cleaned, shloka.id]);
    }
  }
  db.runSync(
    `INSERT OR IGNORE INTO schema_migrations(name, applied_at) VALUES (?, ?)`,
    [CITATION_CLEANUP, Date.now()]
  );
}

async function onInit(db: any) {
  // Always store the latest provider DB handle to avoid stale/closed references.
  setDb(db);

  // Use global flag to prevent multiple initializations
  if (globalDbInitialized) {
    // console.log('DB already initialized globally, skipping...');
    setDbReady(true);
    setTimeout(() => {
      useKriya.getState().init();
    }, 0);
    return;
  }

  globalDbInitialized = true;
  // console.log('Initializing DB for the first time...');

  try {
    await runMigrationsSafe(db);

    db.getAllSync(
      `SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`
    ) as { name: string }[];
    // console.log('SQLite tables:', tables.map(t => t.name).join(', '));

    // const row = db.getFirstSync<{ c: number }>(`SELECT COUNT(*) AS c FROM shlokas`);
    // console.log('Shlokas count:', row?.c ?? 0);

    setDbReady(true);

    // Use setTimeout to prevent potential state update conflicts
    setTimeout(() => {
      useKriya.getState().init();
    }, 0);

    // Refresh downloaded library texts if a corrected version is on R2.
    // Background, best-effort; never blocks startup.
    setTimeout(() => {
      updateInstalledTexts().then(updated => {
        if (updated) useKriya.getState().bumpLibraryVersion();
      });
    }, 5000);
  } catch {
    // console.warn('DB migrate/init failed:', e);
    setDbReady(false);
    globalDbInitialized = false; // Reset on error
    // Without this the home screen would wait on `ready` forever.
    useStartupStatus.getState().markFailed();
  }
}

// SQLiteProvider reports open failures during render; defer the state
// update so we never set state while React is rendering another component.
function onDbError() {
  setTimeout(() => useStartupStatus.getState().markFailed(), 0);
}

export default function Root() {
  const failed = useStartupStatus((s) => s.failed);
  const attempt = useStartupStatus((s) => s.attempt);
  const retry = useStartupStatus((s) => s.retry);
  // The DB copy re-runs on each retry; we're booted once it has finished
  // for the current attempt.
  const [bootedAttempt, setBootedAttempt] = useState(-1);
  const booted = bootedAttempt === attempt;

  useEffect(() => {
    if (Platform.OS === 'android') {
      NavigationBar.setStyle('auto');
    }
    // Root view shows through whenever nothing is drawn; match the splash
    // instead of the default white.
    SystemUI.setBackgroundColorAsync(SPLASH_BACKGROUND).catch(() => {});
    const splashTimeout = setTimeout(hideSplash, SPLASH_MAX_MS);
    return () => clearTimeout(splashTimeout);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await ensureDatabasePresent(DB_NAME, DB_ASSET, { forceReplace: false });
      } catch {
        // console.warn('ensureDatabasePresent failed:', e);
      } finally {
        if (!cancelled) setBootedAttempt(attempt);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Show the error right away rather than holding the splash.
  useEffect(() => {
    if (failed) hideSplash();
  }, [failed]);

  if (failed) {
    return <StartupScreen state="failed" onRetry={retry} />;
  }

  if (!booted) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <PressablesConfig
        animationType="timing"
        animationConfig={PRESS_ANIMATION}
        config={PRESS_CONFIG}
        defaultProps={PRESS_DEFAULT_PROPS}
      >
      <SafeAreaProvider>
      <SQLiteProvider key={attempt} databaseName={DB_NAME} onInit={onInit} onError={onDbError}>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" options={{animation:'fade'}}/>
          <Stack.Screen name="onboarding/index" options={{ headerShown: false, animation:'fade' }} />
          <Stack.Screen name="add" options={{  animation:'fade',  animationDuration:100 }} />
          <Stack.Screen name="calendar" options={{ animation:'fade', animationDuration:180 }} />
          <Stack.Screen name="history" options={{animation:'fade', animationDuration:200	}}/>
          <Stack.Screen name="read" options={{animation:"slide_from_bottom", animationDuration:100}} />
          <Stack.Screen name="shloka/[id]" options={{animation:'fade', animationDuration:100}}/>
          <Stack.Screen name="bookmarks" options={{animation:'fade',animationDuration:200}}/>
          <Stack.Screen name="task/[id]" options={{animation:'fade', animationDuration:100}} />
          <Stack.Screen name="focus" options={{ title: 'Focus Mode' , animation:'fade',animationDuration:100}} />
          <Stack.Screen name="scriptures" options={{ animation: 'none', animationDuration: 220 }} />
          <Stack.Screen name="share2" options={{animation:'slide_from_bottom', animationDuration:200}}/>
        </Stack>
      </SQLiteProvider>
      <AppToastHost />
    </SafeAreaProvider>
      </PressablesConfig>
    </GestureHandlerRootView>
  );
}
