import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import Feather from "@react-native-vector-icons/feather/static";
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { TopBar } from '../../components/TopBar';
import { NativeTimeDialog } from '../../components/NativeTimeDialog';
import { useKriya } from '../../lib/store';
import {
  getTaskById,
  updateTaskDescription,
  updateTaskTitle,
  type Task,
} from '../../lib/tasks';
import {
  addTaskReminder,
  getRemindersForTask,
  isReminderInPast,
  removeTaskReminder,
  type TaskReminder,
} from '../../lib/reminders';
import { showAppToast } from '../../lib/appToast';
import { formatTime } from '../../lib/formatTime';
import {
  buttonPressHaptic,
  errorHaptic,
  deleteHaptic,
  selectionHaptic,
  taskCompleteHaptic,
} from '../../lib/haptics';

// Fields cascade top to bottom: Title, Description, Reminders, 50ms apart.
// (Previously Reminders came in before Description.) Same short 120ms
// fade-up; skipped entirely when the system's Reduce Motion is on.
const FIELD_STAGGER_MS = 50;
const fieldEnter = (order: number) =>
  FadeInDown.duration(120).delay(order * FIELD_STAGGER_MS).reduceMotion(ReduceMotion.System);
const FIELD_ENTER_TITLE = fieldEnter(0);
const FIELD_ENTER_DESCRIPTION = fieldEnter(1);
const FIELD_ENTER_REMINDERS = fieldEnter(2);

const DEFAULT_REMINDER_HOUR = 9;
const SAVE_DEBOUNCE_MS = 300;

