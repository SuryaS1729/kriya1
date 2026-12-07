import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { read, type ModelData } from '@typegpu/kit/gltf';

// Cache parsed glTF meshes by Metro asset ID so revisiting Scriptures is instant.
const cache = new Map<number, Promise<ModelData>>();

async function loadOne(source: number): Promise<ModelData> {
  const asset = Asset.fromModule(source);
  let bytes: ArrayBuffer;

  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    if (!response.ok) {
      throw new Error(`Failed to fetch model asset (${response.status}): ${asset.uri}`);
    }
    bytes = await response.arrayBuffer();
  } else {
    if (!asset.localUri) {
      await asset.downloadAsync();
    }
    const uri = asset.localUri ?? asset.uri;
    bytes = await new File(uri).arrayBuffer();
  }

  return read(bytes);
}

export function loadScriptureModels(
  models: readonly (number | null)[],
): Promise<(ModelData | null)[]> {
  return Promise.all(
    models.map((source) => {
      if (source == null) return Promise.resolve(null);
      let pending = cache.get(source);
      if (!pending) {
        pending = loadOne(source).catch((err) => {
          cache.delete(source);
          throw err;
        });
        cache.set(source, pending);
      }
      return pending;
    }),
  );
}
