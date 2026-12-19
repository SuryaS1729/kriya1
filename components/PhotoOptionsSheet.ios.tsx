import { useEffect, useRef } from 'react';
import { Button, ConfirmationDialog, Host, Text } from '@expo/ui/swift-ui';

import type { PhotoOptionsSheetProps } from './PhotoOptionsSheet';

// Let the action sheet finish dismissing before presenting the photo picker;
// UIKit drops a presentation started mid-dismissal.
const AFTER_DISMISS_MS = 400;

/** iOS: native SwiftUI action sheet (confirmationDialog). */
export function PhotoOptionsSheet({ visible, isDarkMode, onChange, onRemove, onDismiss }: PhotoOptionsSheetProps) {
  const changeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (changeTimerRef.current) clearTimeout(changeTimerRef.current);
    };
  }, []);

  return (
    <Host colorScheme={isDarkMode ? 'dark' : 'light'} style={{ width: 0, height: 0 }}>
      <ConfirmationDialog
        title="Profile photo"
        titleVisibility="visible"
        isPresented={visible}
        onIsPresentedChange={(presented) => {
          if (!presented) onDismiss();
        }}
      >
        <ConfirmationDialog.Trigger>
          <Text>{''}</Text>
        </ConfirmationDialog.Trigger>
        <ConfirmationDialog.Actions>
          <Button
            label="Change photo"
            onPress={() => {
              if (changeTimerRef.current) clearTimeout(changeTimerRef.current);
              changeTimerRef.current = setTimeout(() => {
                changeTimerRef.current = null;
                onChange();
              }, AFTER_DISMISS_MS);
            }}
          />
          <Button label="Remove photo" role="destructive" onPress={onRemove} />
          <Button label="Cancel" role="cancel" onPress={onDismiss} />
        </ConfirmationDialog.Actions>
      </ConfirmationDialog>
    </Host>
  );
}
