import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { getDb } from './db';
import { startOfDayMs } from './date';

export type TaskReminder = {
  id: number;
  task_id: number;
  day_key: number;
  hour: number;
  minute: number;
  notification_id: string | null;
};

type Row = {
  id: number;
  task_id: number;
  day_key: number;
  hour: number;
  minute: number;
  notification_id: string | null;
};

/** Distinct from the daily "plan your day" reminder type (store.ts). */
export const TASK_REMINDER_NOTIFICATION_TYPE = 'task_time_reminder';

export const ANDROID_CHANNEL_ID = 'kriyaNotificationChannel';

let channelPromise: Promise<void> | null = null;

/** Ensures the shared Android notification channel exists (cached once per session). */
export function ensureAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  if (!channelPromise) {
    channelPromise = Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: 'Kriya Daily Reminders',
      importance: AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF231F7C',
      showBadge: true,
      enableLights: true,
      enableVibrate: true,
    })
      .then(() => undefined)
      .catch(() => {
        channelPromise = null;
      });
  }
  return channelPromise;
}

type AddReminderResult =
  | { ok: true; reminder: TaskReminder }
  | { ok: false; reason: 'no-task' | 'past' | 'duplicate' | 'permission' | 'error' };

function toReminder(row: Row): TaskReminder {
  return { ...row };
}

type ReminderTask = { id: number; title: string; day_key: number };

function reminderTask(taskId: number): ReminderTask | null {
  try {
    const db = getDb();
    const row = db.getFirstSync<{ id: number; title: string; day_key: number | null; created_at: number }>(
      'SELECT id, title, day_key, created_at FROM tasks WHERE id = ?',
      [taskId]
    );
    if (!row) return null;
    const dayKey = row.day_key ? row.day_key : startOfDayMs(row.created_at);
    return { id: row.id, title: row.title, day_key: dayKey };
  } catch {
    return null;
  }
}

/** The exact moment a reminder fires: the task's day at hour:minute. */
function reminderDate(dayKey: number, hour: number, minute: number): Date {
  const d = new Date(dayKey);
  d.setHours(hour, minute, 0, 0);
  return d;
}

export function isReminderInPast(dayKey: number, hour: number, minute: number): boolean {
  return reminderDate(dayKey, hour, minute).getTime() <= Date.now();
}

export function getRemindersForTask(taskId: number): TaskReminder[] {
  try {
    const db = getDb();
    // Days before today can never fire again — keep them out of the UI.
    const rows = db.getAllSync<Row>(
      'SELECT id, task_id, day_key, hour, minute, notification_id FROM task_reminders WHERE task_id = ? AND day_key >= ? ORDER BY hour, minute, id',
      [taskId, startOfDayMs()]
    );
    return rows.map(toReminder);
  } catch {
    return [];
  }
}

/** Drops reminders whose day is behind us — they can never fire again. */
function pruneExpiredReminders(): void {
  try {
    const db = getDb();
    const cutoff = startOfDayMs();
    const stale = db.getAllSync<{ notification_id: string | null }>(
      'SELECT notification_id FROM task_reminders WHERE day_key < ?',
      [cutoff]
    );
    if (stale.length === 0) return;
    db.runSync('DELETE FROM task_reminders WHERE day_key < ?', [cutoff]);
    stale.forEach(row => {
      void cancelNotification(row.notification_id);
    });
  } catch {
    // Nothing to prune.
  }
}

async function scheduleTaskNotification(
  taskId: number,
  taskTitle: string,
  dayKey: number,
  hour: number,
  minute: number
): Promise<string | null> {
  try {
    const date = reminderDate(dayKey, hour, minute);
    if (date.getTime() <= Date.now()) return null;

    await ensureAndroidNotificationChannel();

    return await Notifications.scheduleNotificationAsync({
      content: {
        title: taskTitle,
        body: "It's time for this task.",
        data: { type: TASK_REMINDER_NOTIFICATION_TYPE, taskId },
        sound: true,
        ...(Platform.OS === 'android' && {
          color: '#1e40afff',
        }),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date,
        ...(Platform.OS === 'android' && { channelId: ANDROID_CHANNEL_ID }),
      },
    });
  } catch {
    return null;
  }
}

