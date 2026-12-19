import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';

/**
 * Tracks whether the current Expo Router screen is focused without importing
 * `@react-navigation/native` directly.
 */
export function useIsScreenFocused(): boolean {
  const [isFocused, setIsFocused] = useState(true);

  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, [])
  );

  return isFocused;
}
