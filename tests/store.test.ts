import * as i18n from '../src/i18n';
import { dayKey, dueLabel, type Item } from '../src/model';
import { completeTask, listEvents, listTasks, updateEvent, updateTask } from '../src/cli';
i18n.setLanguage('ja');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import path from 'node:path';
import { readFileSync } from 'node:fs';

class File {
  extension = 'md'; basename: string;
  constructor(public path: string) { this.basename = path.split('/').at(-1)!.replace(/\.md$/, ''); }
}
class Folder {
  constructor(public path: string, private files: File[]) {}
  get children(): (File | Folder)[] {
    const prefix = this.path + '/';
    const paths = this.files.filter(f => f.path.startsWith(prefix));
    const dirs = new Set(paths.map(f => f.path.slice(prefix.length).split('/')).filter(parts => parts.length > 1).map(parts => parts[0]));
    return [...paths.filter(f => !f.path.slice(prefix.length).includes('/')), ...[...dirs].map(dir => new Folder(prefix + dir, this.files))];
  }
}
const compiled = build({loader:{'.md':'text'}, entryPoints: [path.resolve('src/store.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['./i18n', 'obsidian'] });
async function fixture() {
  const module = { exports: {} as any };
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  vm.runInNewContext((await compiled).outputFiles[0].text, { module, crypto, exports: module.exports, window: {setTimeout,clearTimeout},
    require: (id: string) => id === './i18n' ? i18n : id === 'obsidian' ? { TFile: File, TFolder: Folder,
      parseYaml: (source:string) => source.trim().startsWith('{') ? JSON.parse(source) : ({ tags:['event'],status:'todo','created at':'','last updated':null }),
      stringifyYaml: JSON.stringify,
    } : require(id), Intl, Date, console });
  const project = new File('Daylight/Projects/P.md'), task = new File('Daylight/Tasks/Task 2026-11-06.md'), other = new File('daily_Daylight/Tasks/01_daily/not-a-task.md');
  const fm = new Map<string, any>([
    [project.path, { tags: ['project'], status: 'on_going' }],
    [task.path, { tags: ['task'], status: 'todo', target_date: '2026-11-06', schedule_start: '2026-11-06T09:00:00', schedule_end: '2026-11-06T10:00:00', project: '[[P]]', custom: 'preserve' }],
    [other.path, { tags: ['task'], status: 'todo' }],
  ]);
  const bodies = new Map([[task.path, `---\n${JSON.stringify(fm.get(task.path))}\n---\n\n## Notes\n\n- existing\n\n## 派生タスク(Child Tasks)\n- child\n`]]);
  const files = [project, task, other];
  const trashed = new Map<string,string>(); const renames: string[][] = [];
  const template = new File('Daylight/Templates/Event.md');
  const templates = [template, new File('Daylight/Templates/Task.md'), new File('Daylight/Templates/Project.md')];
  const events = new Map<string, (...args: any[]) => void>();
  const cachedReads: string[] = [];
  const app = {
    metadataCache: { on: (name: string, callback: (...args: any[]) => void) => { events.set('metadata:' + name, callback); return {}; }, getFileCache: (f: File) => ({ frontmatter: fm.get(f.path) }),
      getFirstLinkpathDest: (link: string) => files.find(f=>f.path.replace(/\.md$/,'')===link||f.basename===link)??null },
    vault: { configDir: '.obsidian', adapter: { read: async (_path: string) => '{}' }, on: (name: string, callback: (...args: any[]) => void) => { events.set('vault:' + name, callback); return {}; }, getMarkdownFiles: () => files,
      getAbstractFileByPath: (p: string): File | Folder | null | undefined => templates.find(f => f.path === p) ?? files.find(f => f.path === p) ?? (files.some(f => f.path.startsWith(p + '/')) ? new Folder(p, files) : null),
      read: async (f: File) => templates.includes(f) ? readFileSync('templates/'+f.path.split('/').at(-1),'utf8') : bodies.get(f.path) ?? '',
      cachedRead: async (f: File) => { cachedReads.push(f.path); return bodies.get(f.path) ?? ''; },
      create: async (p:string,content:string) => {
        if (files.some(f=>f.path===p)) throw new Error('File already exists');
        const file=new File(p);files.push(file);bodies.set(p,content);
        fm.set(p,JSON.parse(content.split('\n---\n')[0].slice(4)));return file;
      },
      process: async (f: File, callback: (text: string) => string) => {
        await new Promise(resolve => setTimeout(resolve, 2));
        const content=callback(bodies.get(f.path) ?? '');bodies.set(f.path,content);
        const header=content.match(/^---\n(\{[^\n]*\})\n---/);if(header) fm.set(f.path,JSON.parse(header[1]));
      } },
    fileManager: { processFrontMatter: async (f: File, callback: (data: any) => void) => {
      const next = { ...fm.get(f.path) }; callback(next); fm.set(f.path, next);
      const content=bodies.get(f.path);if(content?.startsWith('---\n{')) bodies.set(f.path,content.replace(/^---\n\{[^\n]*\}\n---/,`---\n${JSON.stringify(next)}\n---`));
    },
      renameFile: async (f:File,destination:string) => {
        if(files.some(x=>x.path===destination)) throw new Error('File already exists');
        renames.push([f.path,destination]);bodies.set(destination,bodies.get(f.path)!);fm.set(destination,fm.get(f.path));
        bodies.delete(f.path);fm.delete(f.path);f.path=destination;f.basename=destination.split('/').at(-1)!.replace(/\.md$/,'');
      },
      trashFile: async (f:File) => {trashed.set(f.path,bodies.get(f.path)!);files.splice(files.indexOf(f),1);fm.delete(f.path);bodies.delete(f.path);},
    },
  };
  const store = new module.exports.DaylightStore(app, { registerEvent() {}, register() {} });
  return { store, fm, bodies, task, project, files, app, trashed, renames, templates, events, cachedReads };
}
test('frontmatter kinds, project resolution, date-only tasks and scope', async () => {
  const {store, task, project}=await fixture();
  const items=store.items(); assert.equal(items.length,2);
  const row=items.find((i:any)=>i.path===task.path);
  assert.equal(row.kind,'task'); assert.equal(row.projectPath,project.path);
  assert.equal(row.start,null);assert.equal(row.end,null);assert.equal(row.targetDate,'2026-11-06');
});
test('item discovery visits only configured folders including nested notes', async () => {
  const {store, app, files, fm} = await fixture();
  const nested = new File('Daylight/Events/2026/Meeting.md');
  files.push(nested); fm.set(nested.path, {tags:['event'], status:'todo'});
  app.vault.getMarkdownFiles = () => { throw new Error('must not scan the vault'); };
  assert.deepEqual(Array.from(store.items(), (item: any) => item.path).sort(), [
    'Daylight/Events/2026/Meeting.md', 'Daylight/Projects/P.md', 'Daylight/Tasks/Task 2026-11-06.md',
  ]);
});
test('external updates invalidate only relevant files and refresh changed link targets', async () => {
  const {store, app, task, project, files, fm, events} = await fixture();
  store.markReady();
  const first = store.items();
  const revision = store.snapshot();
  events.get('vault:modify')!(files.find(f => f.path.startsWith('daily_')));
  assert.equal(store.snapshot(), revision);
  assert.equal(store.items(), first);
  fm.set(task.path, {...fm.get(task.path), status:'done'});
  events.get('metadata:changed')!(task);
  const changed = store.items();
  assert.equal(changed.find((i:any) => i.path === task.path).status, 'done');
  assert.equal(changed.find((i:any) => i.path === project.path), first.find((i:any) => i.path === project.path));
  files.splice(files.indexOf(project), 1);
  events.get('vault:delete')!(project);
  events.get('metadata:resolved')!();
  assert.equal(store.items().find((i:any) => i.path === task.path).projectPath, null);
});
test('card note previews are read once per note and re-read only after that note changes', async () => {
  const {store, task, project, bodies, events, cachedReads: reads} = await fixture();
  store.markReady();
  assert.equal(await store.cachedNotes(task.path), '- existing');
  assert.equal(await store.cachedNotes(task.path), '- existing');
  assert.deepEqual(reads, [task.path]);
  events.get('metadata:changed')!(project);
  await store.cachedNotes(task.path);
  assert.deepEqual(reads, [task.path]);
  bodies.set(task.path, bodies.get(task.path)!.replace('- existing', '- updated'));
  events.get('vault:modify')!(task);
  assert.equal(await store.cachedNotes(task.path), '- updated');
  assert.deepEqual(reads, [task.path, task.path]);
});
test('status saves preserve unrelated properties and refuse stale edits', async () => {
  const {store,task,fm}=await fixture();
  const row=store.items().find((i:any)=>i.path===task.path);
  await store.setStatus(row,'on_hold');
  assert.equal(fm.get(task.path).status,'on_hold'); assert.equal(fm.get(task.path).custom,'preserve');
  await assert.rejects(()=>store.setStatus(row,'done'),/更新されています/);
  assert.equal(fm.get(task.path).status,'on_hold');
  await assert.rejects(()=>store.setStatus(row,'invented'),/状態を選択/);
});
test('multiple memo writes serialize on latest content and retain template sections', async () => {
  const {store,task,bodies}=await fixture();
  await Promise.all([store.memo(task.path,'first'),store.memo(task.path,'second')]);
  const content=bodies.get(task.path)!;
  assert.ok(content.includes('first'));assert.ok(content.includes('second'));
  assert.ok(content.includes('## 派生タスク(Child Tasks)\n- child'));
  assert.ok((await store.notes(task.path)).includes('existing'));
  await assert.rejects(()=>store.memo('Daylight/Tasks/deleted.md','lost'),/見つかりません/);
});
test('deleted notes and multi-kind or malformed-tag notes are handled safely', async () => {
  const {store,files,fm,task}=await fixture();
  fm.set(task.path,{tags:['task','event'],status:'todo'});store.invalidate();assert.equal(store.items().length,1);
  fm.set(task.path,{tags:[null,42,'task'],status:'todo'});store.invalidate();assert.equal(store.items().length,2);
  const row=store.items().find((i:any)=>i.path===task.path);
  files.splice(files.indexOf(task),1);
  await assert.rejects(()=>store.setStatus(row,'done'),/見つかりません/);
});
test('a later external status is not hidden behind the saved UI state', async () => {
  const {store,task,fm}=await fixture();
  const row=store.items().find((i:any)=>i.path===task.path);
  await store.setStatus(row,'on_going');
  fm.get(task.path).status='on_hold';store.invalidate();
  assert.equal(store.items().find((i:any)=>i.path===task.path).status,'on_hold');
});
const eventInput={title:'研究ミーティング',start:'2026-11-06T09:03',end:'2026-11-06T10:17',status:'todo',projectPath:'Daylight/Projects/P.md',memo:'準備する'};
test('new events use the template, canonical project links and minute precision', async () => {
  const {store,fm,bodies}=await fixture();
  const file=await store.createEvent(eventInput);
  assert.equal(file.path,'Daylight/Events/研究ミーティング 2026-11-06.md');
  const data=fm.get(file.path);assert.equal(data.project,'[[Daylight/Projects/P]]');assert.equal(data.target_date,'2026-11-06');
  assert.equal(data.schedule_start,'2026-11-06T09:03:00');assert.equal(data.schedule_end,'2026-11-06T10:17:00');
  assert.match(data.daylight_id,/^[a-f0-9]{32}$/);assert.equal(data.status,undefined);
  assert.deepEqual(Array.from(data.tags),['event']);assert.ok(!bodies.get(file.path)!.includes('## URL'));assert.ok(bodies.get(file.path)!.includes('準備する'));
});
test('all-day events persist local midnight boundaries and can switch back to timed events', async () => {
  const {store, fm} = await fixture();
  const file = await store.createEvent({...eventInput, allDay:true, start:'2026-12-31', end:'2026-12-31'});
  const data = fm.get(file.path);
  assert.equal(data.all_day, true);
  assert.equal(data.schedule_start, '2026-12-31T00:00:00');
  assert.equal(data.schedule_end, '2027-01-01T00:00:00');
  assert.equal(store.items().find((i: Item) => i.path === file.path)?.allDay, true);
  const snapshot = await store.loadEvent(file.path);
  assert.equal(snapshot.input.allDay, true);
  assert.equal(snapshot.input.end, '2026-12-31');
  await store.updateEvent(snapshot, {...snapshot.input, allDay:false, start:'2026-12-31T09:15', end:'2026-12-31T10:30'});
  assert.equal(fm.get(file.path).all_day, undefined);
  const timed = await store.loadEvent(file.path);
  assert.equal(timed.input.start, '2026-12-31T09:15');
  await store.updateEvent(timed, {...timed.input, allDay:true, start:'2026-12-31', end:'2027-01-02'});
  assert.equal(fm.get(file.path).schedule_end, '2027-01-03T00:00:00');
  assert.equal((await store.loadEvent(file.path)).input.end, '2027-01-02');
});
test('simultaneous same-name creates get separate files and never overwrite an existing event', async () => {
  const {store,bodies}=await fixture();
  const original=await store.createEvent({...eventInput,memo:'original'});
  const [a,b]=await Promise.all([store.createEvent({...eventInput,memo:'second'}),store.createEvent({...eventInput,memo:'third'})]);
  assert.equal(a.path,'Daylight/Events/研究ミーティング 2026-11-06 1.md');assert.equal(b.path,'Daylight/Events/研究ミーティング 2026-11-06 2.md');
  assert.ok(bodies.get(original.path)!.includes('original'));assert.ok(!bodies.get(original.path)!.includes('second'));
});
test('invalid event ranges, missing templates and unresolved projects produce no note', async () => {
  const {store,files,app}=await fixture();const count=files.length;
  await assert.rejects(()=>store.createEvent({...eventInput,end:eventInput.start}),/終了日時/);
  await assert.rejects(()=>store.createEvent({...eventInput,projectPath:'Daylight/Tasks/missing.md'}),/プロジェクト/);
  const original=app.vault.getAbstractFileByPath;
  app.vault.getAbstractFileByPath=p=>p==='Daylight/Templates/Event.md'?undefined:original(p);
  await assert.rejects(()=>store.createEvent(eventInput),/テンプレート/);
  assert.equal(files.length,count);
});
test('existing event edits update exact minute values and preserve body, unknown fields and original dates', async () => {
  const {store,fm,bodies,renames}=await fixture();
  const file=await store.createEvent(eventInput);
  bodies.set(file.path, bodies.get(file.path)!+'\n## URL\n\n- https://example.com/meeting\n');
  await store.memo(file.path,'existing memo');
  fm.get(file.path).custom='keep';
  bodies.set(file.path,bodies.get(file.path)!.replace(/^---\n\{[^\n]*\}\n---/,`---\n${JSON.stringify(fm.get(file.path))}\n---`));
  const snapshot=await store.loadEvent(file.path);const created=fm.get(file.path)['created at'];
  assert.equal(snapshot.input.projectPath,'Daylight/Projects/P.md');assert.ok(snapshot.notes.includes('existing memo'));
  await store.updateEvent(snapshot,{...snapshot.input,start:'2026-11-06T11:07',end:'2026-11-06T12:29',status:'on_going',projectPath:'',memo:'new memo'});
  const data=fm.get(file.path);assert.equal(data.schedule_start,'2026-11-06T11:07:00');assert.equal(data.schedule_end,'2026-11-06T12:29:00');
  assert.equal(data.status,undefined);assert.equal(data.project,null);assert.equal(data.custom,'keep');assert.equal(data['created at'],created);
  assert.ok(bodies.get(file.path)!.includes('existing memo'));assert.ok(bodies.get(file.path)!.includes('new memo'));assert.ok(bodies.get(file.path)!.includes('## URL'));assert.equal(renames.length,0);
});
test('date/title edits use FileManager rename and choose a non-colliding name', async () => {
  const {store,fm,renames,bodies}=await fixture();
  const file=await store.createEvent(eventInput);const old=file.path;
  const existing=await store.createEvent({...eventInput,title:'移動後',start:'2026-11-07T10:00',end:'2026-11-07T11:00',memo:'other note'});
  const snapshot=await store.loadEvent(old);
  await store.updateEvent(snapshot,{...snapshot.input,title:'移動後',start:'2026-11-07T09:05',end:'2026-11-07T10:09'});
  assert.equal(file.path,'Daylight/Events/移動後 2026-11-07 1.md');assert.equal(fm.get(file.path).target_date,'2026-11-07');
  assert.deepEqual(renames,[[old,file.path]]);assert.ok(bodies.get(existing.path)!.includes('other note'));
});
test('update/delete reject stale snapshots instead of losing another edit', async () => {
  const {store,fm,bodies,trashed}=await fixture();const file=await store.createEvent(eventInput);const snapshot=await store.loadEvent(file.path);
  await store.memo(file.path,'another edit');const content=bodies.get(file.path);
  await assert.rejects(()=>store.updateEvent(snapshot,{...snapshot.input,status:'done'}),/更新されています/);
  await assert.rejects(()=>store.deleteEvent(snapshot),/更新されています/);
  assert.equal(fm.get(file.path).status,undefined);assert.equal(bodies.get(file.path),content);assert.equal(trashed.size,0);
});
test('event deletion uses trash, and the full original content remains recoverable', async () => {
  const {store,files,bodies,trashed}=await fixture();const file=await store.createEvent(eventInput);const snapshot=await store.loadEvent(file.path);
  await store.deleteEvent(snapshot);
  assert.equal(files.includes(file),false);assert.equal(bodies.has(file.path),false);assert.equal(trashed.get(file.path),snapshot.content);
});
test('rename failures restore the original note instead of leaving its date/name inconsistent', async () => {
  const {store,bodies,app}=await fixture();const file=await store.createEvent(eventInput);const snapshot=await store.loadEvent(file.path);
  app.fileManager.renameFile=async()=>{throw new Error('rename failed');};
  await assert.rejects(()=>store.updateEvent(snapshot,{...snapshot.input,title:'changed',start:'2026-11-07T09:00',end:'2026-11-07T10:00'}),/rename failed/);
  assert.equal(bodies.get(file.path),snapshot.content);assert.equal(file.path,snapshot.path);
});
test('unresolved existing project links are preserved unless explicitly changed', async () => {
  const {store,app,fm}=await fixture();const file=await store.createEvent(eventInput);
  await app.fileManager.processFrontMatter(file,x=>{x.project='[[Unresolved]]';});
  const snapshot=await store.loadEvent(file.path);
  await store.updateEvent(snapshot,{...snapshot.input,status:'on_hold'});
  assert.equal(fm.get(file.path).project,'[[Unresolved]]');assert.equal(fm.get(file.path).status,undefined);
});
test('task sidebar ignores legacy times and updates due and additional typed properties while preserving child notes', async()=>{
  const {store,task,fm,bodies}=await fixture();const snapshot=await store.loadTask(task.path);
  await store.updateTask(snapshot,{schedule_start:'2026-11-06T13:07',schedule_end:'2026-11-06T14:19',due:'2026-11-08T15:23',priority:0,checked:false,labels:['a','b'],config:{nested:true}});
  const data=fm.get(task.path);assert.equal(data.schedule_start,'2026-11-06T09:00:00');assert.equal(data.due,'2026-11-08T15:23:00');
  assert.equal(data.priority,0);assert.equal(data.checked,false);assert.deepEqual(data.config,{nested:true});assert.ok(bodies.get(task.path)!.includes('## 派生タスク(Child Tasks)\n- child'));
  assert.equal(store.items().find((i:any)=>i.path===task.path).start,null);
});
test('changing target date renames a task, and clearing it produces the TBD filename',async()=>{
  const {store,task,fm,renames}=await fixture();
  await store.updateTask(await store.loadTask(task.path),{target_date:'2026-11-07'});
  assert.equal(task.path,'Daylight/Tasks/Task 2026-11-07.md');assert.equal(fm.get(task.path).target_date,'2026-11-07');
  await store.updateTask(await store.loadTask(task.path),{target_date:null});
  assert.equal(task.path,'Daylight/Tasks/Task TBD.md');assert.equal(fm.get(task.path).target_date,null);assert.equal(renames.length,2);
});
test('task edits merge newer memos and unrelated status edits, but reject a changed property conflict',async()=>{
  const {store,task,fm,bodies}=await fixture();const snapshot=await store.loadTask(task.path);
  await store.memo(task.path,'new memo while editing');await store.setStatus(store.items().find((i:any)=>i.path===task.path),'on_going');
  await store.updateTask(snapshot,{due:'2026-11-07T12:00'});
  assert.equal(fm.get(task.path).status,'on_going');assert.ok(bodies.get(task.path)!.includes('new memo while editing'));
  await assert.rejects(()=>store.updateTask(snapshot,{status:'done'}),/更新されています/);
});
test('parent task links reject self/indirect cycles and wrong entity kinds',async()=>{
  const {store,task,app}=await fixture();const snapshot=await store.loadTask(task.path);
  await assert.rejects(()=>store.updateTask(snapshot,{parent_task:`[[${task.path.replace(/\.md$/,'')}]]`}),/循環/);
  const parent='Daylight/Tasks/Parent TBD.md';
  await app.vault.create(parent,`---\n${JSON.stringify({tags:['task'],status:'todo',parent_task:`[[${task.path.replace(/\.md$/,'')}]]`})}\n---\n\n## Notes\n`);store.invalidate();
  await assert.rejects(()=>store.updateTask(snapshot,{parent_task:'[[Daylight/Tasks/Parent TBD]]'}),/循環/);
  await assert.rejects(()=>store.updateTask(snapshot,{project:'[[Daylight/Tasks/Parent TBD]]'}),/プロジェクト/);
});
test('task rename failure restores previous content while preserving other properties',async()=>{
  const {store,task,bodies,app}=await fixture();const snapshot=await store.loadTask(task.path),before=bodies.get(task.path);
  app.fileManager.renameFile=async()=>{throw new Error('rename failed');};
  await assert.rejects(()=>store.updateTask(snapshot,{target_date:'2026-11-09'}),/rename failed/);
  assert.equal(bodies.get(task.path),before);
});
test('inline and sidebar task completion both record completed at, and reopening clears it',async()=>{
  const {store,task,fm}=await fixture();
  await store.setStatus(store.items().find((i:any)=>i.path===task.path),'done');
  assert.match(fm.get(task.path)['completed at'],/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  assert.ok(store.items().find((i:any)=>i.path===task.path).completedAt);
  const recorded=fm.get(task.path)['completed at'];
  await store.setStatus(store.items().find((i:any)=>i.path===task.path),'done');assert.equal(fm.get(task.path)['completed at'],recorded);
  await store.updateTask(await store.loadTask(task.path),{status:'todo'});assert.equal(fm.get(task.path)['completed at'],null);
  await store.updateTask(await store.loadTask(task.path),{status:'done'});assert.ok(fm.get(task.path)['completed at']);
});
test('existing completed tasks without a timestamp are not assigned a guessed completion date',async()=>{
  const {store,task,app,fm}=await fixture();
  await app.fileManager.processFrontMatter(task,data=>{data.status='done';});store.invalidate();
  await store.updateTask(await store.loadTask(task.path),{custom:'changed'});
  assert.equal(fm.get(task.path)['completed at'],undefined);
});


const taskInput = {title:'追加タスク',status:'todo',targetDate:'2026-11-08',due:'',projectPath:'Daylight/Projects/P.md',parentPath:'',memo:'最初のメモ'};
const projectInput = {title:'追加プロジェクト',status:'todo',parentPath:'Daylight/Projects/P.md',workingFolder:'/work/research',goal:'成果をまとめる',memo:'検討メモ'};
test('task creation uses frontmatter-only defaults and appends only an entered memo', async () => {
  const {store,fm,bodies,task} = await fixture();
  const file = await store.createTask({...taskInput,parentPath:task.path,due:'2026-11-10T18:00'});
  assert.equal(file.path,'Daylight/Tasks/追加タスク 2026-11-08.md');
  const props = fm.get(file.path), body = bodies.get(file.path)!;
  assert.match(props.daylight_id,/^[a-f0-9]{32}$/);
  assert.equal(props.tags.includes('task'),true); assert.equal(props.tags.includes('event'),false);
  assert.equal(props.project,'[[Daylight/Projects/P]]'); assert.equal(props.parent_task,'[[Daylight/Tasks/Task 2026-11-06]]');
  assert.equal(props.schedule_start,undefined); assert.equal(props.schedule_end,undefined);
  assert.equal(props.due,'2026-11-10T18:00:00'); assert.equal(props.target_date,'2026-11-08');
  assert.ok(body.includes('## Notes')); assert.ok(!body.includes('## 派生タスク(Child Tasks)')); assert.ok(body.includes('最初のメモ')); assert.ok(!body.includes('<%'));
});
test('unscheduled tasks use TBD, collisions never overwrite, and done tasks get a completion timestamp', async () => {
  const {store,fm,bodies} = await fixture();
  const seed = {...taskInput,targetDate:'',projectPath:'',status:'done'};
  const files = await Promise.all([store.createTask(seed),store.createTask(seed)]);
  assert.equal(files[0].path,'Daylight/Tasks/追加タスク TBD.md'); assert.equal(files[1].path,'Daylight/Tasks/追加タスク TBD 1.md');
  assert.equal(fm.get(files[0].path).target_date,null); assert.equal(fm.get(files[0].path).project,null);
  assert.ok(fm.get(files[0].path)['completed at']); assert.ok(bodies.get(files[0].path));
});
test('project creation appends only entered goal and memo to the frontmatter-only template', async () => {
  const {store,fm,bodies} = await fixture();
  const file = await store.createProject(projectInput);
  assert.equal(file.path,'Daylight/Projects/追加プロジェクト.md');
  const props = fm.get(file.path), body = bodies.get(file.path)!;
  assert.equal(props.parent_project,'[[Daylight/Projects/P]]'); assert.equal(props.working_folder,'/work/research');
  assert.equal(props.status,'todo'); assert.equal(props.target_date,undefined); assert.equal(props.archived,undefined);
  for (const text of ['## ゴール','成果をまとめる','検討メモ']) assert.ok(body.includes(text),text);
  for (const heading of ['## 目標','## 完了条件','## TODO','## Event','## Achieved']) assert.ok(!body.includes(heading),heading);
  const again = await store.createProject(projectInput); assert.equal(again.path,'Daylight/Projects/追加プロジェクト 1.md');
});
test('invalid task/project input and stale relation targets never create notes', async () => {
  const {store,files,app} = await fixture(); const count = files.length;
  for (const patch of [{title:'../bad'},{targetDate:'2026-02-30'},{due:'tomorrow'}, {projectPath:'Daylight/Tasks/missing.md'}, {parentPath:'Daylight/Projects/P.md'}, {status:'invalid'}]) {
    await assert.rejects(()=>store.createTask({...taskInput,...patch}));
  }
  await assert.rejects(()=>store.createProject({...projectInput,parentPath:'Daylight/Tasks/Task 2026-11-06.md'}));
  assert.equal(files.length,count);
  const get = app.vault.getAbstractFileByPath;
  app.vault.getAbstractFileByPath = (p:string) => p.startsWith('Daylight/Templates/') ? undefined : get(p);
  await assert.rejects(()=>store.createTask(taskInput),/Taskテンプレートが見つかりません/);
  await assert.rejects(()=>store.createProject(projectInput),/Projectテンプレートが見つかりません/);
  assert.equal(files.length,count);
});

test('task and project deletion uses trash and preserves related notes', async () => {
  for (const kind of ['task','project']) {
    const {store,task,project,bodies,trashed,fm}=await fixture();
    bodies.set(project.path,`---\n${JSON.stringify(fm.get(project.path))}\n---\n\n## ゴール\n内容\n`);
    const target=kind==='task'?task:project;
    const related=kind==='task'?project:task;
    const original=bodies.get(target.path), relatedBody=bodies.get(related.path);
    const item=store.items().find((i:any)=>i.path===target.path);
    const snapshot=await store.loadDeleteSnapshot(item);
    await store.deleteNote(snapshot);
    assert.equal(trashed.get(target.path),original);
    assert.equal(bodies.get(related.path),relatedBody);
    assert.ok(fm.has(related.path));
    assert.ok(!store.items().some((i:any)=>i.path===target.path));
  }
});
test('deletion rejects stale content, wrong identity, missing notes and trash failures', async () => {
  const {store,task,bodies,trashed,app}=await fixture();
  const item=store.items().find((i:any)=>i.path===task.path);
  const snapshot=await store.loadDeleteSnapshot(item);
  bodies.set(task.path,snapshot.content+'external memo');
  await assert.rejects(()=>store.deleteNote(snapshot),/更新されています/);
  assert.equal(trashed.size,0);
  bodies.set(task.path,snapshot.content);
  await assert.rejects(()=>store.loadDeleteSnapshot({...item,kind:'project'}),/種類が変わっています/);
  await assert.rejects(()=>store.deleteNote({...snapshot,kind:'project'}),/種類が変わっています/);
  await assert.rejects(()=>store.deleteNote({...snapshot,path:'daily_Daylight/Tasks/01_daily/not-a-task.md'}),/見つかりません/);
  app.fileManager.trashFile=async()=>{throw new Error('trash unavailable');};
  await assert.rejects(()=>store.deleteNote(snapshot),/trash unavailable/);
  assert.equal(bodies.get(task.path),snapshot.content); assert.equal(trashed.size,0);
});

test('deleting a note saves the Google deletion before trashing and reverts it when trashing fails', async () => {
  const {store,task,trashed,app}=await fixture();
  const log:string[]=[];
  store.google={markDelete:(path:string)=>{log.push('mark:'+path+':'+trashed.size);return {done:()=>log.push('done:'+trashed.size),revert:()=>log.push('revert')};}};
  const item=store.items().find((i:any)=>i.path===task.path);
  const snapshot=await store.loadDeleteSnapshot(item);
  const trash=app.fileManager.trashFile;
  app.fileManager.trashFile=async()=>{throw new Error('trash unavailable');};
  await assert.rejects(()=>store.deleteNote(snapshot),/trash unavailable/);
  assert.deepEqual(log,['mark:'+task.path+':0','revert']);
  log.length=0;
  app.fileManager.trashFile=trash;
  // A failure after the note is trashed must not report the deletion as failed.
  store.google.markDelete=(path:string)=>{log.push('mark:'+path);return {done:()=>{log.push('done:'+trashed.size);throw new Error('storage full');},revert:()=>log.push('revert')};};
  const error=console.error; console.error=()=>{};
  try { await store.deleteNote(snapshot); } finally { console.error=error; }
  assert.deepEqual(log,['mark:'+task.path,'done:1']);
  assert.ok(trashed.has(task.path));
});

function firstStart(data:{task_sessions?:string[]}) {
  assert.ok(!Object.hasOwn(data,'task_start'));
  return data.task_sessions?.[0]?.split('..')[0] || null;
}
function lastEnd(data:{task_sessions?:string[]}) {
  assert.ok(!Object.hasOwn(data,'task_end'));
  return data.task_sessions?.at(-1)?.split('..')[1] || null;
}

test('play/stop atomically save actual timestamps and state, preserving schedule, links and body', async()=>{
  const {store,task,fm,bodies}=await fixture();
  const before=bodies.get(task.path)!;
  const row=()=>store.items().find((i:any)=>i.path===task.path);
  const initial=row();await store.startTask(initial);
  const started=fm.get(task.path);
  assert.equal(started.status,'on_going');assert.match(firstStart(started)!,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);assert.equal(lastEnd(started),null);
  assert.equal(started.schedule_start,'2026-11-06T09:00:00');assert.equal(started.project,'[[P]]');assert.equal(started.custom,'preserve');
  assert.equal(bodies.get(task.path)!.slice(bodies.get(task.path)!.indexOf('## Notes')),before.slice(before.indexOf('## Notes')));
  await assert.rejects(()=>store.startTask(initial),/更新されています/);
  await store.finishTask(row());
  const done=fm.get(task.path);assert.equal(done.status,'done');assert.ok(lastEnd(done));assert.ok(done['completed at']);assert.equal(firstStart(done),firstStart(started));
  await assert.rejects(()=>store.finishTask(initial));
});
test('execution rejects stale time edits, wrong note kinds and future starts',async()=>{
  const {store,task,project,fm,bodies}=await fixture();
  const row=store.items().find((i:any)=>i.path===task.path);
  await assert.rejects(()=>store.startTask(store.items().find((i:any)=>i.path===project.path)));
  await store.startTask(row);const running=store.items().find((i:any)=>i.path===task.path);
  const props={...fm.get(task.path),task_sessions:['2099-01-01T00:00:00..']};
  bodies.set(task.path,`---\n${JSON.stringify(props)}\n---\n## Notes\n`);fm.set(task.path,props);store.invalidate();
  await assert.rejects(()=>store.finishTask(running),/更新されています/);
  await assert.rejects(()=>store.finishTask(store.items().find((i:any)=>i.path===task.path)),/開始時刻より前/);
  assert.equal(fm.get(task.path).status,'on_going');
});

test('holding stops the actual block and resuming preserves its original start and schedule',async()=>{
  const {store,task,fm}=await fixture();const row=()=>store.items().find((i:any)=>i.path===task.path);
  await store.startTask(row());const original=firstStart(fm.get(task.path));
  await store.setStatus(row(),'on_hold');
  assert.ok(lastEnd(fm.get(task.path)));assert.equal(fm.get(task.path).status,'on_hold');
  await store.startTask(row());assert.equal(firstStart(fm.get(task.path)),original);assert.equal(lastEnd(fm.get(task.path)),null);assert.equal(fm.get(task.path).status,'on_going');
  await store.setStatus(row(),'done');assert.ok(lastEnd(fm.get(task.path)));assert.ok(fm.get(task.path)['completed at']);assert.equal(fm.get(task.path).schedule_start,'2026-11-06T09:00:00');
});

test('returning to ongoing clears only actual end; returning to todo resets both without changing schedule',async()=>{
  for(const target of ['todo','on_going']) {
    const {store,task,fm}=await fixture();const row=()=>store.items().find((i:any)=>i.path===task.path);
    await store.startTask(row());await store.finishTask(row());
    const completed={...fm.get(task.path)};
    await store.setStatus(row(),target);
    const result=fm.get(task.path);
    assert.equal(firstStart(result),target==='todo'?null:firstStart(completed));
    assert.equal(lastEnd(result),null);assert.equal(result['completed at'],null);
    assert.equal(result.schedule_start,completed.schedule_start);assert.equal(result.schedule_end,completed.schedule_end);
    assert.equal(result.project,completed.project);assert.equal(result.custom,'preserve');
    if(target==='todo') {
      await store.startTask(row());assert.ok(firstStart(fm.get(task.path)));assert.equal(lastEnd(fm.get(task.path)),null);
    }
  }
});

test('dragging todo to ongoing and done records actual timestamps through the common status path',async()=>{
  const {store,task,fm}=await fixture();const row=()=>store.items().find((i:any)=>i.path===task.path);
  await store.setStatus(row(),'on_going');
  const first={...fm.get(task.path)};
  assert.match(firstStart(first)!,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);assert.equal(lastEnd(first),null);
  await store.setStatus(row(),'done');
  const done={...fm.get(task.path)};
  assert.equal(firstStart(done),firstStart(first));assert.match(lastEnd(done)!,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);assert.equal(done['completed at'],lastEnd(done));
  await store.setStatus(row(),'todo');assert.equal(firstStart(fm.get(task.path)),null);assert.equal(lastEnd(fm.get(task.path)),null);
  await store.setStatus(row(),'done');assert.equal(fm.get(task.path).task_sessions,null);assert.ok(fm.get(task.path)['completed at']);
  assert.equal(fm.get(task.path).schedule_start,'2026-11-06T09:00:00');
});

test('setting a parent preserves child state, work timestamps, schedule and body, and resolves hierarchy',async()=>{
  const {store,task,app,fm,bodies}=await fixture();
  const parent=await app.vault.create('Daylight/Tasks/Parent TBD.md',`---\n${JSON.stringify({tags:['task'],status:'on_hold'})}\n---\n\n## Notes\n`);store.invalidate();
  await store.startTask(store.items().find((i:any)=>i.path===task.path));
  const before={...fm.get(task.path)},body=bodies.get(task.path)!.split('\n---\n')[1];
  await store.setParentTask(store.items().find((i:any)=>i.path===task.path),parent.path);
  const current=fm.get(task.path);
  assert.equal(current.parent_task,'[[Daylight/Tasks/Parent TBD]]');
  for(const key of ['status','task_sessions','schedule_start','schedule_end','project'])assert.deepEqual(current[key],before[key],key);
  assert.equal(bodies.get(task.path)!.split('\n---\n')[1],body);
  assert.equal(store.items().find((i:any)=>i.path===task.path).parentTaskPath,parent.path);
  await assert.rejects(()=>store.setParentTask(store.items().find((i:any)=>i.path===parent.path),task.path),/循環/);
  await store.setParentTask(store.items().find((i:any)=>i.path===task.path),'');assert.equal(fm.get(task.path).parent_task,null);
});
test('parent validation checks file content even if metadata cache has not caught up',async()=>{
  const {store,task,app,bodies}=await fixture();
  const parent=await app.vault.create('Daylight/Tasks/Parent TBD.md',`---\n${JSON.stringify({tags:['task'],status:'todo'})}\n---\n\n## Notes\n`);store.invalidate();
  bodies.set(parent.path,`---\n${JSON.stringify({tags:['task'],status:'todo',parent_task:`[[${task.path.replace(/\.md$/,'')}]]`})}\n---\n\n## Notes\n`);
  await assert.rejects(()=>store.setParentTask(store.items().find((i:any)=>i.path===task.path),parent.path),/循環/);
});

test('project changes from the card menu update only project and allow clearing it',async()=>{
  const {store,task,project,fm,bodies}=await fixture();
  const row=()=>store.items().find((i:any)=>i.path===task.path);
  await store.startTask(row());const before={...fm.get(task.path)},body=bodies.get(task.path)!.split('\n---\n')[1];
  await store.setTaskProject(row(),'');assert.equal(fm.get(task.path).project,null);
  await store.setTaskProject(row(),project.path);assert.equal(fm.get(task.path).project,'[[Daylight/Projects/P]]');
  for(const key of ['status','task_sessions','target_date','schedule_start','schedule_end','parent_task','custom'])assert.deepEqual(fm.get(task.path)[key],before[key],key);
  assert.equal(bodies.get(task.path)!.split('\n---\n')[1],body);
  await assert.rejects(()=>store.setTaskProject(row(),task.path),/プロジェクト/);
  await assert.rejects(()=>store.setTaskProject(row(),'Daylight/Tasks/deleted.md'),/プロジェクト/);
  assert.equal(fm.get(task.path).project,'[[Daylight/Projects/P]]');
});

test('creating in an ongoing column initializes the same actual start as starting a task',async()=>{
  const {store,fm}=await fixture();
  const file=await store.createTask({...taskInput,status:'on_going'});
  const props=fm.get(file.path);assert.equal(props.status,'on_going');assert.ok(firstStart(props));assert.equal(lastEnd(props),null);assert.equal(props.schedule_start,undefined);
  const done=await store.createTask({...taskInput,status:'done'});assert.equal(fm.get(done.path).task_sessions,null);assert.ok(fm.get(done.path)['completed at']);
});

test('play/pause/resume/finish supports multi-session and parallel running tasks', async()=>{
  const {store,task,app,fm}=await fixture();
  const second=await app.vault.create('Daylight/Tasks/Second TBD.md',`---\n${JSON.stringify({tags:['task'],status:'todo'})}\n---\n\n## Notes\n`);
  store.invalidate();
  const row=(path=task.path)=>store.items().find((i:any)=>i.path===path);
  await store.startTask(row());
  await store.startTask(row(second.path));
  assert.equal(row().status,'on_going');assert.equal(row(second.path).status,'on_going');
  await store.pauseTask(row());
  const paused=fm.get(task.path);
  assert.equal(paused.status,'on_going');assert.equal(paused.task_sessions.length,1);assert.ok(lastEnd(paused));assert.equal(paused['completed at'],null);
  await store.startTask(row());
  const resumed=fm.get(task.path);
  assert.equal(resumed.status,'on_going');assert.equal(resumed.task_sessions.length,2);assert.equal(firstStart(resumed),firstStart(paused));assert.equal(lastEnd(resumed),null);
  await store.pauseTask(row());
  await store.finishTask(row());
  const done=fm.get(task.path);
  assert.equal(done.status,'done');assert.equal(done.task_sessions.length,2);assert.ok(lastEnd(done));assert.ok(done['completed at']);
});

test('custom root routes reading, creating and date-based renaming to the configured kind folders',async()=>{
  const {store:original,files,templates,fm,bodies,app}=await fixture();
  for(const file of [...files,...templates]) {
    const old=file.path;file.path=old.replace(/^Daylight\//,'etc/Daylight/');
    if(fm.has(old)){fm.set(file.path,fm.get(old));fm.delete(old);}
    if(bodies.has(old)){bodies.set(file.path,bodies.get(old)!);bodies.delete(old);}
  }
  const store=new original.constructor(app,{registerEvent(){},register(){}},'/etc/Daylight');
  assert.equal(store.items().length,2);
  const task=await store.createTask({...taskInput,projectPath:'etc/Daylight/Projects/P.md'});
  assert.equal(task.path,'etc/Daylight/Tasks/追加タスク 2026-11-08.md');
  const snapshot=await store.loadTask(task.path);const updated=await store.updateTask(snapshot,{target_date:'2026-11-10'});
  assert.equal(updated.path,'etc/Daylight/Tasks/追加タスク 2026-11-10.md');
  const event=await store.createEvent({...eventInput,projectPath:'etc/Daylight/Projects/P.md'});
  assert.equal(event.path,'etc/Daylight/Events/研究ミーティング 2026-11-06.md');
  const project=await store.createProject({...projectInput,parentPath:''});assert.equal(project.path,'etc/Daylight/Projects/追加プロジェクト.md');
  const outsider=new File('notes/TaskOutside.md');files.push(outsider);fm.set(outsider.path,{tags:['task'],status:'todo'});store.invalidate();
  assert.ok(!store.items().some((i:any)=>i.path===outsider.path));
});
test('filtered reordering uses hidden tasks and assigns existing tasks on first use', async () => {
  const {store,task,files,fm}=await fixture();
  const hidden=new File('Daylight/Tasks/Hidden.md'), moved=new File('Daylight/Tasks/Moved.md');
  files.push(hidden,moved);fm.set(hidden.path,{tags:['task'],status:'todo',sort_order:20000});fm.set(moved.path,{tags:['task'],status:'todo',sort_order:30000});fm.get(task.path).sort_order=10000;store.invalidate();
  await store.reorderTask(store.items().find((i:any)=>i.path===moved.path),task.path,'after');
  assert.equal(fm.get(moved.path).sort_order,15000);assert.equal(fm.get(hidden.path).sort_order,20000);
});
test('status changes place tasks at the end of the destination column', async () => {
  const {store,task,files,fm}=await fixture();const other=new File('Daylight/Tasks/Doing.md');
  files.push(other);fm.set(other.path,{tags:['task'],status:'on_hold',sort_order:12345});store.sortOrderGap=1000;store.invalidate();
  await store.setStatus(store.items().find((i:any)=>i.path===task.path),'on_hold');
  assert.equal(fm.get(task.path).sort_order,13345);
});


test('property types use the configured Obsidian directory and reject malformed declarations', async () => {
  const { store, app, task } = await fixture();
  app.vault.configDir = 'Custom config';
  const paths: string[] = [];
  app.vault.adapter.read = async (path: string) => {
    paths.push(path);
    return JSON.stringify({ types: { custom: 'number', broken: 42, nested: {} } });
  };
  const snapshot = await store.loadTask(task.path);
  assert.deepEqual(paths, ['Custom config/types.json']);
  assert.equal(snapshot.types.custom, 'number');
  assert.equal(snapshot.types.broken, undefined);
  assert.equal(snapshot.types.nested, undefined);
  app.vault.adapter.read = async () => '{invalid JSON';
  const fallback = await store.loadTask(task.path);
  assert.equal(Object.keys(fallback.types).length, 0);
});


test('new tasks, events and projects have empty bodies when no memo or goal is entered', async () => {
  const { store, bodies } = await fixture();
  const task = await store.createTask({ ...taskInput, memo: '' });
  const event = await store.createEvent({ title: 'Blank event', start: '2026-11-08T09:00', end: '2026-11-08T10:00', status: 'todo', projectPath: '', memo: '' });
  const project = await store.createProject({ ...projectInput, goal: '', memo: '' });
  for (const file of [task, event, project]) {
    const content = bodies.get(file.path)!;
    assert.equal(content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim(), '', file.path);
  }
});

test('sidebar updateTask edits, adds, and clears task_sessions including legacy start/end tasks', async () => {
  const { store, task, fm } = await fixture();
  const row = () => store.items().find((i: any) => i.path === task.path);

  // Add sessions on a task that has none yet
  await store.updateTask(await store.loadTask(task.path), {
    task_sessions: ['2026-11-06T09:00..2026-11-06T09:45', '2026-11-06T13:30..2026-11-06T14:15'],
  });
  let data = fm.get(task.path);
  assert.deepEqual(data.task_sessions, ['2026-11-06T09:00:00..2026-11-06T09:45:00', '2026-11-06T13:30:00..2026-11-06T14:15:00']);
  assert.equal(data.task_start, undefined);
  assert.equal(data.task_end, undefined);
  assert.equal(row().taskSessions.length, 2);
  assert.equal(row().taskSessions[0].start, new Date(2026, 10, 6, 9, 0, 0).getTime());
  assert.equal(row().taskSessions.at(-1).end, new Date(2026, 10, 6, 14, 15, 0).getTime());

  // Edit existing sessions
  await store.updateTask(await store.loadTask(task.path), {
    task_sessions: ['2026-11-06T08:30..2026-11-06T09:45'],
  });
  data = fm.get(task.path);
  assert.deepEqual(data.task_sessions, ['2026-11-06T08:30:00..2026-11-06T09:45:00']);
  assert.equal(data.task_start, undefined);
  assert.equal(data.task_end, undefined);
  assert.equal(row().taskSessions.length, 1);

  // Clear sessions
  await store.updateTask(await store.loadTask(task.path), {
    task_sessions: null,
  });
  data = fm.get(task.path);
  assert.equal(data.task_sessions, null);
  assert.equal(data.task_start, undefined);
  assert.equal(data.task_end, undefined);
  assert.equal(row().taskSessions.length, 0);

  // Legacy task without task_sessions
  fm.get(task.path).task_start = '2026-11-06T10:00:00';
  fm.get(task.path).task_end = '2026-11-06T11:00:00';
  delete fm.get(task.path).task_sessions;
  store.invalidate();
  await store.updateTask(await store.loadTask(task.path), {
    task_sessions: ['2026-11-06T10:00..2026-11-06T11:30'],
  });
  assert.deepEqual(fm.get(task.path).task_sessions, ['2026-11-06T10:00:00..2026-11-06T11:30:00']);
  assert.equal(row().taskSessions.at(-1).end, new Date(2026, 10, 6, 11, 30, 0).getTime());
});

test('sidebar updateTask renames task titles, prevents collisions, keeps subfolders, validates titles, and restores on failure', async () => {
  const { store, task, fm, bodies, app, renames } = await fixture();
  const row = (path = task.path) => store.items().find((i: any) => i.path === path);

  // Title-only rename preserves frontmatter and body
  const beforeFm = { ...fm.get(task.path) };
  const beforeBody = bodies.get(task.path)!;
  const loaded = await store.loadTask(task.path);
  assert.equal(loaded.title, 'Task');
  await store.updateTask(loaded, {}, '  Renamed Task  ');
  assert.equal(task.path, 'Daylight/Tasks/Renamed Task 2026-11-06.md');
  assert.deepEqual(fm.get(task.path), beforeFm);
  assert.equal(bodies.get(task.path), beforeBody);
  assert.equal(row()?.title, 'Renamed Task');

  // Combined title + target_date + property edit
  await store.updateTask(await store.loadTask(task.path), { target_date: '2026-11-10', due: '2026-11-12T15:00' }, 'Updated Title');
  assert.equal(task.path, 'Daylight/Tasks/Updated Title 2026-11-10.md');
  assert.equal(fm.get(task.path).target_date, '2026-11-10');
  assert.equal(fm.get(task.path).due, '2026-11-12T15:00:00');
  assert.equal(row()?.title, 'Updated Title');

  // Collision picks non-colliding suffix and keeps clean title
  const colliding = await app.vault.create('Daylight/Tasks/Colliding 2026-11-10.md', `---\n${JSON.stringify({ tags: ['task'], status: 'todo', target_date: '2026-11-10' })}\n---\n\n## Notes\n- keep me\n`);
  store.invalidate();
  await store.updateTask(await store.loadTask(task.path), {}, 'Colliding');
  assert.equal(task.path, 'Daylight/Tasks/Colliding 2026-11-10 1.md');
  assert.equal(row()?.title, 'Colliding');
  assert.ok(bodies.get(colliding.path)!.includes('- keep me'));

  // Nested subfolder is preserved on rename
  const nested = await app.vault.create('Daylight/Tasks/sub/Deep TBD.md', `---\n${JSON.stringify({ tags: ['task'], status: 'todo', target_date: null })}\n---\n\n## Notes\n`);
  store.invalidate();
  await store.updateTask(await store.loadTask(nested.path), {}, 'Deep Renamed');
  assert.equal(nested.path, 'Daylight/Tasks/sub/Deep Renamed TBD.md');
  assert.equal(row(nested.path)?.title, 'Deep Renamed');

  // Invalid titles reject without modifying or renaming
  const renameCount = renames.length;
  const snap = await store.loadTask(task.path);
  for (const bad of ['', '   ', 'bad/name', 'bad:name', 'a'.repeat(121)]) {
    await assert.rejects(() => store.updateTask(snap, { due: '2026-11-15T09:00' }, bad));
  }
  assert.equal(renames.length, renameCount);
  assert.equal(fm.get(task.path).due, '2026-11-12T15:00:00');

  // Rename failure during combined title + property edit restores previous content and path
  const prevPath = task.path;
  const prevContent = bodies.get(task.path)!;
  const rollbackSnap = await store.loadTask(task.path);
  const origRename = app.fileManager.renameFile;
  app.fileManager.renameFile = async () => { throw new Error('rename failed'); };
  await assert.rejects(() => store.updateTask(rollbackSnap, { due: '2026-11-20T10:00' }, 'Rollback Title'), /rename failed/);
  app.fileManager.renameFile = origRename;
  assert.equal(task.path, prevPath);
  assert.equal(bodies.get(task.path), prevContent);
  assert.equal(fm.get(task.path).due, '2026-11-12T15:00:00');
});

test('a deadline without a time is stored and read back as a date', async () => {
  const {store,fm}=await fixture();
  const input={title:'Dated',status:'todo',targetDate:'2026-11-06',projectPath:'',parentPath:'',memo:''};
  const dated=await store.createTask({...input,due:'2026-11-10'}),timed=await store.createTask({...input,due:'2026-11-10T00:00'});
  assert.equal(fm.get(dated.path).due,'2026-11-10');assert.equal(fm.get(timed.path).due,'2026-11-10T00:00:00');
  const read=(path:string)=>store.items().find((i:any)=>i.path===path);
  assert.equal(dueLabel(read(dated.path)),'2026-11-10');assert.equal(dueLabel(read(timed.path)),'2026-11-10 00:00');
});

const json=async(run:typeof listTasks,store:any,params:Record<string,string>={})=>JSON.parse(await run(store,{...params,format:'json'}));
test('CLI lists filter tasks by status, date, project and title', async () => {
  const {store,task}=await fixture();
  const make=(title:string,more:object={})=>store.createTask({...taskInput,title,memo:'',projectPath:'',...more});
  await make('Later',{targetDate:'2026-12-01',due:'2026-12-02'});await make('Someday',{targetDate:''});await make('Gone',{status:'done'});
  const titles=async(params={})=>(await json(listTasks,store,params)).map((r:any)=>r.title);
  assert.deepEqual(await titles(),['Task','Later','Someday']);
  assert.deepEqual(await titles({status:'done'}),['Gone']);assert.equal((await titles({status:'all'})).length,4);
  assert.deepEqual(await titles({date:'none'}),['Someday']);assert.deepEqual(await titles({date:'2026-12-01'}),['Later']);
  assert.deepEqual(await titles({until:'2026-11-30'}),['Task']);assert.deepEqual(await titles({project:'P'}),['Task']);
  assert.deepEqual(await titles({search:'LAT'}),['Later']);
  const text=await listTasks(store,{search:'later'});assert.match(text,/^2026-12-01 \| todo \| Later \| due 2026-12-02 \| .*Later 2026-12-01\.md$/);
  assert.equal(await listTasks(store,{search:'zzz'}),'No tasks found.');
  await assert.rejects(listTasks(store,{status:'open'}),/status must be/);
  await assert.rejects(listTasks(store,{date:'today',until:'today'}),/either date or until/);
  assert.equal((await json(listTasks,store,{search:'Task'}))[0].path,task.path);
});
test('CLI lists events that overlap the requested days', async () => {
  const {store}=await fixture();
  const make=(title:string,start:string,end:string,allDay=false)=>store.createEvent({...eventInput,title,start,end,allDay,memo:''});
  await make('Night','2026-11-06T22:00','2026-11-07T02:00');await make('Trip','2026-11-07','2026-11-09',true);await make('Other','2026-11-12T09:00','2026-11-12T10:00');
  const titles=async(params:Record<string,string>)=>(await json(listEvents,store,params)).map((r:any)=>r.title);
  assert.deepEqual(await titles({date:'2026-11-07'}),['Night','Trip']);assert.deepEqual(await titles({date:'2026-11-10'}),[]);
  assert.deepEqual(await titles({from:'2026-11-09',to:'2026-11-12'}),['Trip','Other']);assert.deepEqual(await titles({}),[]);
  const [trip]=await json(listEvents,store,{date:'2026-11-09'});assert.deepEqual([trip.start,trip.end,trip.allDay],['2026-11-07','2026-11-09',true]);
  await assert.rejects(listEvents(store,{to:'2026-11-09'}),/to needs from/);
  await assert.rejects(listEvents(store,{from:'2026-11-09',to:'2026-11-08'}),/must not be before/);
});
test('CLI changes only the given task properties and can clear them', async () => {
  const {store,fm,bodies,task}=await fixture();
  const out=await json(updateTask,store,{task:'task',title:'Renamed',date:'2026-11-20',due:'2026-11-21',project:'none',memo:'hello'});
  assert.equal(out.updated,'task');assert.equal(out.path,'Daylight/Tasks/Renamed 2026-11-20.md');
  const saved=fm.get(out.path);assert.deepEqual([saved.target_date,saved.due,saved.project,saved.status,saved.custom],['2026-11-20','2026-11-21',null,'todo','preserve']);
  assert.match(bodies.get(out.path)!,/- existing[\s\S]*hello/);assert.equal(out.google,'not connected');
  const cleared=await json(updateTask,store,{task:out.path,date:'none',due:'none',project:'P'});
  assert.equal(cleared.path,'Daylight/Tasks/Renamed TBD.md');assert.deepEqual([cleared.date,cleared.due,cleared.project],[null,null,'[[Daylight/Projects/P]]']);
  const before=bodies.get(task.path);
  await assert.rejects(updateTask(store,{task:'Renamed'}),/Nothing to change/);
  await assert.rejects(updateTask(store,{task:'Renamed',status:'finished'}),/status must be/);
  await assert.rejects(updateTask(store,{task:'Nope',status:'done'}),/No task matches/);
  await assert.rejects(updateTask(store,{task:'Renamed',parent:'Renamed'}),/循環/);
  assert.equal(bodies.get(task.path),before);
});
test('CLI completion records the time, closes work and never repeats', async () => {
  const {store,fm}=await fixture();
  await updateTask(store,{task:'Task',status:'on_going'});
  store.google={syncState:()=>'queued'};
  const out=await json(completeTask,store,{task:'Task'}),saved=fm.get(out.path);
  assert.deepEqual([out.status,out.google],['done','queued']);assert.equal(out.completed.slice(0,10),dayKey());
  assert.match(saved.task_sessions[0],/\.\.\d{4}-/);
  await assert.rejects(completeTask(store,{task:'Task'}),/already done/);
  const reopened=await json(updateTask,store,{task:'Task',status:'todo'});assert.equal(reopened.completed,null);
});
test('a title shared by an active and a finished task means the active one; two active ones are refused', async () => {
  const {store}=await fixture();
  const make=(status:string)=>store.createTask({...taskInput,title:'Same',status,memo:''});
  await make('done');const active=await make('todo');
  assert.equal((await json(completeTask,store,{task:'Same'})).path,active.path);
  await make('todo');await make('todo');
  await assert.rejects(completeTask(store,{task:'Same'}),/Several tasks match/);
});
test('CLI moves events without changing what was not given', async () => {
  const {store,fm,bodies}=await fixture();
  await store.createEvent({...eventInput,title:'M',start:'2026-11-06T14:00',end:'2026-11-06T15:30',memo:'',reminderMinutes:[30]});
  const change=async(params:Record<string,string>)=>{const r=await json(updateEvent,store,{event:'M',...params});return [r.start,r.end,r.allDay];};
  assert.deepEqual(await change({start:'16:00'}),['2026-11-06T16:00','2026-11-06T17:30',false]);
  assert.deepEqual(await change({date:'2026-11-08'}),['2026-11-08T16:00','2026-11-08T17:30',false]);
  assert.deepEqual(await change({end:'18:00'}),['2026-11-08T16:00','2026-11-08T18:00',false]);
  assert.deepEqual(await change({start:'2026-11-08 22:00',end:'2026-11-09 02:00'}),['2026-11-08T22:00','2026-11-09T02:00',false]);
  assert.deepEqual(await change({end:'03:00'}),['2026-11-08T22:00','2026-11-09T03:00',false]);
  assert.deepEqual(await change({start:'10:00',end:'11:00'}),['2026-11-08T10:00','2026-11-08T11:00',false]);
  await assert.rejects(updateEvent(store,{event:'M',end:'09:00'}));
  assert.deepEqual(await change({'all-day':'true',end:'2026-11-10'}),['2026-11-08','2026-11-10',true]);
  assert.deepEqual(await change({date:'2026-11-20'}),['2026-11-20','2026-11-22',true]);
  await assert.rejects(updateEvent(store,{event:'M','all-day':'false'}),/Give a start time/);
  assert.deepEqual(await change({'all-day':'false',start:'09:00'}),['2026-11-20T09:00','2026-11-20T10:00',false]);
  const out=await json(updateEvent,store,{event:'M',title:'N',reminders:'none',memo:'note'});
  assert.equal(out.path,'Daylight/Events/N 2026-11-20.md');assert.equal(out.reminders,'none');
  const saved=fm.get(out.path);assert.equal(saved.project,'[[Daylight/Projects/P]]');assert.deepEqual(saved.reminder_minutes,[30]);assert.match(bodies.get(out.path)!,/note/);
  assert.deepEqual((await json(updateEvent,store,{event:'N',reminders:'default',project:'none'})).reminders,[10]);assert.equal(fm.get(out.path).project,null);
  await assert.rejects(updateEvent(store,{event:'N'}),/Nothing to change/);
});
