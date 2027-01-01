import { dateTime, dayKey, localTimestamp, validDay } from '../model';
import { valueText } from '../value';

export type Fields = Record<string, unknown>;
export type Kind = 'task' | 'event';
export class Conflict extends Error {}
export const common = ['project', 'status', 'target_date', 'schedule_start', 'schedule_end'];
export const keys = {
  task: ['project', 'status', 'target_date', 'parent_task', 'due', 'completed at'],
  event: [...common.filter(key=>key !== 'status'), 'all_day', 'timezone', 'reminders_enabled', 'reminder_minutes'],
};

export function properties(kind: Kind, fm: Fields, names: string[], id?:string): string {
  const lines = ['[Daylight]'];
  if (id) lines.push('daylight-id: '+id);
  for (const key of keys[kind]) {
    if (!names.includes(key)) continue;
    const raw = fm[key];
    if (raw == null || raw === '' || (Array.isArray(raw) && !raw.length)) continue;
    let value = valueText(raw);
    if (key === 'project' || key === 'parent_task') {
      value = value.replace(/^\[\[|\]\]$/g,'').split('|').pop()!.split(/[\\/]/).pop()!.replace(/\.md$/i,'');
    } else if (key === 'target_date' && raw instanceof Date) value = dayKey(raw.getTime());
    else if (raw instanceof Date) value = localTimestamp(raw.getTime());
    if (!value || /[\r\n]|\[\/?Daylight\]/.test(value)) continue;
    lines.push(key + ': ' + value);
  }
  return lines.length === 1 ? '' : [...lines, '[/Daylight]'].join('\n');
}

// Rich-text editors can store line breaks as HTML.
const lines = (text: string) => text.replace(/\r\n|<br\s*\/?>/gi,'\n');
export function identity(text = '') {
  const block = lines(text).match(/\[Daylight\]\n[\s\S]*?\n\[\/Daylight\]/)?.[0];
  const id = block?.match(/^daylight-id: ([a-f0-9]{32})$/m)?.[1];
  return id ? {id,block} : undefined;
}

// Compare only our previous block. Manual text around it is never parsed or replaced.
export function mergeMemo(text: string, previous: string, next: string): string {
  const start = text.indexOf('[Daylight]');
  if (start === -1 && !text.includes('[/Daylight]')) {
    if (previous) throw new Conflict();
    return text && next ? text + '\n\n' + next : text + next;
  }
  const end = text.indexOf('[/Daylight]');
  if (start < 0 || end < start || text.lastIndexOf('[Daylight]') !== start || text.lastIndexOf('[/Daylight]') !== end)
    throw new Conflict();
  const after = end + '[/Daylight]'.length;
  const current = lines(text.slice(start,after));
  if (current !== previous && current !== next) throw new Conflict();
  return text.slice(0,start) + next + text.slice(after);
}

export interface GoogleTime { date?: string; dateTime?: string; timeZone?: string }
export interface Remote {
  id: string; etag: string; status?: string; summary?: string; description?: string;
  start?: GoogleTime; end?: GoogleTime; recurringEventId?: string; recurrence?: string[];
  organizer?: { self?: boolean }; attendees?: unknown[]; eventType?: string;
  title?: string; notes?: string; completed?: string; deleted?: boolean; due?: string; updated?: string;
}
export interface Schedule { title: string; start: string; end: string; allDay: boolean; zone: string }
export function schedule(title: string, fm: Fields): Schedule {
  const start = dateTime(fm.schedule_start), end = dateTime(fm.schedule_end);
  if (start === null || end === null || end <= start) throw new Conflict();
  return {title, start:localTimestamp(start), end:localTimestamp(end), allDay:fm.all_day === true, zone:valueText(fm.timezone)};
}
export function remoteSchedule(row: Remote): Schedule {
  const allDay = !!row.start?.date;
  const read = (time?: GoogleTime) => {
    if (allDay && time?.date && validDay(time.date)) return time.date + 'T00:00:00';
    if (!allDay && time?.dateTime && Number.isFinite(Date.parse(time.dateTime))) return localTimestamp(Date.parse(time.dateTime));
    throw new Conflict();
  };
  return schedule(row.summary ?? '', {schedule_start:read(row.start),schedule_end:read(row.end),
    all_day:allDay,timezone:row.start?.timeZone});
}
export function eventBody(s: Schedule) {
  const time = (value: string) => {
    if (s.allDay) return {date:value.slice(0,10)};
    const instant = dateTime(value);
    if (instant === null) throw new Conflict();
    return {dateTime:new Date(instant).toISOString(), ...(s.zone ? {timeZone:s.zone} : {})};
  };
  return {summary:s.title, start:time(s.start), end:time(s.end)};
}
export function taskBody(title: string, fm: Fields) {
  const day = fm.target_date instanceof Date ? dayKey(fm.target_date.getTime()) : valueText(fm.target_date);
  if (day && !validDay(day)) throw new Conflict();
  return {title, due:day ? day+'T00:00:00.000Z' : null};
}
export function safeName(title: string): string {
  const name = Array.from(title).filter(c=>c.charCodeAt(0)>=32).join('').replace(/[\\/:*?"<>|#^[\]]/g,' ').replace(/\s+/g,' ').trim().replace(/^\.+|\.+$/g,'');
  // Allow for the date, duplicate suffix and multi-byte characters on disk.
  return Array.from(name).slice(0,54).join('').trim().replace(/\.+$/,'') || 'Event';
}
