import { getDb } from './db';
import { isDbReady } from './dbReady';

function startOfDayMs(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export type Progress = {
  day_key: number;      // midnight (ms)
  base_index: number;   // starting index for that day
  day_start_ms: number; // same as day_key
};

// count tasks completed in [start, end)
function countCompletedBetween(startMs: number, endMs: number): number {
  const db = getDb();
  const row = db.getFirstSync<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM tasks
     WHERE completed = 1
       AND completed_at IS NOT NULL
       AND completed_at >= ?
       AND completed_at < ?`,
    [startMs, endMs]
  );
  return row?.c ?? 0;
}

/**
 * LEGACY (pre count-based progress). Only used once, by ensureShlokaOffset,
 * to read the position a user had reached under the old per-day snapshots.
 *
 * Ensure a row for *today*. If missing:
 *  - If no previous day exists: start at 0 (→ 1.1)
 *  - Else carry forward: prev_base + tasks_completed_yesterday
 */
function ensureProgressForToday(totalShlokas: number): Progress {
  if (!isDbReady()) {
    const today = startOfDayMs();
    return { day_key: today, base_index: 0, day_start_ms: today };
  }

  const db = getDb();
  const today = startOfDayMs();

  // Already set for today?
  const existing = db.getFirstSync<Progress>(
    `SELECT day_key, base_index, day_start_ms
     FROM kriya_progress
     WHERE day_key = ?
     LIMIT 1`,
    [today]
  );
  if (existing) return existing;

  // Find most recent previous progress (if any)
  const prev = db.getFirstSync<Progress>(
    `SELECT day_key, base_index, day_start_ms
     FROM kriya_progress
     WHERE day_key < ?
     ORDER BY day_key DESC
     LIMIT 1`,
    [today]
  );

  let base = 0; // default first-ever → 1.1
  if (prev && totalShlokas > 0) {
    const completedYesterday = countCompletedBetween(prev.day_start_ms, today);
    base = (prev.base_index + completedYesterday) % totalShlokas;
  }

  db.runSync(
    `INSERT INTO kriya_progress(day_key, base_index, day_start_ms)
     VALUES (?, ?, ?)`,
    [today, base, today]
  );

  return { day_key: today, base_index: base, day_start_ms: today };
}

/**
 * Shloka progress is count-based: index = (completed tasks + offset) % total.
 * Checking or unchecking any task, on any day, moves the shloka by exactly one.
 *
 * `offset` is computed once, when this version first runs, so the verse a user
 * had reached under the old per-day snapshots does not jump on update. It is 0
 * for fresh installs and for anyone whose snapshots matched their real count.
 */
let cachedOffset: number | null = null;

function countAllCompleted(): number {
  const db = getDb();
  const row = db.getFirstSync<{ c: number }>(
    'SELECT COUNT(*) AS c FROM tasks WHERE completed = 1'
  );
  return row?.c ?? 0;
}

function mod(n: number, m: number) {
  return ((n % m) + m) % m;
}

function ensureShlokaOffset(totalShlokas: number): number {
  if (cachedOffset !== null) return cachedOffset;
  const db = getDb();
  db.execSync(`
    CREATE TABLE IF NOT EXISTS kriya_shloka_offset(
      id INTEGER PRIMARY KEY CHECK (id = 1),
      offset INTEGER NOT NULL
    );
  `);
  const existing = db.getFirstSync<{ offset: number }>(
    'SELECT offset FROM kriya_shloka_offset WHERE id = 1'
  );
  if (existing) {
    cachedOffset = existing.offset;
    return cachedOffset;
  }

  // One-time migration: preserve the legacy position.
  const prog = ensureProgressForToday(totalShlokas);
  const legacyIndex = mod(prog.base_index + countCompletedSince(prog.day_start_ms), totalShlokas);
  const offset = mod(legacyIndex - countAllCompleted(), totalShlokas);
  db.runSync('INSERT INTO kriya_shloka_offset(id, offset) VALUES (1, ?)', [offset]);
  cachedOffset = offset;
  return offset;
}

/** Current shloka index (0-based) for the reader. Throws on DB errors. */
export function currentShlokaIndex(totalShlokas: number): number {
  if (!isDbReady() || totalShlokas <= 0) return 0;
  const offset = ensureShlokaOffset(totalShlokas);
  return mod(countAllCompleted() + offset, totalShlokas);
}

/** LEGACY: completions since a timestamp; only used by the one-time migration. */
function countCompletedSince(sinceMs: number): number {
  if (!isDbReady()) return 0;
  const db = getDb();
  const row = db.getFirstSync<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM tasks
     WHERE completed = 1
       AND completed_at IS NOT NULL
       AND completed_at >= ?`,
    [sinceMs]
  );
  return row?.c ?? 0;
}
