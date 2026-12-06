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

export function getAllTasks(): Task[] {
  try {
    const db = getDb();
    const rows = db.getAllSync<Row>('SELECT * FROM tasks ORDER BY id DESC');
    return rows.map(r => ({ ...r, completed: !!r.completed }));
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

export function insertTask(title: string, shlokaId: number | null = null) {
  const now = Date.now();
  const dayKey = startOfDay(now);
  insertTaskForDay(title, dayKey, shlokaId);
}


function startOfDay(ms: number) {
  const d = new Date(ms);
  d.setHours(0,0,0,0);
  return d.getTime();
}

export function getTasksForDay(dayKey: number): Task[] {
  try {
    const db = getDb();
    const rows = db.getAllSync<Row>(
      'SELECT * FROM tasks WHERE day_key = ? ORDER BY id DESC',
      [dayKey]
    );
    return rows.map(r => ({ ...r, completed: !!r.completed }));
  } catch {
    return [];
  }
}

/** Tasks whose day falls in [startDayKey, endDayKey). Uses idx_tasks_day_key. */
export function getTasksBetween(startDayKey: number, endDayKey: number): Task[] {
  try {
    const db = getDb();
    const rows = db.getAllSync<Row>(
      'SELECT * FROM tasks WHERE day_key >= ? AND day_key < ? ORDER BY id DESC',
      [startDayKey, endDayKey]
    );
    return rows.map(r => ({ ...r, completed: !!r.completed }));
  } catch {
    return [];
  }
}

export function getCompletedTaskCount(): number {
  try {
    const db = getDb();
    const row = db.getFirstSync<{ c: number }>('SELECT COUNT(*) as c FROM tasks WHERE completed = 1');
    return row?.c ?? 0;
  } catch {
    return 0;
  }
}

export function getDistinctPastDays(limit = 30): { day_key: number; count: number }[] {
  try {
    const db = getDb();
    return db.getAllSync<{ day_key: number; count: number }>(
      'SELECT day_key, COUNT(*) as count FROM tasks WHERE day_key < ? GROUP BY day_key ORDER BY day_key DESC LIMIT ?',
      [startOfToday(Date.now()), limit]
    );
  } catch {
    return [];
  }
}

function startOfToday(ms: number) {
  const d = new Date(ms);
  d.setHours(0,0,0,0);
  return d.getTime();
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
}

export function removeTask(id: number) {
  const db = getDb();

  removeRemindersForTask(id);
  db.runSync('DELETE FROM tasks WHERE id = ?', [id]);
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
    const row = db.getFirstSync<Row>('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!row) return null;
    return { ...row, completed: !!row.completed };
  } catch {
    return null;
  }
}
