// lib/texts.ts
// One sync API over every readable text: the bundled Bhagavad Gita (SQLite
// `shlokas` table) and library texts downloaded from R2 (texts/<slug>.json).
//
// Library texts are written into the same SQLite DB on download, so every
// screen (home card, detail, reader, share, bookmarks) reads them synchronously
// exactly like the Gita, and they keep working offline.

import { getDb, onDbChange } from './db';
import { isDbReady } from './dbReady';
import { PUBLIC_ASSET_BASE_URL } from './publicAssetBaseUrl';
import {
  getChapterCounts,
  getShlokaAt,
  getTotalShlokas,
  searchShlokasLike,
  getVersesForChapter,
  type ShlokaRow,
} from './shloka';

export const GITA = 'gita';
export type TextSlug = string;

export type TextMeta = {
  slug: TextSlug;
  title: string;    // "Bhagavad Gita"
  subtitle: string; // "Krishna & Arjuna"
  file?: string;    // R2 file under texts/ (library texts only)
};

/** Texts the app knows about. Library entries are downloaded on demand. */
export const TEXTS: TextMeta[] = [
  { slug: GITA, title: 'Bhagavad Gita', subtitle: 'Krishna & Arjuna' },
  { slug: 'kathopanisad', title: 'Katha Upanishad', subtitle: 'Yama & Nachiketa', file: 'kathopanisad.json' },
  { slug: 'astavakragita', title: 'Ashtavakra Gita', subtitle: 'Janaka & Ashtavakra', file: 'astavakragita.json' },
];

export function getTextMeta(slug: TextSlug): TextMeta {
  return TEXTS.find(t => t.slug === slug) ?? TEXTS[0];
}

export function isKnownText(slug: string | undefined | null): slug is TextSlug {
  return !!slug && TEXTS.some(t => t.slug === slug);
}

/** A verse ready for any screen. Library verses fill the Gita-only fields with null. */
export type TextVerse = ShlokaRow & { label: string };

export type TextSection = {
  id: string;     // "2" (Gita chapter) or "1.2" (Katha adhyaya.valli)
  short: string;  // shown in the reader's left column
  title: string;  // "Adhyaya 1 · Valli 2"
  n: number;      // verse count
  start: number;  // global 0-based index of its first verse
};

export type TextListVerse = {
  index: number;
  verse: number;
  short: string;  // "2.47" style reference
  shloka: string;
  translation: string;
};

// ---------------------------------------------------------------------------
// Storage

let tablesReady = false;
function ensureTables() {
  if (tablesReady) return;
  getDb().execSync(`
    CREATE TABLE IF NOT EXISTS library_texts(
      slug TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      version INTEGER NOT NULL,
      sections TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS library_verses(
      slug TEXT NOT NULL,
      idx INTEGER NOT NULL,
      section TEXT NOT NULL,
      verse INTEGER NOT NULL,
      label TEXT NOT NULL,
      shloka TEXT NOT NULL,
      translation TEXT NOT NULL,
      PRIMARY KEY (slug, idx)
    );
    CREATE INDEX IF NOT EXISTS idx_library_verses_slug_section
      ON library_verses(slug, section, idx);
  `);
  tablesReady = true;
}

type LibraryFile = {
  slug: string;
  title: string;
  version: number;
  sections: { id: string; short: string; title: string; n: number }[];
  verses: { section: string; verse: number; label: string; shloka: string; translation: string }[];
};

function isLibraryFile(x: unknown, slug: string): x is LibraryFile {
  const d = x as LibraryFile;
  return !!d && d.slug === slug && typeof d.version === 'number'
    && Array.isArray(d.sections) && Array.isArray(d.verses) && d.verses.length > 0
    && d.verses.every(v => typeof v.shloka === 'string' && typeof v.label === 'string');
}

// Per-text caches; cleared when a text is (re)downloaded or DB is reopened.
const sectionCache = new Map<TextSlug, TextSection[]>();
const totalCache = new Map<TextSlug, number>();
const inFlightDownloads = new Map<TextSlug, Promise<void>>();
let cachedGitaDefaultSections: TextSection[] | null = null;
let cachedGitaNamedSections: { names: string[]; sections: TextSection[] } | null = null;

onDbChange(() => {
  tablesReady = false;
  sectionCache.clear();
  totalCache.clear();
  cachedGitaDefaultSections = null;
  cachedGitaNamedSections = null;
});

function clearCaches(slug: TextSlug) {
  sectionCache.delete(slug);
  totalCache.delete(slug);
}

export function isTextDownloaded(slug: TextSlug): boolean {
  if (slug === GITA) return true;
  return getTextTotal(slug) > 0;
}

