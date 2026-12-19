// lib/tts.ts
// Text-to-Speech backed by device file cache + Cloudflare R2 recordings.
// Downloads stream directly to disk and return local file:// URIs — no base64
// encode/decode round-trips and no per-play temp copies.

import * as FileSystem from 'expo-file-system/legacy';
import { PUBLIC_ASSET_BASE_URL } from './publicAssetBaseUrl';

// --------------- Voiceover (translation + commentary) per display language ---------------
// The shloka recitation is identical across languages; only this voiceover
// switches with the translate-button language. English (`en-IN-m4a`) is the
// default fallback — add a new folder here as you upload each language and
// the player picks it up automatically, falling back to English until then.
export type VoiceoverLanguage = 'en' | 'gu' | 'hi' | 'kn' | 'ml' | 'mr' | 'or' | 'ta' | 'te';

const VOICEOVER_FOLDERS: Record<VoiceoverLanguage, string> = {
  en: 'en-IN-m4a',
  hi: 'hi-IN-m4a',
  gu: 'gu-IN-m4a',
  kn: 'kn-IN-m4a',
  ml: 'ml-IN-m4a',
  mr: 'mr-IN-m4a',
  or: 'or-IN-m4a',
  ta: 'ta-IN-m4a',
  te: 'te-IN-m4a',
};

const CACHE_DIR = `${FileSystem.cacheDirectory}tts/`;
const MAX_CACHED_FILES = 80;
const EVICT_BATCH = 20;

let cacheDirReady = false;
const inFlightDownloads = new Map<string, Promise<string | null>>();

function getVoiceoverCachePath(lang: VoiceoverLanguage, chapter: number, verse: number): string {
  return `${CACHE_DIR}voiceover_${lang}_${chapter}_${verse}.m4a`;
}

async function ensureCacheDir(): Promise<void> {
  if (cacheDirReady) return;
  await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true }).catch(() => {});
  cacheDirReady = true;
}

async function pruneCacheIfNeeded(): Promise<void> {
  try {
    const names = await FileSystem.readDirectoryAsync(CACHE_DIR);
    const m4aFiles = names.filter((n) => n.endsWith('.m4a'));
    if (m4aFiles.length <= MAX_CACHED_FILES) return;

    const entries = await Promise.all(
      m4aFiles.map(async (name) => {
        const uri = `${CACHE_DIR}${name}`;
        const info = await FileSystem.getInfoAsync(uri);
        const mod = info.exists && 'modificationTime' in info ? (info.modificationTime ?? 0) : 0;
        return { uri, mod };
      })
    );
    entries.sort((a, b) => a.mod - b.mod);
    const toDelete = entries.slice(0, Math.max(EVICT_BATCH, entries.length - MAX_CACHED_FILES));
    await Promise.all(toDelete.map((e) => FileSystem.deleteAsync(e.uri, { idempotent: true }).catch(() => {})));
  } catch {
    // Best-effort cache pruning.
  }
}

async function getOrDownloadAudio(cachePath: string, folder: string, chapter: number, verse: number): Promise<string | null> {
  try {
    const info = await FileSystem.getInfoAsync(cachePath);
    if (info.exists && 'size' in info && info.size > 0) {
      if (__DEV__) console.log(`[TTS] Device cache hit: ${folder}/${chapter}_${verse}`);
      return cachePath;
    }
  } catch {
    // Fall through to download.
  }

  const existing = inFlightDownloads.get(cachePath);
  if (existing) return existing;

  const url = `${PUBLIC_ASSET_BASE_URL}/${folder}/${chapter}_${verse}.m4a`;
  const downloadPromise = (async (): Promise<string | null> => {
    const tmpPath = `${cachePath}.${Date.now()}.tmp`;
    try {
      await ensureCacheDir();
      const res = await FileSystem.downloadAsync(url, tmpPath);
      if (res.status !== 200) {
        await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
        return null;
      }
      await FileSystem.deleteAsync(cachePath, { idempotent: true }).catch(() => {});
      await FileSystem.moveAsync({ from: tmpPath, to: cachePath });
      if (__DEV__) console.log(`[TTS] R2 hit: ${folder}/${chapter}_${verse}`);
      void pruneCacheIfNeeded();
      return cachePath;
    } catch (err) {
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
      if (__DEV__) console.warn('[TTS] R2 fetch failed:', err);
      return null;
    }
  })();

  inFlightDownloads.set(cachePath, downloadPromise);
  try {
    return await downloadPromise;
  } finally {
    inFlightDownloads.delete(cachePath);
  }
}

// --------------- Public API ---------------

/**
 * Load the translation/commentary voiceover for a display language.
 *
 * Tries the language's own R2 folder first, then falls back to the English
 * recording (`en-IN-m4a`) so playback keeps working until you upload audio
 * for that language. Returns the local file URI plus which language actually played.
 */
export async function voiceoverAudio(
  displayLang: VoiceoverLanguage,
  chapter: number,
  verse: number
): Promise<{ uri: string; lang: VoiceoverLanguage } | null> {
  const attempts: VoiceoverLanguage[] =
    displayLang === 'en' ? ['en'] : [displayLang, 'en'];

  for (const lang of attempts) {
    const cachePath = getVoiceoverCachePath(lang, chapter, verse);
    const uri = await getOrDownloadAudio(cachePath, VOICEOVER_FOLDERS[lang], chapter, verse);
    if (uri) {
      return { uri, lang };
    }
  }

  if (__DEV__) {
    console.warn(`[TTS] Missing voiceover in R2: ${displayLang}/${chapter}_${verse} (English fallback also missing)`);
  }
  return null;
}

// --------------- Shloka recitation (authentic Sanskrit only) ---------------

const RECITATION_FOLDER = 'authentic_sanskrit_m4a';

function getRecitationCachePath(chapter: number, verse: number): string {
  return `${CACHE_DIR}recitation_sanskrit_${chapter}_${verse}.m4a`;
}

/**
 * Load the authentic Sanskrit shloka recitation audio from R2, with device caching.
 * Returns a local file:// URI ready for direct playback.
 */
export async function shlokaRecitation(
  chapter: number,
  verse: number
): Promise<string | null> {
  const cachePath = getRecitationCachePath(chapter, verse);
  const uri = await getOrDownloadAudio(cachePath, RECITATION_FOLDER, chapter, verse);
  if (!uri && __DEV__) {
    console.warn(`[TTS] Missing recitation in R2: sanskrit/${chapter}_${verse}`);
  }
  return uri;
}
