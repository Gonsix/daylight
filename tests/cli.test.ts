import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEvent, addTask, EVENT_FLAGS, TASK_FLAGS } from '../src/cli';
import { dayKey, moveDay, type Item } from '../src/model';

const item = (path: string, kind: Item['kind'], title: string, more: Partial<Item> = {}) =>
  ({ path, kind, title, status: 'todo', archived: false, ...more }) as Item;
function fixture(connected = true) {
  const calls: { kind: string; input: any; sync: unknown }[] = [];
  const items = [
    item('Daylight/Projects/Site.md', 'project', 'Site'), item('Daylight/Projects/家.md', 'project', '家'),
    item('Daylight/Projects/Old.md', 'project', 'Old', { status: 'done' }), item('Daylight/Projects/Arc.md', 'project', 'Arc', { archived: true }),
    item('Daylight/Tasks/Write 2027-01-01.md', 'task', 'Write'), item('Daylight/Tasks/Dup 2027-01-01.md', 'task', 'Dup'), item('Daylight/Tasks/Dup 2027-01-02.md', 'task', 'Dup'),
  ];
  const create = (kind: string) => async (input: any, sync: unknown) => { calls.push({ kind, input, sync }); return { path: `${kind}.md` }; };
  const store: any = {
    items: () => items, defaultReminderMinutes: 10, createTask: create('task'), createEvent: create('event'),
    google: { defaultSync: () => connected ? true : undefined },
  };
  return { store, calls };
}
const fails = async (run: typeof addTask, params: Record<string, string>, message: RegExp) => {
  const { store, calls } = fixture();
  await assert.rejects(run(store, { title: 'X', ...params }), message);
  assert.equal(calls.length, 0);
};

