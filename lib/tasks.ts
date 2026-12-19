import { getDb } from './db';
import { removeRemindersForTask } from './reminders';
import { getLinkedText } from './progress';

export type Task = {
  id: number;
  title: string;
  completed: boolean;        // exposed as boolean in JS
  created_at: number;        // epoch ms
  completed_at: number | null;
  shloka_id: number | null;  // optional link to the shloka at completion time
  day_key?: number;
  description: string | null;
};

type Row = {
  id: number;
  title: string;
  completed: number;         // 0/1 in SQLite
  created_at: number;
  completed_at: number | null;
  shloka_id: number | null;
  day_key: number;
  description: string | null;
};

const TASK_COLS = 'id, title, completed, created_at, completed_at, shloka_id, day_key, description';

const progressListeners = new Set<() => void>();

export function onTaskProgressChange(listener: () => void) {
  progressListeners.add(listener);
}

function notifyProgressChange() {
  progressListeners.forEach((fn) => fn());
}

function mapRows(rows: Row[]): Task[] {
  return rows.map((r) => ({ ...r, completed: !!r.completed }));
}

export function getAllTasks(): Task[] {
  try {
    const db = getDb();
    const rows = db.getAllSync<Row>(`SELECT ${TASK_COLS} FROM tasks ORDER BY id DESC`);
    return mapRows(rows);
  } catch {
    return [];
  }
}

/**
 * Loads all incomplete tasks plus at most `completedLimit` recently completed
 * tasks — avoids hydrating thousands of archived completed rows into JS only
 * to slice them away in the "All Tasks" view.
 */
export function getAllTasksWindow(completedLimit: number): Task[] {
  try {
    const db = getDb();
    const incomplete = db.getAllSync<Row>(
      `SELECT ${TASK_COLS} FROM tasks WHERE completed = 0 ORDER BY id DESC`
    );
    const completed = db.getAllSync<Row>(
      `SELECT ${TASK_COLS} FROM tasks WHERE completed = 1 ORDER BY id DESC LIMIT ?`,
      [completedLimit]
    );
    return mapRows([...incomplete, ...completed]);
  } catch {
    return [];
  }
}

export function insertTaskForDay(
  title: string,
  dayKey: number,
  shlokaId: number | null = null
) {
  const db = getDb();
  const now = Date.now();
  db.runSync(
    'INSERT INTO tasks (title, completed, created_at, completed_at, shloka_id, day_key) VALUES (?, 0, ?, NULL, ?, ?)',
    [title.trim(), now, shlokaId, dayKey]
  );
}

export function insertTasksForDay(
  titles: string[],
  dayKey: number,
  shlokaId: number | null = null
) {
  if (titles.length === 0) return;
  if (titles.length === 1) {
    insertTaskForDay(titles[0], dayKey, shlokaId);
    return;
  }
  const db = getDb();
  const now = Date.now();
  db.withTransactionSync(() => {
    const stmt = db.prepareSync(
      'INSERT INTO tasks (title, completed, created_at, completed_at, shloka_id, day_key) VALUES (?, 0, ?, NULL, ?, ?)'
    );
    try {
      for (const title of titles) {
        stmt.executeSync([title.trim(), now, shlokaId, dayKey]);
      }
    } finally {
      stmt.finalizeSync();
    }
  });
}

export function getTasksForDay(dayKey: number): Task[] {
  try {
    const db = getDb();
    const rows = db.getAllSync<Row>(
      `SELECT ${TASK_COLS} FROM tasks WHERE day_key = ? ORDER BY id DESC`,
      [dayKey]
    );
    return mapRows(rows);
  } catch {
    return [];
  }
}

/** Tasks whose day falls in [startDayKey, endDayKey). Uses idx_tasks_day_key. */
export function getTasksBetween(startDayKey: number, endDayKey: number): Task[] {
  try {
    const db = getDb();
    const rows = db.getAllSync<Row>(
      `SELECT ${TASK_COLS} FROM tasks WHERE day_key >= ? AND day_key < ? ORDER BY id DESC`,
      [startDayKey, endDayKey]
    );
    return mapRows(rows);
  } catch {
    return [];
  }
}

export function setTaskCompleted(id: number, completed: boolean, shlokaIdWhenDone: number | null = null) {
  const db = getDb();

  if (completed) {
    const now = Date.now();
    db.runSync(
      // text_slug: the completion counts toward the text linked right now.
      'UPDATE tasks SET completed = 1, completed_at = ?, shloka_id = COALESCE(?, shloka_id), text_slug = ? WHERE id = ?',
      [now, shlokaIdWhenDone, getLinkedText(), id]
    );
  } else {
    db.runSync(
      'UPDATE tasks SET completed = 0, completed_at = NULL WHERE id = ?',
      [id]
    );
  }
  notifyProgressChange();
}

export function removeTask(id: number) {
  const db = getDb();

  removeRemindersForTask(id);
  db.runSync('DELETE FROM tasks WHERE id = ?', [id]);
  notifyProgressChange();
}

export function updateTaskTitle(id: number, title: string) {
  const db = getDb();

  db.runSync('UPDATE tasks SET title = ? WHERE id = ?', [title.trim(), id]);
}

export function updateTaskDescription(id: number, description: string) {
  const db = getDb();

  db.runSync('UPDATE tasks SET description = ? WHERE id = ?', [description, id]);
}

export function getTaskById(id: number): Task | null {
  try {
    const db = getDb();
    const row = db.getFirstSync<Row>(`SELECT ${TASK_COLS} FROM tasks WHERE id = ?`, [id]);
    if (!row) return null;
    return { ...row, completed: !!row.completed };
  } catch {
    return null;
  }
}
