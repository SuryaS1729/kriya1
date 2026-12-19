// lib/shloka.ts
import { getDb, onDbChange } from './db';
import { isDbReady } from './dbReady';

const TABLE = 'shlokas';

export type ShlokaRow = {
  chapter_number: number;
  verse_number: number;
  text: string;               // Sanskrit
  transliteration: string | null;
  word_meanings: string | null;
  description: string | null; // short description / summary
  translation_2: string | null; // English translation
  commentary: string | null;
};

let cachedTotalShlokas: number | null = null;
let cachedChapterCounts: { chapter: number; verses: number }[] | null = null;

onDbChange(() => {
  cachedTotalShlokas = null;
  cachedChapterCounts = null;
});

/** Best available English translation (Indian-language content lives in R2 JSON via translationService, never SQLite). */
export function getTranslationForLanguage(
  row: ShlokaRow,
  _language?: string
): string | null {
  return row.translation_2 ?? row.description;
}

/** English commentary (Indian-language content lives in R2 JSON via translationService, never SQLite). */
export function getCommentaryForLanguage(
  row: ShlokaRow,
  _language?: string
): string | null {
  return row.commentary;
}

/** Total shlokas (0 if DB not ready). Cached since the bundled Gita table is static. */
export function getTotalShlokas(): number {
  if (!isDbReady()) return 0;
  if (cachedTotalShlokas !== null) return cachedTotalShlokas;
  const db = getDb();
  const row = db.getFirstSync<{ c: number }>(`SELECT COUNT(*) AS c FROM ${TABLE}`) as { c: number } | null;
  const count = row?.c ?? 0;
  if (count > 0) cachedTotalShlokas = count;
  return count;
}

/** Get the Nth shloka in canonical order (0-based). */
export function getShlokaAt(index: number): ShlokaRow | null {
  if (!isDbReady()) return null;
  const db = getDb();
  return db.getFirstSync(
    `
    SELECT
      chapter_number,
      verse_number,
      text,
      transliteration,
      word_meanings,
      description,
      translation_2,
      commentary
    FROM ${TABLE}
    ORDER BY chapter_number ASC, verse_number ASC
    LIMIT 1 OFFSET ?
    `,
    [index]
  ) as ShlokaRow | null;
}

/** Prev/next indices around a given index. */
export function getPrevNextIndices(index: number, total: number) {
  return {
    prevIndex: index > 0 ? index - 1 : null,
    nextIndex: index + 1 < total ? index + 1 : null,
  };
}

/** Chapter counts for the reader (cached since the bundled Gita table is static). */
export function getChapterCounts(): { chapter: number; verses: number }[] {
  if (!isDbReady()) return [];
  if (cachedChapterCounts !== null) return cachedChapterCounts;
  const db = getDb();
  const rows = db.getAllSync<{ chapter: number; verses: number }>(
    `
    SELECT chapter_number AS chapter, COUNT(*) AS verses
    FROM ${TABLE}
    GROUP BY chapter_number
    ORDER BY chapter_number ASC
    `
  );
  if (rows.length > 0) cachedChapterCounts = rows;
  return rows;
}

/** Verses for a chapter (no id column). */
export function getVersesForChapter(chapter: number): {
  verse_number: number; text: string; translation_2: string | null; description: string | null;
}[] {
  if (!isDbReady()) return [];
  const db = getDb();
  return db.getAllSync(
    `
    SELECT verse_number, text, translation_2, description
    FROM ${TABLE}
    WHERE chapter_number = ?
    ORDER BY verse_number ASC
    `,
    [chapter]
  ) as {
    verse_number: number; text: string; translation_2: string | null; description: string | null;
  }[];
}

/** Simple LIKE search across Sanskrit + translation (no id). */
export function searchShlokasLike(query: string): {
  chapter_number: number; verse_number: number; text: string; translation_2: string | null; description: string | null;
}[] {
  if (!isDbReady()) return [];
  const db = getDb();
  const q = `%${query}%`;
  return db.getAllSync(
    `
    SELECT chapter_number, verse_number, text, translation_2, description
    FROM ${TABLE}
    WHERE text LIKE ? OR translation_2 LIKE ? OR description LIKE ?
    ORDER BY chapter_number ASC, verse_number ASC
    LIMIT 100
    `,
    [q, q, q]
  ) as {
    chapter_number: number; verse_number: number; text: string; translation_2: string | null; description: string | null;
  }[];
}