export default function TaskDetails() {
  const params = useLocalSearchParams<{ id: string }>();
  const taskId = Number(Array.isArray(params.id) ? params.id[0] : params.id);
  const isDarkMode = useKriya(s => s.isDarkMode);
  const refresh = useKriya(s => s.refresh);
  const notificationsEnabled = useKriya(s => s.notificationsEnabled);
  const initializeNotifications = useKriya(s => s.initializeNotifications);

  const [task, setTask] = useState<Task | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hasLoaded, setHasLoaded] = useState(false);
  const [reminders, setReminders] = useState<TaskReminder[]>([]);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerValue, setPickerValue] = useState(() => new Date());

  const pendingTitleRef = useRef<string | null>(null);
  const pendingDescRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);

  const flushPendingSaves = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!Number.isFinite(taskId)) return;
    if (pendingTitleRef.current !== null) {
      const trimmed = pendingTitleRef.current.trim();
      pendingTitleRef.current = null;
      if (trimmed.length > 0) updateTaskTitle(taskId, trimmed);
    }
    if (pendingDescRef.current !== null) {
      const desc = pendingDescRef.current;
      pendingDescRef.current = null;
      updateTaskDescription(taskId, desc);
    }
  }, [taskId]);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushPendingSaves, SAVE_DEBOUNCE_MS);
  }, [flushPendingSaves]);

  const load = useCallback(() => {
    if (!Number.isFinite(taskId)) {
      setTask(null);
      setHasLoaded(true);
      return;
    }
    const found = getTaskById(taskId);
    setTask(found);
    setHasLoaded(true);
    if (found) {
      setTitle(found.title);
      setDescription(found.description ?? '');
    }
    const rows = getRemindersForTask(taskId);
    setReminders(rows);
  }, [taskId]);

  useFocusEffect(
    useCallback(() => {
      load();
      return () => {
        // Persist anything still in flight, then resync lists only if edited.
        Keyboard.dismiss();
        flushPendingSaves();
        if (dirtyRef.current) {
          dirtyRef.current = false;
          refresh();
        }
      };
    }, [load, flushPendingSaves, refresh])
  );

  const onTitleChange = (text: string) => {
    setTitle(text);
    pendingTitleRef.current = text;
    dirtyRef.current = true;
    scheduleSave();
  };

  const onDescriptionChange = (text: string) => {
    setDescription(text);
    pendingDescRef.current = text;
    dirtyRef.current = true;
    scheduleSave();
  };

  const startFocus = () => {
    flushPendingSaves();
    buttonPressHaptic();
    router.push({
      pathname: '/focus',
      params: {
        id: String(taskId),
        title: title.trim().length > 0 ? title.trim() : (task?.title ?? ''),
      },
    });
  };

  const syncReminders = useCallback(() => {
    setReminders(getRemindersForTask(taskId));
  }, [taskId]);

  /** Best effort: turns on the app's notification settings if they are off. */
  const ensureNotifications = useCallback(async () => {
    if (notificationsEnabled) return;
    try {
      await initializeNotifications();
    } catch {
      // addTaskReminder re-checks permission and reports the real failure.
    }
  }, [notificationsEnabled, initializeNotifications]);

  const reportFailure = useCallback((reason: 'no-task' | 'past' | 'duplicate' | 'permission' | 'error') => {
    if (reason === 'past') {
      showAppToast({
        type: 'info',
        text1: 'That time has already passed',
        text2: 'Pick a time on this task’s day that is still ahead.',
      });
      return;
    }
    if (reason === 'duplicate') {
      showAppToast({ type: 'info', text1: 'You already have a reminder at that time.' });
      return;
    }
    if (reason === 'permission') {
      showAppToast({
        type: 'error',
        text1: 'Notifications are off',
        text2: 'Turn them on in My Journey → Notification Settings.',
      });
      return;
    }
    if (reason === 'no-task') {
      showAppToast({ type: 'error', text1: 'This task no longer exists.' });
      return;
    }
    showAppToast({ type: 'error', text1: 'Couldn’t set that reminder.' });
  }, []);

  const createReminder = useCallback(
    async (hour: number, minute: number) => {
      await ensureNotifications();
      const result = await addTaskReminder(taskId, hour, minute);
      if (result.ok) {
        syncReminders();
        taskCompleteHaptic();
        showAppToast({
          type: 'success',
          text1: `Reminder set for ${formatTime(hour, minute)}`,
        });
        return true;
      }
      errorHaptic();
      reportFailure(result.reason);
      return false;
    },
    [ensureNotifications, taskId, syncReminders, reportFailure]
  );

  const openPicker = useCallback(() => {
    selectionHaptic();
    Keyboard.dismiss();
    const now = new Date();
    let suggested: Date;
    if (task && !isReminderInPast(task.day_key ?? now.getTime(), DEFAULT_REMINDER_HOUR, 0)) {
      suggested = new Date(task.day_key ?? now.getTime());
      suggested.setHours(DEFAULT_REMINDER_HOUR, 0, 0, 0);
    } else {
      // Morning is gone — suggest the next round half hour instead.
      suggested = new Date(now.getTime() + 30 * 60 * 1000);
      suggested.setSeconds(0, 0);
      suggested.setMinutes(Math.ceil(suggested.getMinutes() / 5) * 5);
    }
    setPickerValue(suggested);
    setPickerVisible(true);
  }, [task]);

  const commitPicker = useCallback(
    async (date: Date) => {
      setPickerVisible(false);
      await createReminder(date.getHours(), date.getMinutes());
    },
    [createReminder]
  );

  const onDeleteReminder = useCallback(
    async (reminderId: number) => {
      deleteHaptic();
      await removeTaskReminder(reminderId);
      syncReminders();
    },
    [syncReminders]
  );

  const notFound = hasLoaded && task === null;
  const accent = isDarkMode ? '#93c5fd' : '#2563eb';

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
      <LinearGradient
        colors={isDarkMode ? ['#031d31e7', '#000000ff'] : ['#ffffffff', '#f0f2f8ff']}
        style={StyleSheet.absoluteFill}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
        style={{ flex: 1 }}
      >
        <TopBar
          title="Task"
          variant="back"
          isDarkMode={isDarkMode}
          right={(
            <View style={styles.topActions}>
              <Pressable
                onPress={startFocus}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Start focus session"
                style={({ pressed }) => [
                  styles.topActionButton,
                  {
                    backgroundColor: isDarkMode ? '#1e3a5f' : '#1d4ed8',
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Feather name="zap" size={17} color="#ffffff" />
              </Pressable>
            </View>
          )}
        />

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'on-drag' : 'none'}
        >
          {notFound ? (
            <View style={styles.missingWrap}>
              <Feather name="alert-circle" size={22} color={isDarkMode ? '#6b7280' : '#94a3b8'} />
              <Text style={[styles.missingText, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
                This task no longer exists.
              </Text>
            </View>
          ) : (
            <>
              <Animated.View entering={FIELD_ENTER_TITLE}>
                <Text style={[styles.label, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
                  Title
                </Text>
                <TextInput
                  value={title}
                  onChangeText={onTitleChange}
                  placeholder="Untitled task"
                  placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                  style={[
                    styles.titleInput,
                    { color: isDarkMode ? '#f9fafb' : '#111827' },
                  ]}
                  multiline
                  onFocus={() => selectionHaptic()}
                />
              </Animated.View>

              <Animated.View entering={FIELD_ENTER_DESCRIPTION}>
                <Text style={[styles.label, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
                  Description
                </Text>
                <TextInput
                  value={description}
                  onChangeText={onDescriptionChange}
                  placeholder="Add a description…"
                  placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                  style={[
                    styles.descriptionInput,
                    { color: isDarkMode ? '#e5e7eb' : '#334155' },
                  ]}
                  multiline
                  textAlignVertical="top"
                  onFocus={() => selectionHaptic()}
                />
              </Animated.View>

                <Animated.View entering={FIELD_ENTER_REMINDERS}>
                  <Text style={[styles.label, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
                    Reminders
                  </Text>

                  <View style={styles.reminderList}>
                    {reminders.map(reminder => (
                      <View
                        key={reminder.id}
                        style={[
                          styles.reminderPill,
                          {
                            backgroundColor: isDarkMode ? '#1f2937' : '#f1f5f9',
                            borderColor: isDarkMode ? '#374151' : '#e2e8f0',
                          },
                        ]}
                      >
                        <Feather name="bell" size={14} color={accent} />
                        <Text style={[styles.reminderTime, { color: isDarkMode ? '#e5e7eb' : '#0f172a' }]}>
                          {formatTime(reminder.hour, reminder.minute)}
                        </Text>
                        <Pressable
                          onPress={() => onDeleteReminder(reminder.id)}
                          hitSlop={10}
                          style={styles.reminderRemove}
                        >
                          <Feather name="x" size={14} color={isDarkMode ? '#9ca3af' : '#64748b'} />
                        </Pressable>
                      </View>
                    ))}

                    <Pressable
                      onPress={openPicker}
                      style={({ pressed }) => [
                        styles.addTimeButton,
                        {
                          borderColor: isDarkMode ? '#374151' : '#e2e8f0',
                          backgroundColor: pressed
                            ? (isDarkMode ? '#1f2937' : '#e2e8f0')
                            : 'transparent',
                        },
                      ]}
                    >
                      <Feather name="plus" size={14} color={isDarkMode ? '#9ca3af' : '#64748b'} />
                      <Text style={[styles.addTimeText, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
                        Add time
                      </Text>
                    </Pressable>
                  </View>

                  {reminders.length > 0 && !notificationsEnabled && (
                    <Text style={[styles.warnText, { color: isDarkMode ? '#fbbf24' : '#b45309' }]}>
                      Notifications are off, so these won’t fire. Turn them on in My Journey →
                      Notification Settings.
                    </Text>
                  )}
                </Animated.View>
            </>
          )}
        </ScrollView>

        {pickerVisible && Platform.OS === 'ios' && !notFound && (
          <View
            style={[
              styles.pickerCard,
              {
                backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
                borderColor: isDarkMode ? '#1f2937' : '#e2e8f0',
              },
            ]}
          >
            <View style={styles.pickerHeader}>
              <Text style={[styles.pickerLabel, { color: isDarkMode ? '#cbd5e1' : '#475569' }]}>
                Remind me at
              </Text>
              <Pressable
                onPress={() => {
                  void commitPicker(pickerValue);
                }}
                hitSlop={8}
              >
                <Text style={[styles.pickerDone, { color: accent }]}>Done</Text>
              </Pressable>
            </View>
            <DateTimePicker
              value={pickerValue}
              mode="time"
              display="spinner"
              onValueChange={(_event, date) => setPickerValue(date)}
              style={styles.picker}
              themeVariant={isDarkMode ? 'dark' : 'light'}
              accentColor={accent}
            />
          </View>
        )}

        {pickerVisible && Platform.OS === 'android' && !notFound && (
          <NativeTimeDialog
            value={pickerValue}
            is24Hour={false}
            accentColor={accent}
            dark={isDarkMode}
            onValueChange={(_event, date) => {
              void commitPicker(date);
            }}
            onDismiss={() => setPickerVisible(false)}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
    flexGrow: 1,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 20,
    marginBottom: 8,
  },
  titleInput: {
    fontSize: 26,
    lineHeight: 34,
    fontFamily: 'Source Serif Pro',
    fontWeight: '400',
    paddingVertical: 4,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topActionButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reminderList: {
    gap: 8,
  },
  reminderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
  },
  reminderTime: {
    flex: 1,
    fontSize: 16,
    fontFamily: 'Source Serif Pro',
    fontWeight: '500',
  },
  reminderRemove: {
    padding: 4,
  },
  addTimeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addTimeText: {
    fontSize: 14,
    fontFamily: 'Source Serif Pro',
    fontWeight: '500',
  },
  warnText: {
    marginTop: 10,
    fontSize: 13,
    lineHeight: 19,
    fontFamily: 'Source Serif Pro',
  },
  descriptionInput: {
    fontSize: 17,
    lineHeight: 26,
    fontFamily: 'Source Serif Pro',
    fontWeight: '300',
    minHeight: 160,
    borderRadius: 16,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pickerCard: {
    marginHorizontal: 20,
    marginBottom: 8,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  pickerLabel: {
    fontSize: 13,
    fontFamily: 'Space Mono',
  },
  pickerDone: {
    fontSize: 15,
    fontWeight: '600',
  },
  picker: {
    alignSelf: 'center',
    height: 180,
  },
  missingWrap: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 10,
  },
  missingText: {
    fontSize: 15,
    fontFamily: 'Source Serif Pro',
  },
});
