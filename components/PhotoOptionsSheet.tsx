import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';

export type PhotoOptionsSheetProps = {
  visible: boolean;
  isDarkMode: boolean;
  onChange: () => void;
  onRemove: () => void;
  onDismiss: () => void;
};

/**
 * Change/remove menu for the profile photo. iOS uses a SwiftUI action sheet and
 * Android a Material bottom sheet (both @expo/ui); this is the web fallback.
 */
export function PhotoOptionsSheet({ visible, onChange, onRemove, onDismiss }: PhotoOptionsSheetProps) {
  const latest = useRef({ onChange, onRemove, onDismiss });
  useEffect(() => {
    latest.current = { onChange, onRemove, onDismiss };
  });

  useEffect(() => {
    if (!visible) return;
    Alert.alert('Profile photo', undefined, [
      { text: 'Change photo', onPress: () => latest.current.onChange() },
      { text: 'Remove photo', style: 'destructive', onPress: () => latest.current.onRemove() },
      { text: 'Cancel', style: 'cancel', onPress: () => latest.current.onDismiss() },
    ]);
  }, [visible]);

  return null;
}
