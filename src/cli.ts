import type { CliData, CliFlags } from 'obsidian';
import { taskValues, type TaskInput } from './create';
import { allDayDates, parseReminderMinute, isReminderMinute, validateEvent, type EventInput } from './event';
import { dateTime, dayKey, dayStart, dueLabel, hasSchedule, isActive, isStatus, localTimestamp, moveDay, STATUS, timeLabel, validDay, type Item, type Kind } from './model';
import type { DaylightStore } from './store';
import type { PropertyChanges } from './task';
import { valueText } from './value';

// Like Obsidian's own commands, the CLI speaks English whatever the interface language is.
const ALL_DAY = 'all-day';
const STATUSES = Object.keys(STATUS).join('|');
const EVENT_DAY = '<YYYY-MM-DD|today|tomorrow>', TASK_DAY = '<YYYY-MM-DD|today|tomorrow|none>', EVENT_TIME = '<HH:MM|YYYY-MM-DD HH:MM>';
const common: CliFlags = {
  project: { value: '<name|path>', description: 'Active project, by title or note path (default: none)' },
  memo: { value: '<text>', description: 'Memo added under "## Notes"; \\n starts a new line (default: none)' },
  google: { value: 'true|false', description: 'Sync this item with Google (default: true while connected)' },
  format: { value: 'text|json', description: 'Output format (default: text)' },
};
export const TASK_FLAGS: CliFlags = {
  title: { value: '<text>', description: 'Task title', required: true },
  status: { value: STATUSES, description: 'Status (default: todo)' },
  date: { value: TASK_DAY, description: 'Target date (default: none, unscheduled)' },
  due: { value: '<YYYY-MM-DD [HH:MM]|today|tomorrow>', description: 'Deadline; the time is optional (default: none)' },
  parent: { value: '<name|path>', description: 'Active parent task, by title or note path (default: none)' },
  ...common,
};
export const EVENT_FLAGS: CliFlags = {
  title: { value: '<text>', description: 'Event title', required: true },
  date: { value: EVENT_DAY, description: 'Day used when start has no date (default: today)' },
  start: { value: EVENT_TIME, description: 'Start; a date with all-day (default: 09:00)' },
  end: { value: EVENT_TIME, description: 'End; the last day, inclusive, with all-day (default: 1 hour after start)' },
  [ALL_DAY]: { description: 'Create an all-day event' },
  reminders: { value: '<minutes,...|none>', description: 'Minutes before the start, such as 10,60 (default: the reminder in settings)' },
  ...common,
};
const format = common.format;
export const TASKS_FLAGS: CliFlags = {
  status: { value: `active|all|${STATUSES}`, description: 'Status; active leaves out done and cancelled (default: active)' },
  date: { value: TASK_DAY, description: 'Target date; none lists unscheduled tasks (default: any)' },
  until: { value: EVENT_DAY, description: 'Target date on or before this day, including overdue tasks' },
  project: { value: '<name|path>', description: 'Project, by title or note path' },
  search: { value: '<text>', description: 'Text in the title' },
  format,
};
export const EVENTS_FLAGS: CliFlags = {
  date: { value: EVENT_DAY, description: 'Day to list (default: today)' },
  from: { value: EVENT_DAY, description: 'First day of a range, instead of date' },
  to: { value: EVENT_DAY, description: 'Last day of a range, inclusive (default: same as from)' },
  project: TASKS_FLAGS.project, search: TASKS_FLAGS.search, format,
};
const taskRef = { value: '<name|path>', description: 'Task to change, by title or note path', required: true };
const memo = { value: '<text>', description: 'Memo to append under "## Notes"; \\n starts a new line' };
export const UPDATE_TASK_FLAGS: CliFlags = {
  task: taskRef,
  title: { value: '<text>', description: 'New title' },
  status: { value: STATUSES, description: 'New status' },
  date: { value: TASK_DAY, description: 'New target date; none clears it' },
  due: { value: '<YYYY-MM-DD [HH:MM]|today|tomorrow|none>', description: 'New deadline; none clears it' },
  project: { value: '<name|path|none>', description: 'New active project; none clears it' },
  parent: { value: '<name|path|none>', description: 'New active parent task; none clears it' },
  memo, format,
};
export const COMPLETE_TASK_FLAGS: CliFlags = { task: { ...taskRef, description: 'Task to complete, by title or note path' }, memo, format };
export const UPDATE_EVENT_FLAGS: CliFlags = {
  event: { value: '<name|path>', description: 'Event to change, by title or note path', required: true },
  title: { value: '<text>', description: 'New title' },
  date: { value: EVENT_DAY, description: 'Move to this day, keeping the times' },
  start: { value: EVENT_TIME, description: 'New start; the length stays the same unless end is given' },
  end: { value: EVENT_TIME, description: 'New end; the last day, inclusive, for an all-day event' },
  [ALL_DAY]: { value: 'true|false', description: 'Change to all-day, or back to timed together with start' },
  reminders: { value: '<minutes,...|none|default>', description: 'New reminders; default uses the setting' },
  project: UPDATE_TASK_FLAGS.project, memo, format,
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
/**
 * Look among active items, the same candidates as the create forms, and never guess between several.
 * `inactive` also accepts finished items when no active one matches.
 */
function find(store: DaylightStore, kind: Kind, value: string, name: string, inactive = false): string {
  if (!value) return '';
  const wanted = value.replace(/^\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]$/, '$1').replace(/\.md$/, '');
  const all = store.items().filter(item => item.kind === kind);
  const items = all.filter(item => isActive(item) && (kind !== 'project' || !item.archived));
  const stem = (path: string) => path.replace(/\.md$/, '');
  for (const pool of inactive ? [items, all] : [items]) {
    const exact = pool.find(item => same(stem(item.path), wanted));
    if (exact) return exact.path;
    const matches = pool.filter(item => same(item.title, wanted) || same(stem(item.path).split('/').at(-1) ?? '', wanted));
    if (matches.length === 1) return matches[0].path;
    if (matches.length) {
      const shown = matches.slice(0, 20).map(item => item.path).join(', ');
      throw new Error(`Several ${kind}s match ${name}="${value}". Use a path: ${shown}${matches.length > 20 ? `, and ${matches.length - 20} more` : ''}`);
    }
  }
  const known = kind === 'project' ? ` Active projects: ${items.map(item => item.title).join(', ') || 'none'}` : '';
  throw new Error(`No ${inactive ? '' : 'active '}${kind} matches ${name}="${value}".${known}`);
}
const memoText = (value: string) => value.replace(/\\n/g, '\n').replace(/\\t/g, '\t');