function installedVersion(slug: TextSlug): number | null {
  if (!isDbReady()) return null;
  ensureTables();
  const r = getDb().getFirstSync<{ version: number }>(
    'SELECT version FROM library_texts WHERE slug = ?', [slug]
  );
  return r?.version ?? null;
}

/** Download a library text from R2 and store it. Replaces any older copy. */
export async function downloadText(slug: TextSlug): Promise<void> {
  const meta = getTextMeta(slug);
  if (slug === GITA || !meta.file) return;

  const existing = inFlightDownloads.get(slug);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(`${PUBLIC_ASSET_BASE_URL}/texts/${meta.file}`);
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}) for ${meta.title}.`);
    const parsed: unknown = await res.json();
    if (!isLibraryFile(parsed, slug)) throw new Error(`${meta.title} file is not valid.`);

    // Verses are stored in section order so idx is the global reading order.
    const order = new Map(parsed.sections.map((s, i) => [s.id, i]));
    const verses = [...parsed.verses].sort(
      (a, b) => (order.get(a.section) ?? 0) - (order.get(b.section) ?? 0) || a.verse - b.verse
    );

    ensureTables();
    const db = getDb();
    db.withTransactionSync(() => {
      db.runSync('DELETE FROM library_verses WHERE slug = ?', [slug]);
      const stmt = db.prepareSync(
        `INSERT INTO library_verses(slug, idx, section, verse, label, shloka, translation)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      try {
        for (let idx = 0; idx < verses.length; idx++) {
          const v = verses[idx];
          stmt.executeSync([slug, idx, v.section, v.verse, v.label, v.shloka, v.translation ?? '']);
        }
      } finally {
        stmt.finalizeSync();
      }
      db.runSync(
        `INSERT OR REPLACE INTO library_texts(slug, title, version, sections) VALUES (?, ?, ?, ?)`,
        [slug, parsed.title, parsed.version, JSON.stringify(parsed.sections)]
      );
    });
    clearCaches(slug);
  })();

  inFlightDownloads.set(slug, promise);
  try {
    await promise;
  } finally {
    inFlightDownloads.delete(slug);
  }
}

/**
 * Refetch installed library texts whose version on R2 (texts/index.json) is
 * newer. Background and best-effort: any failure keeps the installed copy.
 * Returns true when something was updated.
 */