async function cancelNotification(notificationId: string | null) {
  if (!notificationId) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
  } catch {
    // Already fired or already cancelled — nothing to do.
  }
}

export async function addTaskReminder(
  taskId: number,
  hour: number,
  minute: number
): Promise<AddReminderResult> {
  try {
    const task = reminderTask(taskId);
    if (!task) return { ok: false, reason: 'no-task' };

    if (isReminderInPast(task.day_key, hour, minute)) {
      return { ok: false, reason: 'past' };
    }

    if (getRemindersForTask(taskId).some(r => r.hour === hour && r.minute === minute)) {
      return { ok: false, reason: 'duplicate' };
    }

    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== 'granted') return { ok: false, reason: 'permission' };

    const notificationId = await scheduleTaskNotification(taskId, task.title, task.day_key, hour, minute);
    if (!notificationId) {
      return { ok: false, reason: 'error' };
    }

    const db = getDb();
    const result = db.runSync(
      'INSERT INTO task_reminders (task_id, day_key, hour, minute, notification_id) VALUES (?, ?, ?, ?, ?)',
      [taskId, task.day_key, hour, minute, notificationId]
    );

    const reminder: TaskReminder = {
      id: result.lastInsertRowId,
      task_id: taskId,
      day_key: task.day_key,
      hour,
      minute,
      notification_id: notificationId,
    };

    return { ok: true, reminder };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

export async function removeTaskReminder(reminderId: number): Promise<void> {
  try {
    const db = getDb();
    const row = db.getFirstSync<Row>(
      'SELECT id, task_id, day_key, hour, minute, notification_id FROM task_reminders WHERE id = ?',
      [reminderId]
    );
    if (!row) return;
    db.runSync('DELETE FROM task_reminders WHERE id = ?', [reminderId]);
    await cancelNotification(row.notification_id);
  } catch {
    // Nothing to clean up.
  }
}

/** Called from tasks.removeTask — keeps the DB and OS queues in sync. */
export function removeRemindersForTask(taskId: number): void {
  try {
    const db = getDb();
    const rows = db.getAllSync<{ notification_id: string | null }>(
      'SELECT notification_id FROM task_reminders WHERE task_id = ?',
      [taskId]
    );
    if (rows.length === 0) return;
    db.runSync('DELETE FROM task_reminders WHERE task_id = ?', [taskId]);
    rows.forEach(row => {
      void cancelNotification(row.notification_id);
    });
  } catch {
    // Nothing to clean up.
  }
}

/**
 * Re-arms every stored reminder in one batched pass (single JOIN query, single
 * permission/channel check, single SQLite transaction).
 */
export async function rescheduleTaskReminders(): Promise<void> {
  try {
    pruneExpiredReminders();
    const db = getDb();
    const rows = db.getAllSync<Row & { task_title: string }>(
      `SELECT r.id, r.task_id, r.day_key, r.hour, r.minute, r.notification_id, t.title AS task_title
       FROM task_reminders r
       INNER JOIN tasks t ON t.id = r.task_id
       ORDER BY r.day_key, r.hour, r.minute, r.id`
    );
    if (rows.length === 0) return;

    const { status } = await Notifications.getPermissionsAsync();
    const granted = status === 'granted';
    if (granted) {
      await ensureAndroidNotificationChannel();
    }

    const updates: [string | null, number][] = [];
    for (const row of rows) {
      await cancelNotification(row.notification_id);
      const notificationId = granted
        ? await scheduleTaskNotification(row.task_id, row.task_title, row.day_key, row.hour, row.minute)
        : null;
      updates.push([notificationId, row.id]);
    }

    db.withTransactionSync(() => {
      const stmt = db.prepareSync('UPDATE task_reminders SET notification_id = ? WHERE id = ?');
      try {
        for (const [notificationId, id] of updates) {
          stmt.executeSync([notificationId, id]);
        }
      } finally {
        stmt.finalizeSync();
      }
    });
  } catch {
    // Leave rows untouched; the next focus/refresh retries.
  }
}