function deadline(value: string) { return /[\sT:]/.test(value) ? moment(value, 'due') : day(value, 'due'); }
function statusValue(value: string) {
  if (!isStatus(value)) throw new Error(`status must be one of ${Object.keys(STATUS).join(', ')}.`);
  return value;
}

export function taskInput(store: DaylightStore, get: (key: string) => string): TaskInput {
  const status = get('status') || 'todo', date = get('date') || 'none', due = get('due');
  return {
    title: get('title'), status: statusValue(status), targetDate: date === 'none' ? '' : day(date, 'date'),
    due: due && deadline(due), memo: memoText(get('memo')),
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
function report(json: boolean, kind: Kind, details: Record<string, unknown>, action: 'created' | 'updated' = 'created') {
  if (json) return JSON.stringify({ [action]: kind, ...details });
  const lines = Object.entries(details).filter(([, value]) => value !== null && value !== '' && value !== false)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`);
  return [`${action === 'created' ? 'Created' : 'Updated'} ${kind}`, ...lines].join('\n');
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

/** A list prints one item per line as text, and an array as JSON. */
function listing(json: boolean, kind: Kind, rows: Record<string, unknown>[], line: (row: Record<string, unknown>) => unknown[]) {
  if (json) return JSON.stringify(rows);
  if (!rows.length) return `No ${kind}s found.`;
  return rows.map(row => line(row).filter(Boolean).join(' | ')).join('\n');
}
function filters(store: DaylightStore, get: (key: string) => string) {
  const project = find(store, 'project', get('project'), 'project', true), search = get('search').normalize('NFC').toLowerCase();
  return (item: Item) => (!project || item.projectPath === project) && item.title.normalize('NFC').toLowerCase().includes(search);
}
export async function listTasks(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, TASKS_FLAGS), json = outputFormat(get('format')), matches = filters(store, get);
  const status = get('status') || 'active', date = get('date'), until = get('until') && day(get('until'), 'until');
  if (date && until) throw new Error('Use either date or until, not both.');
  if (status !== 'active' && status !== 'all') statusValue(status);
  const target = date && date !== 'none' ? day(date, 'date') : '';
  const rows = store.items().filter(item => item.kind === 'task' && matches(item)
    && (status === 'all' || (status === 'active' ? isActive(item) : item.status === status))
    && (!date || item.targetDate === target) && (!until || (!!item.targetDate && item.targetDate <= until)))
    .sort((a, b) => (a.targetDate || '9999').localeCompare(b.targetDate || '9999') || a.title.localeCompare(b.title))
    .map(item => ({
      title: item.title, path: item.path, status: item.status, date: item.targetDate || null, due: dueLabel(item) || null,
      project: item.projectLabel || null, parent: item.parentTaskLabel || null,
      completed: item.completedAt == null ? null : localTimestamp(item.completedAt),
    }));
  return listing(json, 'task', rows, row => [row.date ?? 'unscheduled', row.status, row.title, row.due && `due ${valueText(row.due)}`, row.project, row.path]);
}
export async function listEvents(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, EVENTS_FLAGS), json = outputFormat(get('format')), matches = filters(store, get);
  if (get('date') && (get('from') || get('to'))) throw new Error('Use either date or from and to, not both.');
  if (get('to') && !get('from')) throw new Error('to needs from.');
  const first = day(get('from') || get('date') || 'today', get('from') ? 'from' : 'date'), last = get('to') ? day(get('to'), 'to') : first;
  if (last < first) throw new Error('to must not be before from.');
  const start = dayStart(first), end = dayStart(moveDay(last, 1));
  const rows = store.items().filter(item => item.kind === 'event' && hasSchedule(item) && item.start! < end && item.end! > start && matches(item))
    .sort((a, b) => a.start! - b.start! || a.title.localeCompare(b.title))
    .map(item => {
      const range = { start: localTimestamp(item.start!), end: localTimestamp(item.end!) };
      return { title: item.title, path: item.path, ...(item.allDay ? allDayDates(range.start, range.end) : range), allDay: !!item.allDay, project: item.projectLabel || null };
    });
  return listing(json, 'event', rows, row => [`${valueText(row.start)} - ${valueText(row.end)}`, row.allDay && 'all-day', row.title, row.project, row.path]);
}

const noteLink = (path: string) => path ? `[[${path.replace(/\.md$/, '')}]]` : null;
const cleared = (value: string) => value === 'none' ? '' : value;
async function changeTask(store: DaylightStore, get: (key: string) => string, json: boolean, path: string, changes: PropertyChanges, title?: string) {
  const text = memoText(get('memo')), edits = Object.keys(changes).length > 0 || title !== undefined;
  if (!edits && !text) throw new Error('Nothing to change. Give at least one parameter besides task.');
  // Notes are never sent, and the link is looked up before a new title or date renames the file.
  const google = edits ? store.google?.syncState(path) ?? 'not connected' : 'not sent';
  const file = edits ? await store.updateTask(await store.loadTask(path), changes, title) : { path };
  if (text) await store.memo(file.path, text);
  const { title: name, properties: saved } = await store.loadTask(file.path);
  return report(json, 'task', {
    title: name, path: file.path, status: saved.status, date: saved.target_date ?? null, due: saved.due ?? null,
    project: saved.project ?? null, parent: saved.parent_task ?? null, completed: saved['completed at'] ?? null, google,
  }, 'updated');
}
export async function updateTask(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, UPDATE_TASK_FLAGS), json = outputFormat(get('format')), path = find(store, 'task', get('task'), 'task', true);
  if (!path) throw new Error('task must not be empty.');
  const changes: PropertyChanges = {}, date = get('date'), due = get('due'), project = get('project'), parent = get('parent');
  if (get('status')) changes.status = statusValue(get('status'));
  if (date) changes.target_date = date === 'none' ? null : day(date, 'date');
  if (due) changes.due = due === 'none' ? null : deadline(due);
  if (project) changes.project = noteLink(find(store, 'project', cleared(project), 'project'));
  if (parent) changes.parent_task = noteLink(find(store, 'task', cleared(parent), 'parent'));
  return changeTask(store, get, json, path, changes, get('title') || undefined);
}
export async function completeTask(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, COMPLETE_TASK_FLAGS), json = outputFormat(get('format')), path = find(store, 'task', get('task'), 'task', true);
  if (!path) throw new Error('task must not be empty.');
  if (store.items().find(item => item.path === path)?.status === 'done') throw new Error(`The task is already done: ${path}`);
  return changeTask(store, get, json, path, { status: 'done' });
}

/** Times after an update. Whatever is not given stays, and moving the start keeps the length. */
export function changedTimes(current: EventInput, get: (key: string) => string, allDay: boolean): { start: string; end: string } {
  const date = get('date'), from = get('start'), to = get('end');
  if (date && /^(\d{4}-|today$|tomorrow$)/.test(from)) throw new Error('Use either date or a start that includes the date, not both.');
  const dates = allDayDates(current.start, current.end), base = date ? day(date, 'date') : dates.start;
  if (allDay) {
    if (/:/.test(from + to)) throw new Error('For an all-day event, start and end must be dates without times.');
    const start = from ? day(from, 'start') : base;
    const length = Math.round((dayStart(dates.end) - dayStart(dates.start)) / 86_400_000);
    return { start, end: to ? day(to, 'end') : moveDay(start, length) };
  }
  if (validDay(from) || validDay(to)) throw new Error('start and end need a time. Use date to move the event to another day.');
  if (current.allDay && !from) throw new Error('Give a start time to change an all-day event to a timed one.');
  const start = moment(from || current.start.slice(11), 'start', base);
  if (to) {
    const end = moment(to, 'end', start.slice(0, 10));
    // A bare end time of an event that already runs past midnight stays on the following day.
    const overnight = !current.allDay && current.end.slice(0, 10) > current.start.slice(0, 10);
    const bare = !/^\d{4}-/.test(to);
    return { start, end: bare && overnight && end <= start ? `${moveDay(end.slice(0, 10), 1)}${end.slice(10)}` : end };
  }
  const length = current.allDay ? 3_600_000 : dateTime(current.end)! - dateTime(current.start)!;
  const end = dateTime(start)! + length;
  return { start, end: `${dayKey(end)}T${timeLabel(end)}` };
}
export async function updateEvent(store: DaylightStore, params: CliData): Promise<string> {
  const get = read(params, UPDATE_EVENT_FLAGS), json = outputFormat(get('format')), path = find(store, 'event', get('event'), 'event');
  if (!path) throw new Error('event must not be empty.');
  const edited = Object.keys(UPDATE_EVENT_FLAGS).filter(key => !['event', 'format'].includes(key) && get(key));
  if (!edited.length) throw new Error('Nothing to change. Give at least one parameter besides event.');
  const snapshot = await store.loadEvent(path), current = snapshot.input;
  const allDay = bool(get(ALL_DAY), ALL_DAY) ?? !!current.allDay, project = get('project'), alerts = get('reminders');
  const retimed = ['date', 'start', 'end', ALL_DAY].some(key => get(key));
  const input: EventInput = {
    ...current, title: get('title') || current.title, allDay, memo: memoText(get('memo')),
    ...(retimed ? changedTimes(current, get, allDay) : {}),
    ...(alerts === 'default' ? { remindersEnabled: true, reminderMinutes: undefined } : alerts ? reminders(alerts) : {}),
    ...(project ? { projectPath: find(store, 'project', cleared(project), 'project') } : {}),
  };
  validateEvent(input);
  const google = edited.every(key => key === 'memo') ? 'not sent' : store.google?.syncState(path) ?? 'not connected';
  const file = await store.updateEvent(snapshot, input), saved = (await store.loadEvent(file.path)).input;
  return report(json, 'event', {
    title: saved.title, path: file.path, start: saved.start, end: saved.end, allDay: !!saved.allDay,
    reminders: saved.remindersEnabled === false ? 'none' : saved.reminderMinutes ?? [store.defaultReminderMinutes],
    project: project ? input.projectPath || null : snapshot.projectLabel || null, google,
  }, 'updated');
}

export const COMMANDS: Record<string, { description: string; flags: CliFlags; run: (store: DaylightStore, params: CliData) => Promise<string> }> = {
  'daylight:list-tasks': { description: 'List tasks', flags: TASKS_FLAGS, run: listTasks },
  'daylight:list-events': { description: 'List events', flags: EVENTS_FLAGS, run: listEvents },
  'daylight:add-task': { description: 'Add a task', flags: TASK_FLAGS, run: addTask },
  'daylight:add-event': { description: 'Add an event to the timeline', flags: EVENT_FLAGS, run: addEvent },
  'daylight:update-task': { description: 'Change a task', flags: UPDATE_TASK_FLAGS, run: updateTask },
  'daylight:complete-task': { description: 'Mark a task as done', flags: COMPLETE_TASK_FLAGS, run: completeTask },
  'daylight:update-event': { description: 'Change an event', flags: UPDATE_EVENT_FLAGS, run: updateEvent },
};
