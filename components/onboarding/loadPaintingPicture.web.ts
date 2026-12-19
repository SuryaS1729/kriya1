import * as images from '@typegpu/kit/images';

// Cache decoded bitmaps by URL so preloading during Welcome hands off on frame 0.
const pictureCache = new Map<string, Promise<images.Picture>>();

async function fetchAndDecode(url: string, mimeType: string): Promise<images.Picture> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch painting (${response.status}): ${url}`);
  }
  const buffer = await response.arrayBuffer();
  return images.decode({
    bytes: new Uint8Array(buffer),
    mimeType,
  });
}

export function loadPaintingPicture(
  url: string,
  mimeType = 'image/webp',
): Promise<images.Picture> {
  let pending = pictureCache.get(url);
  if (!pending) {
    pending = fetchAndDecode(url, mimeType).catch((err) => {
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
