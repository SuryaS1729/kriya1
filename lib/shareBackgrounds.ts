import type { ImageSourcePropType } from 'react-native';
import { PUBLIC_ASSET_BASE_URL } from './publicAssetBaseUrl';

type BackgroundType = 'image';
type TextBoxPosition = 'top' | 'center' | 'bottom';

type ShareBackgroundBase = {
  id: string;
  label: string;
  type: BackgroundType;
  colors: readonly string[];
  textBoxBg: string;
  textBoxPosition: TextBoxPosition;
  textColor: string;
  translationColor: string;
  refColor: string;
  brandingColor: string;
  defaultBgOpacity: number;
};

export type ShareImageBackground = ShareBackgroundBase & {
  type: 'image';
  imageUrl: string;
};

const buildR2Url = (path: string) =>
  `${PUBLIC_ASSET_BASE_URL.replace(/\/$/, '')}/${path}`;

const imageBackground = (
  config: Omit<ShareImageBackground, 'type'>,
): ShareImageBackground => ({
  ...config,
  type: 'image',
});

// Default styling applied to any remote background that doesn't ship its own
// values in index.json. Keeps the JSON payload tiny (just ids + optional overrides).
const DEFAULT_REMOTE_STYLE = {
  colors: ['#1a1a2e', '#16213e'],
  textBoxBg: 'rgba(0, 17, 28, 0.20)',
  textBoxPosition: 'center',
  textColor: '#ffffff',
  translationColor: '#f5f5f5',
  refColor: '#ffffff',
  brandingColor: '#ffffff',
  defaultBgOpacity: 0.3,
} as const satisfies Omit<ShareBackgroundBase, 'id' | 'label' | 'type'>;

export const DEFAULT_SHARE_TEXT_BOX_BG = DEFAULT_REMOTE_STYLE.textBoxBg;
export const DEFAULT_SHARE_BG_OPACITY = DEFAULT_REMOTE_STYLE.defaultBgOpacity;

// The R2 index.json payload — only id is required; everything else is optional
// and falls back to DEFAULT_REMOTE_STYLE.
type RemoteBackgroundEntry = Partial<
  Omit<ShareBackgroundBase, 'id' | 'type'>
> & {
  id: string;
};

// Kept as a fallback so the UI still shows the classic remote set if the
// index.json fetch fails (offline, R2 hiccup) — same ids it always shipped.
const FALLBACK_REMOTE_IDS = [
  'b01',
  'b02',
  'b03',
  'b04',
  'b05',
  'b06',
  'b07',
  'b08',
  'b09',
  'b10',
  'b11',
  'b12',
  'b13',
  'b14',
  'b15',
  'b16',
] as const;

const REMOTE_INDEX_URL = buildR2Url('backgrounds/index.json');

const buildRemoteBackground = (id: string): ShareImageBackground =>
  imageBackground({
    id,
    label: id.toUpperCase(),
    ...DEFAULT_REMOTE_STYLE,
    imageUrl: buildR2Url(`backgrounds/${id}.jpeg`),
  });

const FALLBACK_BACKGROUNDS: ShareImageBackground[] = FALLBACK_REMOTE_IDS.map(buildRemoteBackground);

let remoteBackgroundsCache: ShareImageBackground[] | null = null;
let inFlightBackgrounds: Promise<ShareImageBackground[]> | null = null;

function resolveRemoteBackgrounds(): ShareImageBackground[] {
  return remoteBackgroundsCache && remoteBackgroundsCache.length > 0
    ? remoteBackgroundsCache
    : FALLBACK_BACKGROUNDS;
}

// Fetches backgrounds/index.json from R2 once per session (deduplicated).
// Returns the R2 picture list, or the fallback ids when offline/unreachable.
export async function loadRemoteBackgrounds(): Promise<ShareImageBackground[]> {
  if (remoteBackgroundsCache && remoteBackgroundsCache.length > 0) {
    return remoteBackgroundsCache;
  }
  if (inFlightBackgrounds) {
    return inFlightBackgrounds;
  }

  inFlightBackgrounds = (async () => {
    try {
      const response = await fetch(REMOTE_INDEX_URL);
      if (!response.ok) throw new Error(`R2 index.json: HTTP ${response.status}`);

      const entries: RemoteBackgroundEntry[] = await response.json();
      if (!Array.isArray(entries)) throw new Error('R2 index.json: expected an array');

      const merged = entries.map((entry): ShareImageBackground =>
        imageBackground({
          id: entry.id,
          label: entry.label ?? entry.id.toUpperCase(),
          colors: entry.colors ?? DEFAULT_REMOTE_STYLE.colors,
          textBoxBg: entry.textBoxBg ?? DEFAULT_REMOTE_STYLE.textBoxBg,
          textBoxPosition: entry.textBoxPosition ?? DEFAULT_REMOTE_STYLE.textBoxPosition,
          textColor: entry.textColor ?? DEFAULT_REMOTE_STYLE.textColor,
          translationColor: entry.translationColor ?? DEFAULT_REMOTE_STYLE.translationColor,
          refColor: entry.refColor ?? DEFAULT_REMOTE_STYLE.refColor,
          brandingColor: entry.brandingColor ?? DEFAULT_REMOTE_STYLE.brandingColor,
          defaultBgOpacity: entry.defaultBgOpacity ?? DEFAULT_REMOTE_STYLE.defaultBgOpacity,
          imageUrl: buildR2Url(`backgrounds/${entry.id}.jpeg`),
        })
      );

      if (merged.length > 0) {
        remoteBackgroundsCache = merged;
        return merged;
      }
      return FALLBACK_BACKGROUNDS;
    } catch (error) {
      if (__DEV__) console.warn('[Share] Failed to load remote backgrounds index:', error);
      // Do not overwrite cache with [] — keep fallback usable and allow retry when back online.
      return FALLBACK_BACKGROUNDS;
    } finally {
      inFlightBackgrounds = null;
    }
  })();

  return inFlightBackgrounds;
}

// Synchronous accessor: R2 pictures only (fallback ids until
// loadRemoteBackgrounds() completes, then the R2 list).
export function getShareBackgrounds(): ShareImageBackground[] {
  return resolveRemoteBackgrounds();
}

export type ShareBackgroundId = ShareImageBackground['id'];

export function getShareBackground(id: ShareBackgroundId) {
  const backgrounds = getShareBackgrounds();
  return backgrounds.find((background) => background.id === id) ?? backgrounds[0] ?? FALLBACK_BACKGROUNDS[0];
}

export function getShareBackgroundImageSource(background: ShareImageBackground): ImageSourcePropType {
  return { uri: background.imageUrl };
}
