import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { useKriya } from './store';

// Profile photos live in documentDirectory so the OS never evicts them; they
// are removed with the app's data (uninstall / "Clear storage").
const PROFILE_DIR = `${FileSystem.documentDirectory}profile/`;

/** Absolute URI for a stored photo name, or null when none is set. */
export function profilePhotoUri(name: string | null): string | null {
  return name ? `${PROFILE_DIR}${name}` : null;
}

/** Hook: the current profile photo URI, or null for the default icon. */
export function useProfilePhotoUri(): string | null {
  return profilePhotoUri(useKriya(s => s.profilePhotoName));
}

async function deleteStoredPhoto(name: string | null) {
  if (!name) return;
  await FileSystem.deleteAsync(`${PROFILE_DIR}${name}`, { idempotent: true });
}

/**
 * Opens the gallery with the system square crop. Returns true when a new photo
 * was saved, false when the user cancelled. Throws on file-system failure.
 */
export async function pickProfilePhoto(): Promise<boolean> {
  // The system photo picker needs no library permission to pick a single image.
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
  });
  if (result.canceled || !result.assets?.length) return false;

  const source = result.assets[0].uri;
  const rawExt = source.split('.').pop()?.split('?')[0]?.toLowerCase() ?? '';
  const ext = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : 'jpg';
  // A fresh name per pick so expo-image never shows a cached older photo.
  const name = `avatar-${Date.now()}.${ext}`;

  await FileSystem.makeDirectoryAsync(PROFILE_DIR, { intermediates: true });
  await FileSystem.copyAsync({ from: source, to: `${PROFILE_DIR}${name}` });

  const { profilePhotoName, setProfilePhotoName } = useKriya.getState();
  setProfilePhotoName(name);
  await deleteStoredPhoto(profilePhotoName).catch(() => {});
  return true;
}

/** Removes the photo; the UI falls back to the default user icon. */
export async function removeProfilePhoto(): Promise<void> {
  const { profilePhotoName, setProfilePhotoName } = useKriya.getState();
  setProfilePhotoName(null);
  await deleteStoredPhoto(profilePhotoName);
}
