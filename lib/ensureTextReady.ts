import { useKriya } from './store';
import { showAppToast } from './appToast';
import { errorHaptic } from './haptics';
import { downloadText, getTextMeta, isTextDownloaded, type TextSlug } from './texts';

/**
 * Download a library text if needed (with toasts). Resolves true when the
 * text is ready to read. Shared by the Scriptures cards and the scripture picker.
 */
export async function ensureTextReady(slug: TextSlug): Promise<boolean> {
  if (isTextDownloaded(slug)) return true;
  const title = getTextMeta(slug).title;
  showAppToast({ type: 'info', text1: `Downloading ${title}…`, duration: 60_000, position: 'bottom' });
  try {
    await downloadText(slug);
    useKriya.getState().bumpLibraryVersion();
    showAppToast({ type: 'success', text1: `${title} downloaded`, duration: 2000, position: 'bottom' });
    return true;
  } catch (err) {
    console.warn('[Texts] Download failed:', err);
    errorHaptic();
    showAppToast({ type: 'error', text1: `Couldn't download ${title}`, duration: 2500, position: 'bottom' });
    return false;
  }
}
