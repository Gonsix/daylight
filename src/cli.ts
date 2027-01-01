import type { CliData, CliFlags } from 'obsidian';
import { taskValues, type TaskInput } from './create';
import { parseReminderMinute, isReminderMinute, validateEvent, type EventInput } from './event';
import { dateTime, dayKey, isActive, isStatus, moveDay, STATUS, timeLabel, validDay, type Kind } from './model';
import type { DaylightStore } from './store';

// Like Obsidian's own commands, the CLI speaks English whatever the interface language is.
const ALL_DAY = 'all-day';
const common: CliFlags = {
  project: { value: '<name|path>', description: 'Active project, by title or note path (default: none)' },
  memo: { value: '<text>', description: 'Memo added under "## Notes"; \\n starts a new line (default: none)' },
  google: { value: 'true|false', description: 'Sync this item with Google (default: true while connected)' },
  format: { value: 'text|json', description: 'Output format (default: text)' },
};
export const TASK_FLAGS: CliFlags = {
  title: { value: '<text>', description: 'Task title', required: true },
  status: { value: Object.keys(STATUS).join('|'), description: 'Status (default: todo)' },
  date: { value: '<YYYY-MM-DD|today|tomorrow|none>', description: 'Target date (default: none, unscheduled)' },
  due: { value: '<YYYY-MM-DD [HH:MM]|today|tomorrow>', description: 'Deadline; the time is optional (default: none)' },
  parent: { value: '<name|path>', description: 'Active parent task, by title or note path (default: none)' },
  ...common,
};
export const EVENT_FLAGS: CliFlags = {
  title: { value: '<text>', description: 'Event title', required: true },
  date: { value: '<YYYY-MM-DD|today|tomorrow>', description: 'Day used when start has no date (default: today)' },
  start: { value: '<HH:MM|YYYY-MM-DD HH:MM>', description: 'Start; a date with all-day (default: 09:00)' },
  end: { value: '<HH:MM|YYYY-MM-DD HH:MM>', description: 'End; the last day, inclusive, with all-day (default: 1 hour after start)' },
  [ALL_DAY]: { description: 'Create an all-day event' },
  reminders: { value: '<minutes,...|none>', description: 'Minutes before the start, such as 10,60 (default: the reminder in settings)' },
  ...common,
};

/**
 * Obsidian passes every argument through, including misspelled ones and the rest of
 * an unquoted value. Reject those so a wrong item is never created and sent to Google.
 */
function read(params: CliData, flags: CliFlags) {
  const unknown = Object.keys(params).filter(key => key !== 'vault' && !Object.hasOwn(flags, key));
  if (unknown.length) {
    throw new Error(`Unknown parameter: ${unknown.join(', ')}. Quote values with spaces, such as title="My title". Available: ${Object.keys(flags).join(', ')}`);
  }
  return (key: string) => params[key]?.trim() ?? '';
}
function bool(value: string, name: string): boolean | undefined {
  if (!value) return undefined;
  if (value !== 'true' && value !== 'false') throw new Error(`${name} must be true or false.`);
  return value === 'true';
}
function outputFormat(value: string): boolean {
  if (value && value !== 'text' && value !== 'json') throw new Error('format must be text or json.');
  return value === 'json';
}
function day(value: string, name: string): string {
  if (value === 'today') return dayKey();
  if (value === 'tomorrow') return moveDay(dayKey(), 1);
  if (!validDay(value)) throw new Error(`${name} must be a date such as 2027-01-05, today or tomorrow.`);
  return value;
}
/** Local date and time as YYYY-MM-DDTHH:MM. A bare time belongs to `base`. */
function moment(value: string, name: string, base = ''): string {
  const timeOnly = /^\d{1,2}:\d{2}$/.test(value);
  const text = timeOnly && base ? `${base}T${value.padStart(5, '0')}` : value.replace(/^(\S+)\s+(\S+)$/, '$1T$2');
  const time = dateTime(text);
  if (time === null) {
    throw new Error(`${name} must be ${base ? 'a time such as 14:00 or ' : ''}a local date and time such as "2027-01-05 14:00".`);
  }
  return text;
}
const same = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
/** Offer the same candidates as the create forms, and never guess between several. */
function find(store: DaylightStore, kind: 'project' | 'task', value: string, name: string): string {
  if (!value) return '';
  const wanted = value.replace(/^\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]$/, '$1').replace(/\.md$/, '');
  const items = store.items().filter(item => item.kind === kind && isActive(item) && (kind === 'task' || !item.archived));
  const stem = (path: string) => path.replace(/\.md$/, '');
  const exact = items.find(item => same(stem(item.path), wanted));
  if (exact) return exact.path;
  const matches = items.filter(item => same(item.title, wanted) || same(stem(item.path).split('/').at(-1) ?? '', wanted));
  if (matches.length === 1) return matches[0].path;
  if (matches.length) throw new Error(`Several ${kind}s match ${name}="${value}". Use a path: ${matches.map(item => item.path).join(', ')}`);
  const known = kind === 'project' ? ` Active projects: ${items.map(item => item.title).join(', ') || 'none'}` : '';
  throw new Error(`No active ${kind} matches ${name}="${value}".${known}`);
}
const memoText = (value: string) => value.replace(/\\n/g, '\n').replace(/\\t/g, '\t');

