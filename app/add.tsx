import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from 'react-native';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { NativeDateDialog } from '../components/NativeDateDialog';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { TopBar } from '../components/TopBar';
import { useKriya } from '../lib/store';
import {
  getTasksForDay,
  removeTask as removeTaskDb,
  setTaskCompleted,
  updateTaskTitle,
  type Task,
} from '../lib/tasks';
import Feather from "@react-native-vector-icons/feather/static";
import AntDesign from "@react-native-vector-icons/ant-design/static";
import Animated, { 
  useSharedValue, 
  useAnimatedStyle, 
  withSpring,
  interpolate,
  LinearTransition,
  Easing,
  Keyframe,
  ReduceMotion,
} from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { mediumImpactHaptic, selectionHaptic, deleteHaptic, buttonPressHaptic } from '../lib/haptics';
import { PressableScale } from 'pressto';



// Create animated Feather component
const AnimatedFeather = Animated.createAnimatedComponent(Feather);
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// Rows reflow when completed/deleted, but never fade in on mount (FlatList
// recycles rows, so `entering` would replay on scroll). Module scope so the
// builder isn't rebuilt every render.
const ROW_REFLOW = LinearTransition.duration(150).easing(Easing.bezier(0.77, 0, 0.175, 1));

// Help card: nothing appears from nothing — start at 0.95 + transparent
// (ZoomIn started at scale 0). The Modal's own fade carries the backdrop;
// reduced motion skips the scale and leaves just that fade.
const HELP_CARD_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.95 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.bezier(0.23, 1, 0.32, 1) },
})
  .duration(200)
  .reduceMotion(ReduceMotion.System);

const DETAILS_HINT_OPENS_KEY = 'kriya-task-details-opens';
const DETAILS_HINT_DISMISSED_KEY = 'kriya-task-details-hint-dismissed';
const DETAILS_HINT_MAX_OPENS = 3;