test('a task needs only a title, and dates nobody gave stay empty', async () => {
  const { store, calls } = fixture();
  const text = await addTask(store, { title: ' Buy milk ', vault: 'v' });
  assert.deepEqual(calls, [{ kind: 'task', sync: true, input: { title: 'Buy milk', status: 'todo', targetDate: '', due: '', memo: '', projectPath: '', parentPath: '' } }]);
  assert.match(text, /^Created task\ntitle: Buy milk\npath: task\.md\n/);
  assert.match(text, /google: queued$/);
});
test('every task parameter reaches the store', async () => {
  const { store, calls } = fixture();
  const out = JSON.parse(await addTask(store, { title: 'T', status: 'on_going', date: '2027-02-03', due: '2027-02-04 18:30', project: 'site', parent: '[[Write 2027-01-01]]', memo: 'a\\nb', google: 'false', format: 'json' }));
  assert.deepEqual(calls[0], { kind: 'task', sync: false, input: { title: 'T', status: 'on_going', targetDate: '2027-02-03', due: '2027-02-04T18:30', memo: 'a\nb', projectPath: 'Daylight/Projects/Site.md', parentPath: 'Daylight/Tasks/Write 2027-01-01.md' } });
  assert.equal(out.google, 'off'); assert.equal(out.due, '2027-02-04T18:30:00');
  const dated = JSON.parse(await addTask(fixture().store, { title: 'T', due: '2027-02-04', format: 'json' })); assert.equal(dated.due, '2027-02-04');
  await addTask(store, { title: 'T', date: 'today' }); assert.equal(calls[1].input.targetDate, dayKey());
  await addTask(store, { title: 'T', date: 'none', due: '2027-02-04' }); assert.equal(calls[2].input.targetDate, '');
  await addTask(store, { title: 'T', date: 'tomorrow' }); assert.equal(calls[3].input.targetDate, moveDay(dayKey(), 1));
});
test('an event defaults to 09:00-10:00 today with the reminder from settings', async () => {
  const { store, calls } = fixture();
  const out = JSON.parse(await addEvent(store, { title: 'E', format: 'json' }));
  const { start, end, allDay, remindersEnabled, reminderMinutes } = calls[0].input;
  assert.deepEqual([start, end, allDay, remindersEnabled, reminderMinutes, calls[0].sync], [`${dayKey()}T09:00`, `${dayKey()}T10:00`, false, true, undefined, true]);
  assert.deepEqual(out.reminders, [10]);
});
test('event times accept a day with times, full dates and a start alone', async () => {
  const { store, calls } = fixture();
  for (const params of [{ date: '2027-01-05', start: '9:30', end: '11:00' }, { start: '2027-01-05 14:00', end: '15:00' },
    { start: '2027-01-05T22:00', end: '2027-01-06 01:00' }, { start: '2027-01-05 23:30' }]) await addEvent(store, { title: 'E', ...params } as any);
  assert.deepEqual(calls.map(c => [c.input.start, c.input.end]), [
    ['2027-01-05T09:30', '2027-01-05T11:00'], ['2027-01-05T14:00', '2027-01-05T15:00'],
    ['2027-01-05T22:00', '2027-01-06T01:00'], ['2027-01-05T23:30', '2027-01-06T00:30'],
  ]);
});
test('all-day events use inclusive dates, and reminders can be set or turned off', async () => {
  const { store, calls } = fixture();
  await addEvent(store, { title: 'E', 'all-day': 'true', date: '2027-01-05', reminders: '60,10', project: '家' });
  const out = JSON.parse(await addEvent(store, { title: 'E', 'all-day': 'true', start: '2027-01-05', end: '2027-01-07', reminders: 'none', format: 'json' }));
  assert.deepEqual([calls[0].input.start, calls[0].input.end, calls[0].input.allDay], ['2027-01-05', '2027-01-05', true]);
  assert.deepEqual([...calls[0].input.reminderMinutes], [60, 10]); assert.equal(calls[0].input.projectPath, 'Daylight/Projects/家.md');
  assert.equal(calls[1].input.remindersEnabled, false); assert.deepEqual([out.start, out.end], ['2027-01-05', '2027-01-07']);
});
test('invalid input creates nothing', async () => {
  await fails(addTask, { milk: 'true' }, /Unknown parameter: milk\. Quote/);
  await fails(addTask, { title: ' ' }, /./);
  await fails(addTask, { title: 'a/b' }, /./);
  await fails(addTask, { status: 'doing' }, /status must be one of todo/);
  await fails(addTask, { date: '2027-02-30' }, /date must be/);
  await fails(addTask, { due: '2027-02-30' }, /due must be/);
  await fails(addTask, { project: 'Nope' }, /Active projects: Site, 家$/);
  await fails(addTask, { project: 'Old' }, /No active project/);
  await fails(addTask, { project: 'Arc' }, /No active project/);
  await fails(addTask, { parent: 'Dup' }, /Several tasks match.*Dup 2027-01-01\.md, .*Dup 2027-01-02\.md/);
  await fails(addTask, { google: 'maybe' }, /google must be/);
  await fails(addTask, { format: 'xml' }, /format must be/);
  await fails(addEvent, { status: 'todo' }, /Unknown parameter: status/);
  await fails(addEvent, { start: '15:00', end: '14:00' }, /./);
  await fails(addEvent, { start: '25:00' }, /start must be/);
  await fails(addEvent, { start: '2027-01-05T10:00+09:00' }, /start must be/);
  await fails(addEvent, { start: '2027-01-05' }, /Add all-day/);
  await fails(addEvent, { date: '2027-01-06', start: '2027-01-05 10:00' }, /either date or/);
  await fails(addEvent, { 'all-day': 'true', start: '10:00' }, /without times/);
  await fails(addEvent, { 'all-day': 'true', start: '2027-01-05', end: '2027-01-04' }, /./);
  await fails(addEvent, { reminders: '10,x' }, /reminders must be/);
});
test('without a Google connection items stay local, and asking for sync is an error', async () => {
  const { store, calls } = fixture(false);
  assert.match(await addEvent(store, { title: 'E' }), /google: not connected$/);
  assert.equal(calls[0].sync, false);
  await assert.rejects(addTask(store, { title: 'T', google: 'true' }), /Google sync is not running/);
  assert.equal(calls.length, 1);
});
test('only the title is required', () => {
  for (const flags of [TASK_FLAGS, EVENT_FLAGS]) assert.deepEqual(Object.keys(flags).filter(key => flags[key].required), ['title']);
});
