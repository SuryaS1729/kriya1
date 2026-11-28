import React from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import Feather from "@react-native-vector-icons/feather/static";
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { NativeTimeDialog } from '../../components/NativeTimeDialog';
import { PressableScale } from 'pressto';

import type { ReminderStep as ReminderStepType, Theme } from '../../lib/onboarding/constants';
import { buttonPressHaptic } from '../../lib/haptics';

type ReminderSlideProps = {
  step: ReminderStepType;
  theme: Theme;
  isDarkMode: boolean;
  selectedTime: Date;
  showPicker: boolean;
  onValueChange: (event: any, date: Date) => void;
  onDismiss: () => void;
  onOpenTimePicker: () => void;
};

const MORE_FEATURES = [
  { icon: 'target', label: 'Focus Mode' },
  { icon: 'share-2', label: 'Shareable Cards' },
  { icon: 'calendar', label: 'Calendar' },
] as const;

const formatTime = (date: Date) =>
  date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });

export default function ReminderSlide({
  step,
  theme,
  isDarkMode,
  selectedTime,
  showPicker,
  onValueChange,
  onDismiss,
  onOpenTimePicker,
}: ReminderSlideProps) {
  const reminderTime = new Date(selectedTime);
  reminderTime.setMinutes(reminderTime.getMinutes() - 10);

  return (
    <View style={styles.container}>
      {/* Top: a teaser of what else is inside */}
      <View style={styles.exploreSection}>
        {step.eyebrow && (
          <Text style={[styles.eyebrow, { color: theme.textTertiary }]}>{step.eyebrow}</Text>
        )}
        <View style={styles.featurePills}>
          {MORE_FEATURES.map(({ icon, label }) => (
            <View
              key={label}
              style={[styles.featurePill, { backgroundColor: theme.buttonBackgroundSecondary }]}
            >
              <Feather name={icon} size={12} color={theme.textSecondary} />
              <Text style={[styles.featurePillText, { color: theme.textSecondary }]}>{label}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* Center: the actual question */}
      <View style={styles.askSection}>
        <Text style={[styles.title, { color: theme.text }]}>{step.title}</Text>

        {Platform.OS === 'ios' ? (
          <DateTimePicker
            value={selectedTime}
            mode="time"
            display="compact"
            onValueChange={onValueChange}
            themeVariant={isDarkMode ? 'dark' : 'light'}
            accentColor={isDarkMode ? '#5a7d84' : '#8ea0b5'}
          />
        ) : (
          <>
            <PressableScale
              onPress={() => {
                buttonPressHaptic();
                onOpenTimePicker();
              }}
              rippleColor="transparent"
              style={[
                styles.androidTimeButton,
                {
                  backgroundColor: theme.selectedTimeBackground,
                  borderColor: theme.border,
                },
              ]}
            >
              <Text style={[styles.androidTimeText, { color: theme.text }]}>
                {formatTime(selectedTime)}
              </Text>
            </PressableScale>

            {showPicker && (
              <NativeTimeDialog
                value={selectedTime}
                onValueChange={onValueChange}
                onDismiss={onDismiss}
                is24Hour={false}
                dark={isDarkMode}
                palette="slate"
              />
            )}
          </>
        )}

        <Text style={[styles.reminderNote, { color: theme.textTertiary }]}>
          We&apos;ll nudge you at {formatTime(reminderTime)} to plan your day
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 5,
    justifyContent: 'center',
    paddingTop: 40,
  },
  exploreSection: {
    alignItems: 'center',
  },
  eyebrow: {
    fontSize: 14,
    fontFamily: 'Source Serif Pro',
    fontStyle: 'italic',
    textAlign: 'center',
    marginBottom: 12,
  },
  featurePills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  featurePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    gap: 6,
  },
  featurePillText: {
    fontSize: 12,
    fontWeight: '500',
    fontFamily: 'Space Mono',
  },
  askSection: {
    alignItems: 'center',
    marginTop: 64,
  },
  title: {
    fontSize: 21,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 28,
    fontFamily: 'Dancing Script',
    letterSpacing: 1,
    lineHeight: 30,
    paddingHorizontal: 20,
  },
  androidTimeButton: {
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  androidTimeText: {
    fontSize: 22,
    fontWeight: '600',
    fontFamily: 'Space Mono',
  },
  reminderNote: {
    fontSize: 13,
    fontFamily: 'Source Serif Pro',
    fontStyle: 'italic',
    marginTop: 16,
  },
});
