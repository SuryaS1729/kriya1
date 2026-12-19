import { File, Paths } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Asset } from 'expo-asset';

type EnsureOpts = { forceReplace?: boolean };

/**
 * Fast synchronous check for returning launches so SQLiteProvider can mount
 * on frame 0 without waiting for an async FS round-trip.
 */
export function isDatabasePresentSync(dbName: string): boolean {
  try {
    const file = new File(Paths.document, 'SQLite', dbName);
    return file.exists && file.size > 0;
  } catch {
    return false;
  }
}

export async function ensureDatabasePresent(
  dbName: string,
  assetModule: number,       // e.g. require('../assets/db/gita.db')
  opts: EnsureOpts = {}
) {
  if (!opts.forceReplace && isDatabasePresentSync(dbName)) {
    return;
  }

  const sqliteDir = `${FileSystem.documentDirectory}SQLite`;
  const dest = `${sqliteDir}/${dbName}`;

  if (opts.forceReplace) {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  } else {
    const existing = await FileSystem.getInfoAsync(dest);
    if (existing.exists && 'size' in existing && existing.size > 0) {
      return;
    }
    if (existing.exists) {
      // Remove any 0-byte stub created by a failed earlier open.
      await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    }
  }

  await FileSystem.makeDirectoryAsync(sqliteDir, { intermediates: true }).catch(() => {});

  const asset = Asset.fromModule(assetModule);
  await asset.downloadAsync(); // ensures asset.localUri is set
  if (!asset.localUri) throw new Error('DB asset localUri missing');

  // Copy to a temp file first and move atomically so interrupted copies never
  // leave a partial/empty DB that blocks retries.
  const tmp = `${dest}.tmp`;
  await FileSystem.deleteAsync(tmp, { idempotent: true }).catch(() => {});
  await FileSystem.copyAsync({ from: asset.localUri, to: tmp });
  await FileSystem.moveAsync({ from: tmp, to: dest });
}
