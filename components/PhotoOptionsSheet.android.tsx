import { Column, Host, ListItem, ModalBottomSheet, Text } from '@expo/ui/jetpack-compose';
import { clickable, fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';

import type { PhotoOptionsSheetProps } from './PhotoOptionsSheet';

// Same palette as ConfirmDialog.android so sheets follow the app theme rather
// than Material You's wallpaper colors.
const DARK = { container: '#101f2e', title: '#f9fafb', body: '#d1d5db' };
const LIGHT = { container: '#ffffff', title: '#111827', body: '#1f2937' };
const DESTRUCTIVE = '#ef4444';

/** Android: Material 3 modal bottom sheet with the two photo actions. */
export function PhotoOptionsSheet({ visible, isDarkMode, onChange, onRemove, onDismiss }: PhotoOptionsSheetProps) {
  const palette = isDarkMode ? DARK : LIGHT;

  const row = (label: string, color: string, onClick: () => void) => (
    <ListItem
      colors={{ containerColor: palette.container, contentColor: color }}
      modifiers={[fillMaxWidth(), clickable(onClick)]}
    >
      <ListItem.HeadlineContent>
        <Text color={color}>{label}</Text>
      </ListItem.HeadlineContent>
    </ListItem>
  );

  // Actions close the sheet by unmounting it (parent sets visible=false), so
  // the gallery picker never opens over a half-closed sheet.
  return (
    <Host colorScheme={isDarkMode ? 'dark' : 'light'} style={{ width: 0, height: 0 }}>
      {visible ? (
        <ModalBottomSheet
          onDismissRequest={onDismiss}
          containerColor={palette.container}
          contentColor={palette.body}
          skipPartiallyExpanded
        >
          <Column modifiers={[fillMaxWidth(), padding(8, 0, 8, 24)]}>
            <Text color={palette.title} style={{ fontWeight: '600' }} modifiers={[padding(16, 0, 16, 8)]}>
              Profile photo
            </Text>
            {row('Change photo', palette.body, onChange)}
            {row('Remove photo', DESTRUCTIVE, onRemove)}
          </Column>
        </ModalBottomSheet>
      ) : null}
    </Host>
  );
}
