import { t } from './i18n';
import { formatDuration, Item, itemSessions, localTimestamp, parseWorkSessions, recordTaskCompletion, WorkSession } from './model';

export function isFrontmatterRunning(fm: Record<string, unknown>): boolean {
  const sessions = parseWorkSessions(fm.task_sessions, fm.task_start, fm.task_end);
  const last = sessions[sessions.length - 1];
  return !!last && last.end === null;
}
export function isTaskRunning(item: Item): boolean {
  if (item.kind !== 'task' || item.status !== 'on_going') return false;
  const sessions = itemSessions(item);
  const last = sessions[sessions.length - 1];
  return !!last && last.end === null;
}
export function workDuration(item: Item): string | null {
  if (item.kind !== 'task') return null;
  const completed = itemSessions(item).filter((s): s is { start: number; end: number } => s.end != null && s.end >= s.start);
  if (!completed.length) return null;
  const totalMs = completed.reduce((sum, s) => sum + (s.end - s.start), 0);
  return formatDuration(totalMs / 60000);
}
export function serializeWorkSessions(sessions: WorkSession[]): string[] {
  return sessions.map(s => `${localTimestamp(s.start)}..${s.end != null ? localTimestamp(s.end) : ''}`);
}
export function syncWorkFields(fm: Record<string, unknown>, sessions: WorkSession[]) {
  fm.task_sessions = sessions.length ? serializeWorkSessions(sessions) : null;
  delete fm.task_start;
  delete fm.task_end;
}

/** Convert legacy work bounds only when the task is saved. */
export function migrateWorkFields(fm: Record<string, unknown>) {
  if (!Object.hasOwn(fm,'task_start') && !Object.hasOwn(fm,'task_end')) return;
  if (fm.task_sessions == null && fm.task_start) {
    const sessions = parseWorkSessions(null, fm.task_start, fm.task_end);
    if (!sessions.length || (fm.task_end && sessions[0].end === null)) return;
    syncWorkFields(fm, sessions);
    return;
  }
  delete fm.task_start;
  delete fm.task_end;
}

export function pauseWork(fm: Record<string, unknown>, now = Date.now()) {
  const sessions = parseWorkSessions(fm.task_sessions, fm.task_start, fm.task_end);
  const last = sessions[sessions.length - 1];
  if (!last || last.end !== null) throw new Error(t("実行中のタスクを選び直してください。"));
  if (now < last.start) throw new Error(t("作業終了が開始時刻より前になっています。"));
  last.end = now;
  syncWorkFields(fm, sessions);
}
/** Keep actual work sessions and timestamps consistent with status transitions. */
export function recordWorkStatus(fm: Record<string, unknown>, previous: unknown, now = Date.now()) {
  const sessions = parseWorkSessions(fm.task_sessions, fm.task_start, fm.task_end);
  const last = sessions.at(-1);
  if (fm.status === 'todo') {
    sessions.length = 0;
  } else if (fm.status === 'on_going') {
    if (last?.end === null) {
      if (last.start > now) throw new Error(t("作業開始が現在より後になっています。"));
    } else {
      sessions.push({ start: now, end: null });
    }
  } else if (last?.end === null) {
    if (now < last.start) throw new Error(t("作業終了が開始時刻より前になっています。"));
    last.end = now;
  }
  syncWorkFields(fm, sessions);
  recordTaskCompletion(fm, previous, now);
}
