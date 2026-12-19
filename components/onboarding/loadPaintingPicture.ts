import 'react-native-webgpu';
import type * as images from '@typegpu/kit/images';

// Cache decoded bitmaps by URL so preloading during Welcome hands off on frame 0.
const pictureCache = new Map<string, Promise<images.Picture>>();

async function fetchAndDecode(url: string): Promise<images.Picture> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch painting (${response.status}): ${url}`);
  }
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Pass raw bytes directly to react-native-webgpu's native `createImageBitmap`
  // buffer fast path (avoids `expo-blob` vs `RCTBlobManager` mismatch inside
  // `@typegpu/kit/images`'s `new Blob([bytes])` wrapper).
  return createImageBitmap(bytes, { premultiplyAlpha: 'none' });
}

export function loadPaintingPicture(url: string): Promise<images.Picture> {
  let pending = pictureCache.get(url);
  if (!pending) {
    pending = fetchAndDecode(url).catch((err) => {
      if (__DEV__) {
        console.warn('[loadPaintingPicture] decode failed:', err);
      }
      pictureCache.delete(url);
      throw err;
    });
    pictureCache.set(url, pending);
  }
  return pending;
}

/** Releases decoded ImageBitmaps once onboarding exits so RAM/VRAM isn't retained. */
export function clearPaintingPictureCache(): void {
  const entries = Array.from(pictureCache.values());
  pictureCache.clear();
  for (const promise of entries) {
    promise
      .then((pic) => {
        if (pic && typeof (pic as { close?: () => void }).close === 'function') {
          (pic as { close: () => void }).close();
        }
      })
      .catch(() => {});
  }
}