function normalizeDayKey(input?: string | string[]) {
  const raw = Array.isArray(input) ? input[0] : input;
  if (!raw) return null;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;

  const date = new Date(parsed);
  if (Number.isNaN(date.getTime())) return null;

  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatDateLabel(dayKey: number) {
  const selectedDate = new Date(dayKey);
  const today = new Date();
  const todayKey = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  if (dayKey === todayKey) {
    return 'Today';
  }

  return selectedDate.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function toStartOfDayKey(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function getRemainingCount(tasks: Task[]) {
  return tasks.filter((task) => !task.completed).length;
}

function splitInputIntoTasks(input: string) {
  return input
    .split('.')
    .map((task) => task.trim())
    .filter(Boolean);
}

export default function Add() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ dayKey?: string | string[] }>();
  const [text, setText] = useState('');
  const [dayTasks, setDayTasks] = useState<Task[]>([]);
  const [isTomorrow, setIsTomorrow] = useState(false);
  const [isCustom, setIsCustom] = useState(false);
  const [customDayKey, setCustomDayKey] = useState<number | null>(null);
  const [showCustomPicker, setShowCustomPicker] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [pendingTaskDelete, setPendingTaskDelete] = useState<{ id: number; title: string } | null>(null);
  const [showDetailsHint, setShowDetailsHint] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);

  // Reanimated shared value for rotation
  const rotationValue = useSharedValue(0);

  const tasksToday = useKriya(s => s.tasksToday);
  const addTaskForDay = useKriya(s => s.addTaskForDay);
  const refresh = useKriya(s => s.refresh);
  const isDarkMode = useKriya(s => s.isDarkMode);
  const todayKey = useKriya(s => s.todayKey);
  const paramDayKey = normalizeDayKey(params.dayKey) ?? todayKey();
  const isTodayScreen = paramDayKey === todayKey();

  // Compute tomorrow's key
  const tomorrowKey = (() => {
    const d = new Date(todayKey());
    d.setDate(d.getDate() + 1);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  })();

  // Active day key: if user toggled "Tomorrow" or "Custom", use that selection; otherwise use paramDayKey
  const activeDayKey = (isTodayScreen && isTomorrow)
    ? tomorrowKey
    : (isTodayScreen && isCustom && customDayKey != null)
      ? customDayKey
      : paramDayKey;
  const isActiveToday = activeDayKey === todayKey();
  const visibleTasks = isActiveToday ? tasksToday : dayTasks;
  const dateLabel = formatDateLabel(activeDayKey);
  const summaryLabel = `${visibleTasks.length} total, ${getRemainingCount(visibleTasks)} remaining`;
  const customLabel = customDayKey != null ? formatDateLabel(customDayKey) : 'Pick a date';

  // Calculate dynamic placeholder text
  const placeholderText = editingId != null
    ? "Edit task…"
    : visibleTasks.length > 6
    ? "Easy there, overachiever 😅"
    : isTomorrow
      ? "Plan ahead for tomorrow 🌅"
      : isCustom
        ? "Plan ahead for a custom day 📅"
      : "Fulfill your dharma today 🏹";

  const refreshSelectedDayTasks = useCallback(() => {
    if (isActiveToday) {
      refresh();
      return;
    }

    setDayTasks(getTasksForDay(activeDayKey));
  }, [isActiveToday, refresh, activeDayKey]);

  useEffect(() => {
    // Defer so the state update happens outside the effect body (React
    // Compiler flags synchronous setState from effects).
    const timer = setTimeout(refreshSelectedDayTasks, 0);
    return () => clearTimeout(timer);
  }, [refreshSelectedDayTasks]);

  // One-time "hold for details" hint: show until dismissed or user has
  // opened task details a few times.
  useEffect(() => {
    (async () => {
      try {
        const [opensRaw, dismissed] = await Promise.all([
          AsyncStorage.getItem(DETAILS_HINT_OPENS_KEY),
          AsyncStorage.getItem(DETAILS_HINT_DISMISSED_KEY),
        ]);
        if (dismissed === '1') return;
        const opens = Number(opensRaw ?? '0') || 0;
        if (opens < DETAILS_HINT_MAX_OPENS) setShowDetailsHint(true);
      } catch {
        // Storage unavailable — don't block UI, just skip the hint.
      }
    })();
  }, []);

  const recordTaskDetailsOpen = useCallback(async () => {
    try {
      const raw = await AsyncStorage.getItem(DETAILS_HINT_OPENS_KEY);
      const next = (Number(raw ?? '0') || 0) + 1;
      await AsyncStorage.setItem(DETAILS_HINT_OPENS_KEY, String(next));
      if (next >= DETAILS_HINT_MAX_OPENS) setShowDetailsHint(false);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const openTaskDetails = useCallback((taskId: number) => {
    buttonPressHaptic();
    Keyboard.dismiss();
    void recordTaskDetailsOpen();
    router.push({
      pathname: '/task/[id]',
      params: { id: String(taskId) },
    });
  }, [recordTaskDetailsOpen]);

  const dismissDetailsHint = useCallback(async () => {
    selectionHaptic();
    setShowDetailsHint(false);
    try {
      await AsyncStorage.setItem(DETAILS_HINT_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const focusInput = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  // SDK54 timing can mount this screen before it is truly focused.
  // Focus after navigation interactions complete.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;

      const runFocus = () => {
        if (cancelled) return;
        requestAnimationFrame(() => {
          if (cancelled) return;
          focusInput();
          setTimeout(() => {
            if (!cancelled) focusInput();
          }, 120);
        });
      };

      // Defer until the frame is idle instead of the deprecated
      // InteractionManager.runAfterInteractions.
      let idleId: number | null = null;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      if (typeof globalThis.requestIdleCallback === 'function') {
        idleId = globalThis.requestIdleCallback(() => runFocus());
      } else {
        timeoutId = setTimeout(runFocus, 32);
      }

      return () => {
        cancelled = true;
        if (idleId != null && typeof globalThis.cancelIdleCallback === 'function') {
          globalThis.cancelIdleCallback(idleId);
        }
        if (timeoutId != null) clearTimeout(timeoutId);
      };
    }, [focusInput])
  );

  useFocusEffect(
    useCallback(() => {
      refreshSelectedDayTasks();
    }, [refreshSelectedDayTasks])
  );

  // Animate rotation when text changes
  useEffect(() => {
    rotationValue.value = withSpring(text.length > 0 ? 1 : 0, {
      damping: 9,
      stiffness: 300,
      mass: 0.3
    });
  }, [text, rotationValue]);

  // Animated style for rotation
  const animatedIconStyle = useAnimatedStyle(() => {
    const rotation = interpolate(
      rotationValue.value,
      [0, 1],
      [0, -90] // Rotate from 0° to -90° (right arrow becomes up arrow)
    );
    
    return {
      transform: [{ rotate: `${rotation}deg` }],
    };
  });

  const addAndStay=()=> {
    mediumImpactHaptic(); // More reliable haptic

    // Editing mode: the arrow saves the edit instead of adding.
    if (editingId != null) {
      const title = text.trim();
      if (title.length === 0) return;
      updateTaskTitle(editingId, title);
      setEditingId(null);
      setText('');
      refreshSelectedDayTasks();
      setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
      return;
    }

    const tasks = splitInputIntoTasks(text);
    if (tasks.length === 0) return;

    tasks.forEach((task) => addTaskForDay(task, activeDayKey));
    if (!isActiveToday) {
      setDayTasks(getTasksForDay(activeDayKey));
    }
    setText('');
    setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
  }
  function addAndStayOrGoHome() {
  // Editing mode: submit saves the edit; empty text cancels it.
  if (editingId != null) {
    const title = text.trim();
    if (title.length === 0) {
      setEditingId(null);
      setText('');
      return;
    }
    updateTaskTitle(editingId, title);
    setEditingId(null);
    setText('');
    refreshSelectedDayTasks();
    setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return;
  }
  const tasks = splitInputIntoTasks(text);
  if (tasks.length === 0) {
    // If empty, go back to homescreen
    doneAndClose();
    return;
  }
  // If not empty, add task and stay
  tasks.forEach((task) => addTaskForDay(task, activeDayKey));
  if (!isActiveToday) {
    setDayTasks(getTasksForDay(activeDayKey));
  }
  setText('');
  setTimeout(() => {
    inputRef.current?.focus();
  }, 0);
}
  
  function doneAndClose() {
    Keyboard.dismiss();
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/');
  }

  const openHelpModal = () => {
    selectionHaptic();
    Keyboard.dismiss();
    setShowHelpModal(true);
  };

  const closeHelpModal = () => {
    setShowHelpModal(false);
  };

  const openCustomPicker = () => {
    selectionHaptic();
    Keyboard.dismiss();
    setIsTomorrow(false);
    setIsCustom(true);
    setCustomDayKey((current) => current ?? tomorrowKey);
    setShowCustomPicker(true);
  };

  const closeCustomPicker = () => {
    setShowCustomPicker(false);
  };

  const handleCustomValueChange = (_event: any, date: Date) => {
    if (Platform.OS === 'android') {
      setShowCustomPicker(false);
    }
    setCustomDayKey(toStartOfDayKey(date));
    setIsCustom(true);
  };

  const handleCustomDismiss = () => {
    setShowCustomPicker(false);
  };


  const orderedTasks = [
    ...visibleTasks.filter((task) => !task.completed).sort((a, b) => a.created_at - b.created_at),
    ...visibleTasks.filter((task) => task.completed).sort((a, b) => a.created_at - b.created_at),
  ];

  const startEdit = (task: Task) => {
    selectionHaptic();
    setEditingId(task.id);
    setText(task.title);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
  };

  const cancelEdit = () => {
    selectionHaptic();
    setEditingId(null);
    setText('');
  };

  const renderItem = ({ item }: { item: Task }) => (
    <Pressable
      onPress={() => {
        selectionHaptic(); // Add haptic feedback
        const next = !item.completed;
        setTaskCompleted(item.id, next, null);
        if (item.id === editingId) {
          setEditingId(null);
          setText('');
        }
        refreshSelectedDayTasks();
      }}
      onLongPress={() => openTaskDetails(item.id)}
      style={[styles.row, { borderBottomColor: isDarkMode ? '#374151' : '#f1f5f9' }]}
      android_ripple={{ color: '#eeeeee1c' }}
    >
      <View style={[
        styles.checkbox, 
        item.completed 
          ? [
              styles.checkboxOn,
              // Different green shades for dark/light mode
              { backgroundColor: isDarkMode ? '#65a25cff' : '#AADBA3' }
            ]
          : [
              styles.checkboxOff,
              isDarkMode && { backgroundColor: '#4b5563', borderColor: '#6b7280' }
            ]
      ]}>
        {item.completed && (
          <Feather
            name="check"
            size={14}
          color={isDarkMode ? "#17481bff" : "#ffffff"}
          />
        )}
      </View>
      <Text style={[
        styles.title, 
        { color: item.completed 
          ? (isDarkMode ? '#94a3b8' : '#94a3b8')  // Same gray for completed tasks
          : (isDarkMode ? '#f9fafb' : '#111827')   // Different colors for active tasks
        },
        item.completed && { textDecorationLine: 'line-through' }
      ]} numberOfLines={2}>
        {item.title}
      </Text>
      {!item.completed && (
        <View style={styles.rowActions}>
          <Pressable
            onPress={() => startEdit(item)}
            hitSlop={8}
            style={styles.editButton}
          >
            <Feather
              name="edit-3"
              size={14}
              color={isDarkMode ? '#6b7280' : '#94a3b8'}
            />
          </Pressable>
          <Pressable
            onPress={() => setPendingTaskDelete({ id: item.id, title: item.title })}
            hitSlop={8}
            style={styles.deleteButton}
          >
            <Text style={[styles.deleteIcon, { color: isDarkMode ? '#6b7280' : '#94a3b8' }]}>✕</Text>
          </Pressable>
        </View>
      )}
      <Pressable
        onPress={() => openTaskDetails(item.id)}
        hitSlop={12}
        style={styles.chevronButton}
        accessibilityLabel="Open task details"
        accessibilityHint="Opens the full task view"
      >
        <Feather
          name="chevron-right"
          size={16}
          color={isDarkMode ? '#4b5563' : '#cbd5e1'}
        />
      </Pressable>
    </Pressable>
  );

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
      {/* Add gradient background */}
      <LinearGradient 
        colors={isDarkMode ? ['#031d31e7', '#000000ff'] : ['#ffffffff', '#f0f2f8ff']} 
        style={StyleSheet.absoluteFill} 
      />
      
      
      <KeyboardAvoidingView
        behavior="padding"
  keyboardVerticalOffset={0} // Remove all offset
  style={{ flex: 1 }}
>
        <TopBar
          title="Quick Add"
          variant="close"
          right={(
            <Pressable onPress={openHelpModal} hitSlop={12} style={styles.helpButton}>
              <AntDesign
                name="bulb"
                size={19}
                color="#fbbf24"
              />
            </Pressable>
          )}
          isDarkMode={isDarkMode}
        />

        {/* Main content column: list grows, input bar sits at the bottom */}
        <View style={{ flex: 1 }}>
          <View style={styles.headerRow}>
            <Text style={[styles.dateHeading, { color: isDarkMode ? '#e5e7eb' : '#0f172a' }]}>
              {dateLabel}
            </Text>
            <Text style={[styles.subhead, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
              {summaryLabel}
            </Text>
          </View>

          <Animated.FlatList
            data={orderedTasks}
            itemLayoutAnimation={ROW_REFLOW}
            keyExtractor={t => String(t.id)}
            renderItem={renderItem}
            ItemSeparatorComponent={() => <View style={[styles.sep, { backgroundColor: isDarkMode ? '#1a2535ff' : '#f1f5f9' }]} />}
            ListEmptyComponent={() => (
              <View style={styles.emptyState}>
                {/* <Feather name="sun" size={48} color={isDarkMode ? "#6b7280" : "#cbd5e1"} /> */}
                <Text style={[
                  styles.emptyStateTitle,
                  { color: isDarkMode ? '#9ca3af' : '#64748b' }
                ]}>It's a Fresh Start</Text>
                <View style={{ height: 16 }}></View>
                <Text style={[
                  styles.emptyStateSubtitle,
                  { color: isDarkMode ? '#6b7280' : '#94a3b8' }
                ]}>
                  {isActiveToday ? 'add your tasks for today!' : isTomorrow ? 'add your tasks for tomorrow!' : 'add your tasks for this date!'}
                </Text>
              </View>
            )}
            contentContainerStyle={{  
              flexGrow: 1,
              padding: 12,  
              paddingBottom: 16 + 56 + insets.bottom  
            }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'on-drag' : 'none'}
          />

          {/* DATE PILLS — only shown when navigated for today */}
          {showDetailsHint && orderedTasks.length > 0 && (
            <View style={styles.hintWrap}>
              <Feather
                name="info"
                size={12}
                color={isDarkMode ? '#6b7280' : '#94a3b8'}
              />
              <Text style={[styles.hintText, { color: isDarkMode ? '#6b7280' : '#94a3b8' }]}>
                Hold a task or tap › for details
              </Text>
              <Pressable onPress={dismissDetailsHint} hitSlop={10} style={styles.hintClose}>
                <Feather name="x" size={12} color={isDarkMode ? '#6b7280' : '#94a3b8'} />
              </Pressable>
            </View>
          )}
          {isTodayScreen && (
            <View style={styles.pillWrap}>
              <View style={styles.pillRow}>
                <PressableScale
                  onPress={() => {
                    selectionHaptic();
                    setIsCustom(false);
                    setShowCustomPicker(false);
                    setIsTomorrow(prev => !prev);
                  }}
                  rippleColor="transparent"
                  style={[
                    styles.datePill,
                    isTomorrow
                      ? { backgroundColor: isDarkMode ? '#1e3a5f' : '#dbeafe', borderColor: isDarkMode ? '#3b82f6' : '#93c5fd' }
                      : { backgroundColor: isDarkMode ? '#1f2937' : '#f1f5f9', borderColor: isDarkMode ? '#374151' : '#e2e8f0' },
                  ]}
                >
                  <Feather
                    name="clock"
                    size={13}
                    color={isTomorrow
                      ? (isDarkMode ? '#93c5fd' : '#2563eb')
                      : (isDarkMode ? '#9ca3af' : '#64748b')}
                  />
                  <Text style={[
                    styles.datePillText,
                    { color: isTomorrow
                      ? (isDarkMode ? '#93c5fd' : '#2563eb')
                      : (isDarkMode ? '#9ca3af' : '#64748b') }
                  ]}>
                    Tomorrow
                  </Text>
                </PressableScale>

                <PressableScale
                  onPress={openCustomPicker}
                  rippleColor="transparent"
                  style={[
                    styles.datePill,
                    isCustom
                      ? { backgroundColor: isDarkMode ? '#143b2f' : '#dcfce7', borderColor: isDarkMode ? '#10b981' : '#86efac' }
                      : { backgroundColor: isDarkMode ? '#1f2937' : '#f1f5f9', borderColor: isDarkMode ? '#374151' : '#e2e8f0' },
                  ]}
                >
                  <Feather
                    name="calendar"
                    size={13}
                    color={isCustom
                      ? (isDarkMode ? '#6ee7b7' : '#16a34a')
                      : (isDarkMode ? '#9ca3af' : '#64748b')}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.datePillText,
                      { color: isCustom
                        ? (isDarkMode ? '#6ee7b7' : '#16a34a')
                        : (isDarkMode ? '#9ca3af' : '#64748b') }
                    ]}
                  >
                    {isCustom ? customLabel : 'Custom'}
                  </Text>
                </PressableScale>
              </View>

              {/* {isCustom && (
                <Text style={[styles.customDateText, { color: isDarkMode ? '#9ca3af' : '#64748b' }]}>
                  Selected: {customLabel}
                </Text>
              )} */}
            </View>
          )}

          {showCustomPicker && Platform.OS !== 'web' && (
            Platform.OS === 'ios' ? (
              <View
                style={[
                  styles.iosDatePickerCard,
                  {
                    backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
                    borderColor: isDarkMode ? '#1f2937' : '#e2e8f0',
                  },
                ]}
              >
                <View style={styles.iosDatePickerHeader}>
                  <Text
                    style={[
                      styles.iosDatePickerLabel,
                      { color: isDarkMode ? '#cbd5e1' : '#475569' },
                    ]}
                  >
                    Choose a date
                  </Text>
                  <Pressable onPress={closeCustomPicker} hitSlop={8}>
                    <Text
                      style={[
                        styles.iosDatePickerDone,
                        { color: isDarkMode ? '#93c5fd' : '#2563eb' },
                      ]}
                    >
                      Done
                    </Text>
                  </Pressable>
                </View>
                <DateTimePicker
                  value={customDayKey != null ? new Date(customDayKey) : new Date(tomorrowKey)}
                  mode="date"
                  display="spinner"
                  onValueChange={handleCustomValueChange}
                  minimumDate={new Date(todayKey())}
                  style={styles.iosDatePicker}
                  themeVariant={isDarkMode ? 'dark' : 'light'}
                  accentColor={isDarkMode ? '#5a7d84' : '#8ea0b5'}
                />
              </View>
            ) : (
              <NativeDateDialog
                value={customDayKey != null ? new Date(customDayKey) : new Date(tomorrowKey)}
                onValueChange={handleCustomValueChange}
                onDismiss={handleCustomDismiss}
                minimumDate={new Date(todayKey())}
                accentColor={isDarkMode ? '#5a7d84' : '#8ea0b5'}
                dark={isDarkMode}
              />
            )
          )}

          {/* INPUT BAR — stays at the bottom, lifted by KeyboardAvoidingView */}
          <View style={[
            styles.inputBar,
            { 
              backgroundColor: 'transparent', // Make transparent to show gradient
              paddingBottom: 8
            }
          ]}>
            <PressableScale onPress={addAndStay} accessibilityRole="button" accessibilityLabel={editingId != null ? 'Save task' : 'Add task'}>
              <View style={[
                styles.addTaskIcon,
                { backgroundColor: isDarkMode ? '#0a3a4bff' : '#ebebebff' }
              ]}>
                <AnimatedFeather 
                  name="arrow-right" 
                  size={25} 
                  color={isDarkMode ? '#ffffffff' : '#606060ff'} 
                  style={animatedIconStyle}
                />
              </View>
            </PressableScale>
            <TextInput
              ref={inputRef}
              autoFocus
              value={text}
              onChangeText={setText}
              placeholder={placeholderText}
              style={[styles.input, { color: isDarkMode ? '#f9fafb' : '#111827' }]}
              returnKeyType="done"
              onSubmitEditing={addAndStayOrGoHome}
              placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
              blurOnSubmit={false}
            />
            {editingId != null && (
              <Pressable onPress={cancelEdit} hitSlop={8} style={styles.cancelEditButton}>
                <Feather name="x" size={18} color={isDarkMode ? '#94a3b8' : '#64748b'} />
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={pendingTaskDelete !== null}
        isDarkMode={isDarkMode}
        title="Delete task?"
        message={pendingTaskDelete ? `“${pendingTaskDelete.title}” will be permanently removed.` : undefined}
        confirmLabel="Delete"
        onCancel={() => setPendingTaskDelete(null)}
        onConfirm={() => {
          const pending = pendingTaskDelete;
          setPendingTaskDelete(null);
          if (!pending) return;
          deleteHaptic();
          removeTaskDb(pending.id);
          if (pending.id === editingId) {
            setEditingId(null);
            setText('');
          }
          refreshSelectedDayTasks();
        }}
      />

      <Modal
        animationType="fade"
        transparent
        visible={showHelpModal}
        onRequestClose={closeHelpModal}
      >
        <Pressable style={styles.helpModalBackdrop} onPress={closeHelpModal}>
          {/* Nested pressable swallows taps so interacting with the card
              doesn't dismiss the modal — only the backdrop does. */}
          <AnimatedPressable
            entering={HELP_CARD_ENTER}
            onPress={() => {}}
            style={[
              styles.helpModalCard,
              {
                backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
                borderColor: isDarkMode ? '#1e293b' : '#e2e8f0',
                shadowColor: isDarkMode ? '#000000' : '#0f172a',
              },
            ]}
          >
            <View style={styles.helpModalHeader}>
              <View style={[
                styles.helpModalIconWrap,
                { backgroundColor: isDarkMode ? '#451a03' : '#fef3c7' },
              ]}>
                <AntDesign
                  name="bulb"
                  size={19}
                  color="#fbbf24"
                />
              </View>
              <Text style={[styles.helpModalTitle, { color: isDarkMode ? '#f9fafb' : '#111827' }]}>
                Quick Add shortcut
              </Text>
              <Pressable onPress={closeHelpModal} hitSlop={12} style={styles.helpCloseButton}>
                <Feather name="x" size={18} color={isDarkMode ? '#94a3b8' : '#64748b'} />
              </Pressable>
            </View>

            <Text style={[styles.helpModalText, { color: isDarkMode ? '#cbd5e1' : '#475569' }]}>
              Type multiple tasks in one go by separating them with a full stop.
            </Text>
            <View style={[
              styles.helpModalExampleBox,
              { backgroundColor: isDarkMode ? '#1e293b' : '#f1f5f9' },
            ]}>
              <Text style={[styles.helpModalExample, { color: isDarkMode ? '#e2e8f0' : '#0f172a' }]}>
                Call mom. Buy milk. Send email.
              </Text>
            </View>
            <Text style={[styles.helpModalSubtext, { color: isDarkMode ? '#94a3b8' : '#64748b' }]}>
              When you submit, each sentence gets added as its own task.
            </Text>

            <Pressable
              onPress={closeHelpModal}
              style={[
                styles.helpModalPrimaryButton,
                { backgroundColor: isDarkMode ? '#2563eb' : '#1d4ed8' },
              ]}
            >
              <Text style={styles.helpModalPrimaryButtonText}>Got it</Text>
            </Pressable>
          </AnimatedPressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  headerRow: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 },
  dateHeading: {
    fontSize: 20,
    fontFamily: 'Source Serif Pro',
    fontWeight: '600',
    marginBottom: 2,
  },
  subhead: { color: '#64748b' },

  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, paddingHorizontal: 16 },
  checkbox: { 
    width: 18, 
    height: 18, 
    borderRadius: 3,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxOn: {  backgroundColor: '#AADBA3' },
  checkboxOff: { backgroundColor: '#cbd5e1' },
  title: { 
    flex: 1, 
    fontSize: 18, 
    color: '#111827',
    fontFamily:"Source Serif Pro",
    fontWeight:"300",
    fontStyle:"normal" },
  done: { opacity: 0.6, textDecorationLine: 'line-through',    color: '#94a3b8', 
 },
  deleteButton: {
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  editButton: {
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chevronButton: {
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: -4,
    opacity: 0.9,
  },
  hintWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    paddingTop: 4,
    paddingBottom: 12,
    paddingHorizontal: 16,
  },
  hintText: {
    fontSize: 12.5,
  },
  hintClose: {
    padding: 4,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelEditButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteIcon: {
    fontSize: 11,
    fontWeight: '600',
    opacity: 0.5,
  },
  sep: { height: 0.5, backgroundColor: '#f1f5f9', marginLeft: 16 },

  // bottom input bar
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    backgroundColor: 'transparent', // Changed from white to transparent
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'transparent',
    gap:8,
    marginBottom:0

  
  },
  input: {
    flex:1,
    fontSize: 16,
    borderWidth: 0,
    borderColor: '#e5e7eb',
    backgroundColor: 'transparent',

    paddingHorizontal: 12,
    paddingVertical: 15,
    color:"#111827",

  },
  // addBtn: {
  //   alignSelf: 'flex-end',
  //   marginTop: 8,
  //   backgroundColor: '#111827',
  //   paddingHorizontal: 14,
  //   paddingVertical: 10,
  //   borderRadius: 10,
  // },
  addBtnText: { color: 'white', fontSize: 16, fontWeight: '600' },
  link: { color: '#2563eb', fontSize: 16 },
  helpButton: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpModalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  helpModalCard: {
    width: '100%',
    borderRadius: 22,
    borderWidth: 1,
    padding: 22,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 10,
  },
  helpModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  helpModalIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpModalTitle: {
    flex: 1,
    fontSize: 19,
    fontWeight: '700',
    fontFamily: 'Source Serif Pro',
  },
  helpCloseButton: {
    padding: 6,
    borderRadius: 16,
  },
  helpModalText: {
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 12,
  },
  helpModalExampleBox: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  helpModalExample: {
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '600',
    fontFamily: 'Space Mono',
  },
  helpModalSubtext: {
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 18,
  },
  helpModalPrimaryButton: {
    alignSelf: 'stretch',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpModalPrimaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  addTaskIcon: {
    width: 40, // Make it bigger than checkbox (20px)
    height: 40, // Make it bigger than checkbox (20px)
    backgroundColor: '#E6E6E6',
    borderRadius: 20, // Half of width/height for perfect circle
    justifyContent: 'center',
    alignItems: 'center',

  },
   tasksList: {
    flexGrow: 1,
    padding: 10,
    

  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: 20,
    marginTop: 50,
  },
  emptyStateTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#64748b',
    marginTop: 16,
    marginBottom: 8,
    fontFamily: "Kalam",
  },
  emptyStateSubtitle: {
    fontSize: 16,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 22,
    fontFamily: "Source Serif Pro",
    fontWeight:"300",

  },

  pillWrap: {
    gap: 8,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems:'center',
    justifyContent:'flex-end',
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 2,
    gap: 8,
  },
  datePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  datePillText: {
    fontSize: 13,
  },
  customDateText: {
    paddingHorizontal: 16,
    textAlign: 'right',
    fontSize: 12,
  },
  iosDatePickerCard: {
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 6,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  iosDatePickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  iosDatePickerLabel: {
    fontSize: 13,
    fontFamily: 'Space Mono',
  },
  iosDatePickerDone: {
    fontSize: 15,
    fontWeight: '600',
  },
  iosDatePicker: {
    alignSelf: 'center',
    height: 180,
  },
});