export function taskInput(store: DaylightStore, get: (key: string) => string): TaskInput {
  const status = get('status') || 'todo', date = get('date') || 'none', due = get('due');
  if (!isStatus(status)) throw new Error(`status must be one of ${Object.keys(STATUS).join(', ')}.`);
  return {
    title: get('title'), status, targetDate: date === 'none' ? '' : day(date, 'date'),
    due: due && (/[\sT:]/.test(due) ? moment(due, 'due') : day(due, 'due')), memo: memoText(get('memo')),
    projectPath: find(store, 'project', get('project'), 'project'),
    parentPath: find(store, 'task', get('parent'), 'parent'),
  };
}
function eventTimes(get: (key: string) => string, allDay: boolean) {
  const date = get('date'), from = get('start'), to = get('end');
  if (date && /^(\d{4}-|today$|tomorrow$)/.test(from)) throw new Error('Use either date or a start that includes the date, not both.');
  const base = day(date || 'today', 'date');
  if (allDay) {
    if (/:/.test(from + to)) throw new Error('With all-day, start and end must be dates without times.');
    const start = from ? day(from, 'start') : base;
    return { start, end: to ? day(to, 'end') : start };
  }
  if (validDay(from) || validDay(to)) throw new Error('start and end need a time. Add all-day for an event without times.');
  const start = moment(from || '09:00', 'start', base);
  if (to) return { start, end: moment(to, 'end', start.slice(0, 10)) };
  const end = dateTime(start)! + 3_600_000;
  return { start, end: `${dayKey(end)}T${timeLabel(end)}` };
}
function reminders(value: string): Pick<EventInput, 'reminderMinutes' | 'remindersEnabled'> {
  if (!value) return { remindersEnabled: true };
  if (value === 'none') return { remindersEnabled: false };
  const minutes = value.split(',').map(parseReminderMinute);
  if (!minutes.every(isReminderMinute)) throw new Error('reminders must be whole minutes such as 10 or 10,60, or none.');
  return { remindersEnabled: true, reminderMinutes: minutes };
}
export function eventInput(store: DaylightStore, get: (key: string) => string): EventInput {
  const allDay = bool(get(ALL_DAY), ALL_DAY) ?? false;
  return {
    title: get('title'), allDay, ...eventTimes(get, allDay), ...reminders(get('reminders')),
    memo: memoText(get('memo')), projectPath: find(store, 'project', get('project'), 'project'),
  };
}

/** Same rule as the forms: on by default while syncing, unavailable otherwise. */
function googleSync(store: DaylightStore, value: string) {
  const available = store.google?.defaultSync(), asked = bool(value, 'google');
  if (asked && available === undefined) throw new Error('Google sync is not running. Connect it in Settings → Daylight, or leave out google=true.');
  const sync = available === undefined ? false : asked ?? available;
  return { sync, google: sync ? 'queued' : available === undefined ? 'not connected' : 'off' };
}
function report(json: boolean, kind: Kind, details: Record<string, unknown>) {
  if (json) return JSON.stringify({ created: kind, ...details });
  const lines = Object.entries(details).filter(([, value]) => value !== null && value !== '' && value !== false)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`);
  return [`Created ${kind}`, ...lines].join('\n');
}

export async function addTask(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, TASK_FLAGS), json = outputFormat(get('format')), input = taskInput(store, get);
  const values = taskValues(input), { sync, google } = googleSync(store, get('google'));
  const file = await store.createTask(input, sync);
  return report(json, 'task', {
    title: values.title, path: file.path, status: values.status, date: values.target_date, due: values.due,
    project: input.projectPath || null, parent: input.parentPath || null, google,
  });
}
export async function addEvent(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, EVENT_FLAGS), json = outputFormat(get('format')), input = eventInput(store, get);
  const values = validateEvent(input), { sync, google } = googleSync(store, get('google'));
  const file = await store.createEvent(input, sync);
  return report(json, 'event', {
    title: values.title, path: file.path,
    // All-day input dates are inclusive; report them as they were asked for.
    start: input.allDay ? input.start : values.start, end: input.allDay ? input.end : values.end, allDay: !!input.allDay,
    reminders: input.remindersEnabled === false ? 'none' : values.reminderMinutes ?? [store.defaultReminderMinutes],
    project: input.projectPath || null, google,
  });
}