export async function updateInstalledTexts(): Promise<boolean> {
  if (!isDbReady()) return false;
  try {
    ensureTables();
    // Skip network fetch completely when no library texts are installed.
    const anyInstalled = getDb().getFirstSync<{ x: number }>('SELECT 1 AS x FROM library_texts LIMIT 1');
    if (!anyInstalled) return false;

    const res = await fetch(`${PUBLIC_ASSET_BASE_URL}/texts/index.json`);
    if (!res.ok) return false;
    const manifest = (await res.json()) as { texts?: { slug: string; version: number }[] };
    let updated = false;
    for (const t of manifest.texts ?? []) {
      const have = installedVersion(t.slug);
      if (have !== null && typeof t.version === 'number' && t.version > have && isKnownText(t.slug)) {
        await downloadText(t.slug);
        updated = true;
      }
    }
    return updated;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Reading

export function getTextTotal(slug: TextSlug): number {
  if (!isDbReady()) return 0;
  if (slug === GITA) return getTotalShlokas();
  const cached = totalCache.get(slug);
  if (cached !== undefined) return cached;
  ensureTables();
  const r = getDb().getFirstSync<{ c: number }>(
    'SELECT COUNT(*) AS c FROM library_verses WHERE slug = ?', [slug]
  );
  const total = r?.c ?? 0;
  if (total > 0) totalCache.set(slug, total);
  return total;
}

type LibraryRow = { idx: number; section: string; verse: number; label: string; shloka: string; translation: string };

function libraryRowToVerse(r: LibraryRow, sectionNumber: number): TextVerse {
  return {
    chapter_number: sectionNumber,
    verse_number: r.verse,
    text: r.shloka,
    transliteration: null,
    word_meanings: null,
    description: null,
    translation_2: r.translation || null,
    commentary: null,
    label: r.label,
  };
}

/** The Nth verse (0-based, reading order) of a text. */
export function getTextVerseAt(slug: TextSlug, index: number): TextVerse | null {
  if (!isDbReady() || index < 0) return null;
  if (slug === GITA) {
    const row = getShlokaAt(index);
    return row ? { ...row, label: `Adhyaya ${row.chapter_number}, Shloka ${row.verse_number}` } : null;
  }
  ensureTables();
  const r = getDb().getFirstSync<LibraryRow>(
    'SELECT idx, section, verse, label, shloka, translation FROM library_verses WHERE slug = ? AND idx = ?',
    [slug, index]
  );
  if (!r) return null;
  const sectionNumber = getTextSections(slug).findIndex(s => s.id === r.section) + 1;
  return libraryRowToVerse(r, sectionNumber);
}

/** Sections (Gita chapters, Katha vallis…) in reading order, with start indices. */
export function getTextSections(slug: TextSlug, gitaChapterNames: string[] = []): TextSection[] {
  if (!isDbReady()) return [];

  if (slug === GITA) {
    if (gitaChapterNames.length === 0 && cachedGitaDefaultSections) {
      return cachedGitaDefaultSections;
    }
    if (gitaChapterNames.length > 0 && cachedGitaNamedSections?.names === gitaChapterNames) {
      return cachedGitaNamedSections.sections;
    }

    let start = 0;
    const out = getChapterCounts().map(c => {
      const s = {
        id: String(c.chapter),
        short: String(c.chapter),
        title: `Chapter ${c.chapter}${gitaChapterNames[c.chapter - 1] ? ` · ${gitaChapterNames[c.chapter - 1]}` : ''}`,
        n: c.verses,
        start,
      };
      start += c.verses;
      return s;
    });
    if (out.length > 0) {
      if (gitaChapterNames.length === 0) {
        cachedGitaDefaultSections = out;
      } else {
        cachedGitaNamedSections = { names: gitaChapterNames, sections: out };
      }
    }
    return out;
  }

  const cached = sectionCache.get(slug);
  if (cached) return cached;

  let start = 0;
  ensureTables();
  const r = getDb().getFirstSync<{ sections: string }>(
    'SELECT sections FROM library_texts WHERE slug = ?', [slug]
  );
  let raw: { id: string; short: string; title: string; n: number }[] = [];
  try {
    raw = r ? JSON.parse(r.sections) : [];
  } catch {
    raw = [];
  }
  const out = raw.map(s => {
    const sec = { ...s, start };
    start += s.n;
    return sec;
  });
  if (out.length) sectionCache.set(slug, out);
  return out;
}

/** Which section/verse a global index falls in. */
export function locateIndex(sections: TextSection[], index: number): { section: TextSection; verse: number } | null {
  for (const s of sections) {
    if (index < s.start + s.n) return { section: s, verse: index - s.start + 1 };
  }
  return null;
}

export function getSectionVerses(slug: TextSlug, section: TextSection): TextListVerse[] {
  if (!isDbReady()) return [];
  if (slug === GITA) {
    return getVersesForChapter(Number(section.id)).map(v => ({
      index: section.start + v.verse_number - 1,
      verse: v.verse_number,
      short: `${section.id}.${v.verse_number}`,
      shloka: v.text,
      translation: v.translation_2 ?? v.description ?? '',
    }));
  }
  ensureTables();
  return getDb().getAllSync<LibraryRow>(
    `SELECT idx, section, verse, label, shloka, translation FROM library_verses
     WHERE slug = ? AND section = ? ORDER BY idx ASC`,
    [slug, section.id]
  ).map(r => ({
    index: r.idx,
    verse: r.verse,
    short: `${r.section}.${r.verse}`,
    shloka: r.shloka,
    translation: r.translation,
  }));
}

/** LIKE search across Sanskrit + translation, max 100 results. */
export function searchText(slug: TextSlug, query: string): TextListVerse[] {
  if (!isDbReady()) return [];
  if (slug === GITA) {
    const sections = getTextSections(GITA);
    const startOf = new Map(sections.map(s => [s.id, s.start]));
    return searchShlokasLike(query).map(r => ({
      index: (startOf.get(String(r.chapter_number)) ?? 0) + r.verse_number - 1,
      verse: r.verse_number,
      short: `${r.chapter_number}.${r.verse_number}`,
      shloka: r.text,
      translation: r.translation_2 ?? r.description ?? '',
    }));
  }
  ensureTables();
  const q = `%${query}%`;
  return getDb().getAllSync<LibraryRow>(
    `SELECT idx, section, verse, label, shloka, translation FROM library_verses
     WHERE slug = ? AND (shloka LIKE ? OR translation LIKE ?)
     ORDER BY idx ASC LIMIT 100`,
    [slug, q, q]
  ).map(r => ({
    index: r.idx,
    verse: r.verse,
    short: `${r.section}.${r.verse}`,
    shloka: r.shloka,
    translation: r.translation,
  }));
}
