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

  const cardBg = isDarkMode
    ? 'rgba(255, 255, 255, 0.03)'
    : 'rgba(255, 255, 255, 0.24)';
  const chipBorder = isDarkMode
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(26, 54, 93, 0.12)';
  const dividerColor = isDarkMode
    ? 'rgba(255, 255, 255, 0.09)'
    : 'rgba(26, 54, 93, 0.09)';
  const chipBg = isDarkMode
    ? 'rgba(255, 255, 255, 0.07)'
    : 'rgba(255, 255, 255, 0.44)';

  return (
    <View style={styles.container}>
      {/* Primary upper stage: soft borderless reminder card */}
      <View style={styles.heroStage}>
        <View style={[styles.reminderCard, { backgroundColor: cardBg }]}>
          <Text style={[styles.title, { color: theme.text }]}>{step.title}</Text>

          <View style={styles.pickerWrap}>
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
                    { backgroundColor: theme.selectedTimeBackground },
                  ]}
                >
                  <Feather name="clock" size={16} color={theme.textTertiary} />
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
          </View>

          <View style={[styles.divider, { backgroundColor: dividerColor }]} />

          <Text style={[styles.reminderNote, { color: theme.textTertiary }]}>
            We&apos;ll nudge you at{' '}
            <Text style={{ color: theme.text }}>{formatTime(reminderTime)}</Text> to
            plan your day
          </Text>
        </View>
      </View>

      {/* Quiet secondary teaser anchored cleanly at the bottom above the dots */}
      <View style={styles.exploreSection}>
        {step.eyebrow && (
          <Text style={[styles.eyebrow, { color: theme.textTertiary }]}>
            {step.eyebrow}
          </Text>
        )}
        <View style={styles.featurePills}>
          {MORE_FEATURES.map(({ icon, label }) => (
            <View
              key={label}
              style={[
                styles.featurePill,
                { backgroundColor: chipBg, borderColor: chipBorder },
              ]}
            >
              <Feather name={icon} size={11} color={theme.textSecondary} />
              <Text style={[styles.featurePillText, { color: theme.textSecondary }]}>
                {label}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 6,
    justifyContent: 'space-between',
    paddingTop: 24,
    paddingBottom: 16,
  },
  heroStage: {
    flex: 1,
    justifyContent: 'center',
    width: '100%',
  },
  reminderCard: {
    width: '100%',
    minHeight: 330,
    borderRadius: 22,
    paddingHorizontal: 22,
    paddingVertical: 38,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 23,
    fontWeight: '600',
    textAlign: 'center',
    fontFamily: 'Dancing Script',
    letterSpacing: 0.6,
    lineHeight: 32,
    paddingHorizontal: 6,
    marginBottom: 42,
  },
  pickerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    marginBottom: 56,
  },
  androidTimeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 26,
    paddingVertical: 13,
    borderRadius: 14,
  },
  androidTimeText: {
    fontSize: 20,
    fontWeight: '600',
    fontFamily: 'Space Mono',
  },
  divider: {
    width: '100%',
    height: StyleSheet.hairlineWidth,
    marginBottom: 16,
  },
  reminderNote: {
    width: '100%',
    fontSize: 11.5,
    fontFamily: 'Source Serif Pro',
    lineHeight: 17,
    textAlign: 'center',
  },
  exploreSection: {
    alignItems: 'center',
    paddingTop: 12,
  },
  eyebrow: {
    fontSize: 13,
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
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 0.75,
    gap: 6,
  },
  featurePillText: {
    fontSize: 11,
    fontWeight: '500',
    fontFamily: 'Space Mono',
  },
});
