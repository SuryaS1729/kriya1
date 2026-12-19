// lib/date.ts
export const MS_DAY = 86400000;

export function startOfDayMs(dateOrMs: Date | number = new Date()): number {
  const x = new Date(dateOrMs);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}
