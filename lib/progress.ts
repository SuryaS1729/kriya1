import { getDb, onDbChange } from './db';
import { isDbReady } from './dbReady';
import { startOfDayMs } from './date';

type Progress = {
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
let linkTablesReady = false;
let cachedLinked: string | null = null;
const GITA_SLUG = 'gita';

onDbChange(() => {
  cachedOffset = null;
  linkTablesReady = false;
  cachedLinked = null;
});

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
  const offset = mod(legacyIndex - countCompletedFor(GITA_SLUG), totalShlokas);
  db.runSync('INSERT INTO kriya_shloka_offset(id, offset) VALUES (1, ?)', [offset]);
  cachedOffset = offset;
  return offset;
}

/** Current Gita shloka index (0-based). Throws on DB errors. */
export function currentShlokaIndex(totalShlokas: number): number {
  if (!isDbReady() || totalShlokas <= 0) return 0;
  const offset = ensureShlokaOffset(totalShlokas);
  return mod(countCompletedFor(GITA_SLUG) + offset, totalShlokas);
}

/** Completed tasks that count toward a text (NULL text_slug = the Gita). */
function countCompletedFor(slug: string): number {
  const db = getDb();
  const row = slug === GITA_SLUG
    ? db.getFirstSync<{ c: number }>(
        `SELECT COUNT(*) AS c FROM tasks WHERE completed = 1 AND (text_slug IS NULL OR text_slug = 'gita')`
      )
    : db.getFirstSync<{ c: number }>(
        `SELECT COUNT(*) AS c FROM tasks WHERE completed = 1 AND text_slug = ?`,
        [slug]
      );
  return row?.c ?? 0;
}

// ---------------------------------------------------------------------------
// Linked text (one text at a time moves with tasks; each keeps its place).
//
// Every completed task records the text that was linked when it was checked
// (tasks.text_slug; NULL = Gita). A text's index is
//     (tasks completed for that text + its offset) % total
// so checking a task moves the linked text forward, and unchecking a task
// moves back only the text that task was completed for. Switching texts just
// changes where new completions go; every text naturally stays where it is.
// The Gita's offset is kriya_shloka_offset (unchanged for existing users);
// other texts' offsets are kriya_text_progress.offset (0 = start at verse 1).

function ensureLinkTables() {
  if (linkTablesReady) return;
  getDb().execSync(`
    CREATE TABLE IF NOT EXISTS kriya_linked_text(
      id INTEGER PRIMARY KEY CHECK (id = 1),
      slug TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS kriya_text_progress(
      slug TEXT PRIMARY KEY,
      offset INTEGER NOT NULL DEFAULT 0,
      saved_index INTEGER NOT NULL DEFAULT 0
    );
  `);
  linkTablesReady = true;
}

/** Slug of the text tasks currently move through ('gita' by default). */
export function getLinkedText(): string {
  if (cachedLinked !== null) return cachedLinked;
  if (!isDbReady()) return GITA_SLUG;
  ensureLinkTables();
  const r = getDb().getFirstSync<{ slug: string }>('SELECT slug FROM kriya_linked_text WHERE id = 1');
  cachedLinked = r?.slug ?? GITA_SLUG;
  return cachedLinked;
}

function textOffset(slug: string): number {
  const r = getDb().getFirstSync<{ offset: number }>(
    'SELECT offset FROM kriya_text_progress WHERE slug = ?', [slug]
  );
  return r?.offset ?? 0;
}

/** Current 0-based index of any text, linked or not. */
export function textIndex(slug: string, total: number): number {
  if (!isDbReady() || total <= 0) return 0;
  if (slug === GITA_SLUG) return currentShlokaIndex(total);
  ensureLinkTables();
  return mod(countCompletedFor(slug) + textOffset(slug), total);
}

/** Link a different text to tasks. Positions don't move; new completions go to it. */
export function setLinkedText(slug: string, totalOf: (slug: string) => number): void {
  if (!isDbReady() || getLinkedText() === slug) return;
  if (totalOf(slug) <= 0) throw new Error(`Text ${slug} is not available`);
  ensureLinkTables();
  getDb().runSync(
    `INSERT INTO kriya_linked_text(id, slug) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET slug = excluded.slug`,
    [slug]
  );
  cachedLinked = slug;
}

/**
 * One-time move from the first library build (where every text counted all
 * completed tasks, and switching froze/resumed positions) to per-text counts.
 * Every task completed before this has text_slug NULL, i.e. counts for the
 * Gita, so offsets are rewritten to keep each text exactly where it is now.
 * A no-op for anyone who never switched texts (every released install).
 */
export function migrateToPerTextCounts(totalOf: (slug: string) => number): void {
  if (!isDbReady()) return;
  const db = getDb();
  ensureLinkTables();
  db.execSync(`CREATE TABLE IF NOT EXISTS kriya_per_text_counts(id INTEGER PRIMARY KEY CHECK (id = 1))`);
  if (db.getFirstSync('SELECT 1 FROM kriya_per_text_counts WHERE id = 1')) return;

  const rows = db.getAllSync<{ slug: string; offset: number; saved_index: number }>(
    'SELECT slug, offset, saved_index FROM kriya_text_progress'
  );
  db.withTransactionSync(() => {
    if (rows.length > 0) {
      const linked = getLinkedText();
      const all = countAllCompleted();
      const gitaTotal = totalOf(GITA_SLUG);
      const gitaOffset = gitaTotal > 0 ? ensureShlokaOffset(gitaTotal) : 0;
      // Position each text had under the old rules.
      const oldIndex = (slug: string, total: number) => {
        if (slug === linked) {
          const off = slug === GITA_SLUG ? gitaOffset : (rows.find(r => r.slug === slug)?.offset ?? 0);
          return mod(all + off, total);
        }
        return Math.min(Math.max(0, rows.find(r => r.slug === slug)?.saved_index ?? 0), total - 1);
      };
      const slugs = new Set([GITA_SLUG, linked, ...rows.map(r => r.slug)]);
      for (const slug of slugs) {
        const total = totalOf(slug);
        if (total <= 0) continue;
        const keep = oldIndex(slug, total);
        if (slug === GITA_SLUG) {
          // All existing completions count for the Gita now.
          const off = mod(keep - all, total);
          db.runSync('UPDATE kriya_shloka_offset SET offset = ? WHERE id = 1', [off]);
          cachedOffset = off;
        } else {
          // No completions are attributed to library texts yet.
          db.runSync(
            `INSERT INTO kriya_text_progress(slug, offset, saved_index) VALUES (?, ?, 0)
             ON CONFLICT(slug) DO UPDATE SET offset = excluded.offset`,
            [slug, keep]
          );
        }
      }
    }
    db.runSync('INSERT INTO kriya_per_text_counts(id) VALUES (1)');
  });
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
