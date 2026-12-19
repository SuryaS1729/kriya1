// lib/db.ts
import type { SQLiteDatabase } from 'expo-sqlite';

// --- For non-React modules (store/helpers) ---
let _db: SQLiteDatabase | null = null;
const dbChangeListeners = new Set<() => void>();

export function onDbChange(listener: () => void) {
  dbChangeListeners.add(listener);
}

export function setDb(db: SQLiteDatabase) {
  const changed = _db !== db;
  _db = db;
  if (changed) {
    dbChangeListeners.forEach((fn) => fn());
  }
}

export function getDb(): SQLiteDatabase {
  if (!_db) {
    throw new Error('SQLite DB not set yet. Ensure setDb(db) is called in _layout onInit AFTER copying the asset.');
  }
  return _db;
}
