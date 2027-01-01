import { uiRequire } from './preact-runtime';
import * as i18n from '../src/i18n';
i18n.setLanguage('ja');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'preact/compat';
import { renderToStaticMarkup } from 'preact-render-to-string';
import { dateTime, Item } from '../src/model';
import { DatePicker } from '../src/DatePicker';

test('closed date picker does not scan items to calculate calendar counts', () => {
  const items = new Proxy([] as Item[], { get(target, key, receiver) {
    if (key === 'filter') throw new Error('calendar counted items while closed');
    return Reflect.get(target, key, receiver);
  } });
  const html = renderToStaticMarkup(React.createElement(DatePicker, {day:'2026-11-06', today:'2026-11-06', items, onChange:()=>{}}));
  assert.ok(html.includes('日付を選択'));
});

test('Preact renders timeline, inline state menus, project and carried-over kanban cards without network or Obsidian runtime', async () => {
  const result = await build({entryPoints:[path.resolve('src/Daylight.tsx')], bundle:true, write:false, format:'cjs', platform:'node', external:['./i18n','obsidian','preact','preact/*']});
  const module={exports:{} as any};const require=createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{},Modal:class{}}:uiRequire(id,require),console,Intl,Date});
  const base:Item={path:'notes/T.md',title:'実装タスク',kind:'task',status:'on_going',targetDate:'2026-11-06',start:dateTime('2026-11-06T09:00:00'),end:dateTime('2026-11-06T10:00:00'),due:null,projectPath:'notes/P.md',projectLabel:'研究',archived:false};
  const rows=[base,{...base,path:'notes/E.md',kind:'event',title:'研究ミーティング'}, {...base,path:'notes/P.md',title:'研究',kind:'project',start:null,end:null}, {...base,path:'notes/Old.md',title:'前日のタスク',targetDate:'2026-11-05',start:null,end:null},
    {...base,path:'notes/Done.md',title:'本日完了したタスク',status:'done',targetDate:'2026-11-01',completedAt:dateTime('2026-11-06T12:07:00')},
    {...base,path:'notes/Cancelled.md',kind:'event',title:'中止した予定',status:'cancelled'}, {...base,path:'notes/Hold.md',kind:'event',title:'保留した予定',status:'on_hold'}];
  const store={subscribe:()=>()=>{},snapshot:()=>1,items:()=>rows};
  const html=renderToStaticMarkup(React.createElement(module.exports.Daylight,{store,initialDate:'2026-11-06'}));
  for(const text of ['タイムライン','研究ミーティング','実装タスク','前日のタスク','プロジェクト','進行中','保留']) assert.ok(html.includes(text),text);
  assert.ok(html.includes('aria-label="タスクを追加"'));
  assert.ok(html.includes('aria-label="プロジェクトを追加"'));
  assert.ok(html.includes('tabindex="-1"'));
  assert.ok(html.includes('daylight-slot-task'));assert.ok(html.includes('daylight-slot-event'));
  assert.ok(html.includes('aria-label="日付を選択"'));
  assert.ok(html.includes('aria-haspopup="dialog"'));
  assert.ok(!html.includes('type="date"'));
  assert.ok(!html.includes('iframe'));assert.ok(!html.includes('<script'));
  assert.ok(html.includes('中止した予定'));assert.ok(html.includes('保留した予定'));
  assert.ok(html.includes('本日完了したタスク'));assert.ok(html.includes('aria-label="タスクのカンバン"'));
  assert.ok(!html.includes('daylight-task-list'));assert.ok(!html.includes('daylight-carryover'));
  const events = ['休暇', '記念日'].map(title => ({...base, title, path:title + '.md', kind:'event', allDay:true,
    start:dateTime('2026-11-06T00:00'), end:dateTime('2026-11-07T00:00')}));
  const onlyAllDay = renderToStaticMarkup(React.createElement(module.exports.Daylight, {
    store:{...store, items:()=>events}, initialDate:'2026-11-06',
  }));
  const [header, grid] = onlyAllDay.split('daylight-timeline-scroll');
  assert.match(header, /daylight-count">2<.*daylight-all-day.*終日.*休暇.*記念日/);
  assert.doesNotMatch(grid, /daylight-slot-event|予定なし/);
});


test('task and project composers render the appropriate fields with Command+Enter submit', async () => {
  const result = await build({entryPoints:[path.resolve('src/CreateModal.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const module={exports:{} as any}, require=createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{},Modal:class{}}:uiRequire(id,require),console,Intl,Date});
  const store={items:()=>[]};
  const task=renderToStaticMarkup(React.createElement(module.exports.CreateForm,{store,kind:'task',day:'2026-11-08',close:()=>{}}));
  for(const label of ['予定日（空欄で未定）','締切','親タスク','作成','キャンセル']) assert.ok(task.includes(label),label);
  assert.doesNotMatch(task,/>開始<|>終了</);
  assert.ok(task.includes('value="2026-11-08"')); assert.ok(task.includes('aria-keyshortcuts="Meta+Enter"'));
  const project=renderToStaticMarkup(React.createElement(module.exports.CreateForm,{store,kind:'project',close:()=>{}}));
  for(const label of ['親プロジェクト','作業場所','ゴール','メモ']) assert.ok(project.includes(label),label);
  assert.ok(!project.includes('datetime-local'));
});

test('kanban always renders, hides hold/cancelled columns, and preserves task scope', async () => {
  const result=await build({entryPoints:[path.resolve('src/Daylight.tsx'),path.resolve('src/Kanban.tsx')],outdir:'unused',bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const require=createRequire(path.join(process.cwd(),'package.json'));
  const modules=result.outputFiles.map(output=>{const module={exports:{} as any};vm.runInNewContext(output.text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{},Modal:class{}}:uiRequire(id,require),console,Intl,Date});return module.exports;});
  const base:Item={path:'notes/A.md',title:'作業A',kind:'task',status:'todo',targetDate:'2026-11-08',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false};
  const rows=[base,{...base,path:'notes/B.md',status:'on_going'}, {...base,path:'notes/C.md',status:'done',completedAt:dateTime('2026-11-08T10:00:00')}, {...base,path:'notes/H.md',status:'on_hold'}, {...base,path:'notes/X.md',status:'cancelled'}, {...base,path:'notes/Old.md',targetDate:'2026-11-07'}, {...base,path:'notes/Event.md',kind:'event'}] as Item[];
  const store={subscribe:()=>()=>{},snapshot:()=>1,items:()=>rows};
  const html=renderToStaticMarkup(React.createElement(modules[0].Daylight,{store,initialDate:'2026-11-08'}));
  for(const label of ['未着手のタスク','進行中のタスク','完了のタスク','保留・中止を表示']) assert.ok(html.includes(label),label);
  assert.ok(!html.includes('aria-label="保留のタスク"')); assert.ok(!html.includes('aria-label="中止のタスク"'));
  assert.ok(!html.includes('daylight-view-switch')); assert.ok(!html.includes('タスクの表示形式'));
  assert.ok(!html.includes('daylight-task-list'));
  const day=modules[1].kanbanTasks(rows,'2026-11-08','day');
  assert.equal(day.length,6); assert.equal(new Set(day.map((i:Item)=>i.path)).size,6); assert.ok(!day.some((i:Item)=>i.kind==='event'));
  assert.equal(modules[1].kanbanTasks(rows,'2026-11-08','ongoing').length,1);
});

test('kanban exposes play/stop and only completed work has an HH:mm duration',async()=>{
  const result=await build({entryPoints:[path.resolve('src/Kanban.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const module={exports:{} as any},require=createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{}}:uiRequire(id,require),console,Intl,Date});
  const base:Item={path:'notes/T.md',title:'開始前',kind:'task',status:'todo',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'研究',archived:false};
  const items=[base,{...base,path:'notes/R.md',title:'実行中',status:'on_going',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:null}]}, {...base,path:'notes/D.md',title:'作業済み',status:'done',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-09T10:25:59')}]}];
  const html=renderToStaticMarkup(React.createElement(module.exports.Kanban,{items,store:{},onSelect:()=>{}}));
  assert.ok(html.includes('開始前の作業を開始'));assert.ok(html.includes('実行中の作業を終了'));assert.ok(!html.includes('作業済みの作業を開始'));
  assert.ok(!html.includes('予定 2026-'));
  assert.ok(html.includes('daylight-kanban-work-times'));
  assert.ok(html.includes('aria-label="作業開始">09:00</time>'));
  assert.ok(html.includes('aria-label="作業終了">10:25</time>'));
  assert.ok(html.includes('aria-label="作業終了未設定">--:--</span>'));
  assert.equal((html.match(/作業時間/g)||[]).length,1);assert.ok(html.includes('作業時間 01:25'));assert.ok(!html.includes('経過時間'));
  assert.ok(html.includes('実行中の作業を一時停止'));

  const paused:Item={...base,path:'notes/P.md',title:'中断中',status:'on_going',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-09T09:30:00')!}]};
  const multi:Item={...base,path:'notes/M.md',title:'複数回',status:'done',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-09T09:30:00')!},{start:dateTime('2026-11-09T13:30:00')!,end:dateTime('2026-11-09T14:25:00')!}]};
  const multiHtml=renderToStaticMarkup(React.createElement(module.exports.Kanban,{items:[paused,multi],store:{},onSelect:()=>{}}));
  assert.ok(multiHtml.includes('中断中の作業を再開'));
  assert.ok(multiHtml.includes('中断中の作業を終了'));
  assert.ok(multiHtml.includes('作業時間 00:30'));
  assert.ok(multiHtml.includes('/ 計2回'));
  assert.ok(multiHtml.includes('aria-label="作業開始">09:00</time>'));
  assert.ok(multiHtml.includes('aria-label="作業終了">14:25</time>'));
  assert.ok(multiHtml.includes('作業時間 01:25'));
});

test('parent card shows only direct children while child cards stay in their own status columns',async()=>{
  const result=await build({entryPoints:[path.resolve('src/Kanban.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const module={exports:{} as any},require=createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{}}:uiRequire(id,require),console,Intl,Date});
  const base:Item={path:'notes/P.md',title:'親タスク',kind:'task',status:'todo',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false};
  const child={...base,path:'notes/C.md',title:'進行中の子',status:'on_going',parentTaskPath:base.path};
  const hidden={...base,path:'notes/H.md',title:'範囲外の子',status:'done',parentTaskPath:base.path};
  const grandchild={...base,path:'notes/G.md',title:'孫タスク',parentTaskPath:child.path};
  const html=renderToStaticMarkup(React.createElement(module.exports.Kanban,{items:[base,child],allItems:[base,child,hidden,grandchild],store:{},onSelect:()=>{}}));
  assert.ok(html.includes('サブタスク 1/2'));assert.ok(html.includes('サブタスク 0/1'));assert.ok(html.includes('範囲外の子'));assert.ok(html.includes('aria-label="完了"'));
  assert.equal((html.match(/class="daylight-kanban-card"/g)||[]).length,2);
  assert.equal((html.match(/>進行中の子<\//g)||[]).length,2);
  assert.ok(html.includes('daylight-child-row'));assert.ok(!html.includes('aria-label="保留のタスク"'));
});

test('phone board stacks status columns while iPad and desktop keep the horizontal layout',async()=>{
  const result=await build({entryPoints:[path.resolve('src/Kanban.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const module={exports:{} as any},require=createRequire(path.join(process.cwd(),'package.json'));
  const Platform={isPhone:true,isTablet:false};
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{},Platform}:uiRequire(id,require),console,Intl,Date});
  const render=()=>renderToStaticMarkup(React.createElement(module.exports.Kanban,{items:[],store:{},onSelect:()=>{}}));
  assert.ok(render().includes('class="daylight-kanban daylight-kanban-phone"'));
  Platform.isPhone=false;Platform.isTablet=true;assert.ok(!render().includes('daylight-kanban-phone'));
  Platform.isTablet=false;assert.ok(!render().includes('daylight-kanban-phone'));
});

test('each status column provides an add action and the composer uses its initial status',async()=>{
  const result=await build({entryPoints:[path.resolve('src/Kanban.tsx'),path.resolve('src/CreateModal.tsx')],outdir:'unused',bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const require=createRequire(path.join(process.cwd(),'package.json'));
  const modules=result.outputFiles.map(out=>{const module={exports:{} as any};vm.runInNewContext(out.text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{},Modal:class{}}:uiRequire(id,require),console,Intl,Date});return module.exports;});
  const html=renderToStaticMarkup(React.createElement(modules[0].Kanban,{items:[],store:{},onSelect:()=>{},onAddTask:()=>{}}));
  for(const label of ['未着手','進行中','完了'])assert.ok(html.includes(`aria-label="${label}にタスクを追加"`));
  for(const initialStatus of ['todo','on_going','done','on_hold','cancelled']) {
    const form=renderToStaticMarkup(React.createElement(modules[1].CreateForm,{store:{items:()=>[]},kind:'task',day:'2026-11-09',initialStatus,close:()=>{}}));
    const option = form.match(/<option\b[^>]*>/g)?.find(tag => tag.includes(`value="${initialStatus}"`));
    assert.match(option ?? '', /\bselected(?:=""|(?=[\s>]))/);assert.ok(form.includes('value="2026-11-09"'));
  }
});

test('Daylight renders a stable loading screen until store startup readiness completes', async () => {
  const result = await build({entryPoints:[path.resolve('src/Daylight.tsx')], bundle:true, write:false, format:'cjs', platform:'node', external:['./i18n','obsidian','preact','preact/*']});
  const module = { exports: {} as any }, require = createRequire(path.join(process.cwd(), 'package.json'));
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require: (id: string) => id === './i18n' ? i18n : id === 'obsidian' ? { Notice: class {}, Modal: class {} } : uiRequire(id, require), console, Intl, Date });
  let ready = false;
  const store = { subscribe: () => () => {}, snapshot: () => 1, language: 'ja', isReady: () => ready, items: (): Item[] => { throw new Error('items should not be read before ready'); } };
  const loadingHtml = renderToStaticMarkup(React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06' }));
  assert.ok(loadingHtml.includes('daylight-is-loading'));
  assert.ok(loadingHtml.includes('読み込み中…'));
  assert.ok(!loadingHtml.includes('タイムライン'));
  assert.ok(!loadingHtml.includes('daylight-kanban'));

  ready = true;
  store.items = () => [];
  const readyHtml = renderToStaticMarkup(React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06' }));
  assert.ok(readyHtml.includes('daylight-is-loading'));
  assert.ok(readyHtml.includes('daylight-pending'));
  assert.ok(readyHtml.includes('タイムライン'));
});

test('TaskProperties places project directly under status and renders structured session inputs', async () => {
  const result = await build({entryPoints:[path.resolve('src/TaskProperties.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const module = {exports:{} as any}, require = createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{parseYaml:JSON.parse,stringifyYaml:JSON.stringify}:uiRequire(id,require),console,Intl,Date});
  const item:Item = {path:'notes/T.md',title:'タスク',kind:'task',status:'on_going',targetDate:'2026-11-09',start:null,end:null,due:null,projectPath:'notes/P.md',projectLabel:'研究',archived:false};
  const projectItem:Item = {path:'notes/P.md',title:'研究',kind:'project',status:'on_going',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false};
  const store = {items:()=>[item,projectItem],loadTask:async()=>({path:item.path,properties:{},types:{}}),updateTask:async()=>({path:item.path})};

  const multiHtml = renderToStaticMarkup(React.createElement(module.exports.TaskProperties,{
    item, store, revision:1, onSaved:()=>{},
    initialSnapshot:{path:item.path,types:{},properties:{
      tags:['task'], status:'on_going', project:'[[notes/P]]', sort_order:42, daylight_id:'hidden-id',
      aliases:['hidden-alias'], 'created at':'2026-11-01', 'last updated':'2026-11-02', schedule_start:null, schedule_end:null, priority:3,
      task_sessions:['2026-11-09T09:00:00..2026-11-09T09:30:00','2026-11-09T13:30:00..'],
    }},
  }));
  assert.doesNotMatch(multiHtml, /sort_order|daylight_id|hidden-id|schedule_start|schedule_end|aria-label="(開始|終了)"/);
  assert.doesNotMatch(multiHtml, /hidden-alias|aria-label="(作成日|更新日時|タグ|別名)"/);
  assert.match(multiHtml, /aria-label="priority"/);
  const titleIdx = multiHtml.indexOf('aria-label="タイトル"');
  const statusIdx = multiHtml.indexOf('aria-label="状態"');
  const projectIdx = multiHtml.indexOf('aria-label="プロジェクト"');
  assert.doesNotMatch(multiHtml, /aria-label="作業(?:開始|終了)"/);
  const completedIdx = multiHtml.indexOf('aria-label="完了日時"');
  const targetDateIdx = multiHtml.indexOf('aria-label="予定日"');
  assert.ok(titleIdx >= 0 && titleIdx < statusIdx && projectIdx > statusIdx && projectIdx < targetDateIdx && targetDateIdx < completedIdx);
  assert.ok(multiHtml.includes('aria-label="タイトル"'));
  assert.ok(multiHtml.includes('value="タスク"'));
  assert.ok(multiHtml.includes('maxlength="120"'));

  for (const text of [
    'daylight-sessions-field',
    'aria-label="セッション1の開始"',
    'value="2026-11-09T09:00"',
    'aria-label="セッション1の終了"',
    'value="2026-11-09T09:30"',
    'aria-label="セッション1を削除"',
    'aria-label="セッション2の開始"',
    'value="2026-11-09T13:30"',
    'aria-label="セッション2の終了"',
    '＋ セッションを追加',
    '作業時間 00:30',
  ]) assert.ok(multiHtml.includes(text), text);
  assert.ok(!multiHtml.includes('aria-label="作業セッション"'));

  const legacyHtml = renderToStaticMarkup(React.createElement(module.exports.TaskProperties,{
    item, store, revision:1, onSaved:()=>{},
    initialSnapshot:{path:item.path,types:{},properties:{
      tags:['task'], status:'done', task_start:'2026-11-09T10:00:00', task_end:'2026-11-09T11:15:00',
    }},
  }));
  assert.ok(legacyHtml.includes('aria-label="セッション1の開始"'));
  assert.ok(legacyHtml.includes('value="2026-11-09T10:00"'));
  assert.ok(legacyHtml.includes('value="2026-11-09T11:15"'));
  assert.ok(legacyHtml.includes('作業時間 01:15'));
});

test('English dashboard and composers translate fixed labels and Japanese can be restored', async () => {
  const result = await build({entryPoints:['src/Daylight.tsx','src/CreateModal.tsx','src/EventModal.tsx','src/DeleteNoteModal.tsx','src/TaskProperties.tsx'],outdir:'unused',bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const require = createRequire(path.join(process.cwd(),'package.json'));
  const modules = result.outputFiles.map(output => {
    const module = {exports:{} as any};
    vm.runInNewContext(output.text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{},Modal:class{},parseYaml:JSON.parse,stringifyYaml:JSON.stringify}:uiRequire(id,require),Intl,Date,console});
    return module.exports;
  });
  const get = (name:string) => modules.find(module=>module[name])[name];
  const store = {subscribe:()=>()=>{},snapshot:()=>1,items:()=>[],defaultReminderMinutes:10,language:'en'};
  const eventProps = { store, seed: { title: '', start: '2026-11-13T09:00', end: '2026-11-13T10:00', status: 'todo', projectPath: '', memo: '' }, close: () => {} };
  const row:Item = {path:'T.md',title:'Example',kind:'task',status:'todo',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false};
  i18n.setLanguage('en');
  try {
    const nodes = [
      React.createElement(get('Daylight'),{store,initialDate:'2026-11-13'}),
      ...(['task','project'] as const).map(kind=>React.createElement(get('CreateForm'),{store,kind,close:()=>{}})),
      React.createElement(get('EventForm'), eventProps),
      React.createElement(get('DeleteNoteForm'),{store,item:row,snapshot:{path:row.path,kind:'task',content:''},close:()=>{},onDeleted:()=>{}}),
      React.createElement(get('TaskProperties'),{item:row,store,revision:1,onSaved:()=>{},initialSnapshot:{path:row.path,types:{},properties:{tags:['task'],status:'on_going',task_sessions:['2026-11-13T09:00:00..2026-11-13T09:30:00']}}}),
    ];
    for(const node of nodes) assert.doesNotMatch(renderToStaticMarkup<any>(node), /[ぁ-んァ-ン一-龯]/);
    const html = renderToStaticMarkup<any>(nodes[0]);
    assert.ok(html.includes('Timeline'));
    assert.ok(html.includes(i18n.t('未着手')));
    assert.ok(renderToStaticMarkup<any>(nodes[5]).includes('Add session'));
    assert.ok(renderToStaticMarkup<any>(nodes[5]).includes('Title'));
    for (const [due, day, time] of [['2026-11-20','2026-11-20',''],['2026-11-20T18:30:00','2026-11-20','18:30']]) {
      const html = renderToStaticMarkup<any>(React.createElement(get('TaskProperties'),{item:row,store,revision:1,onSaved:()=>{},initialSnapshot:{path:row.path,types:{},properties:{tags:['task'],status:'todo',due}}}));
      const inputs = html.match(/daylight-due-input"(.*?)<\/div>/)![1];
      assert.match(inputs, new RegExp(`type="date"[^>]*value="${day}"`));
      assert.match(inputs, new RegExp(time ? `type="time"[^>]*value="${time}"` : 'type="time"[^>]*value/>'));
    }
    const reminderForm = renderToStaticMarkup<any>(nodes[3]);
    assert.match(reminderForm, /Start.*datetime-local.*End.*datetime-local.*All-day.*role="switch".*Project/);
    const allDayForm = renderToStaticMarkup<any>(React.createElement(get('EventForm'), {
      ...eventProps, seed: { ...eventProps.seed, allDay:true, start:'2026-11-13', end:'2026-11-13' },
    }));
    assert.match(allDayForm, /Start.*type="date".*End.*type="date".*All-day.*role="switch" checked/);
    assert.doesNotMatch(allDayForm, /role="alert"/);
    assert.match(allDayForm, /value="2026-11-12T23:50"/);
    assert.match(reminderForm, /role="switch" checked/);
    assert.match(reminderForm.match(/<input[^>]*daylight-reminder-offset[^>]*>/)?.[0] ?? '', /value="2026-11-13T08:50"/);
    assert.match(reminderForm, /10 min before/);
    assert.match(reminderForm.match(/<button[^>]*daylight-reminder-remove[^>]*>/)?.[0] ?? '', /aria-label="Remove reminder 1"/);
    const paused = renderToStaticMarkup<any>(React.createElement(get('EventForm'), {
      ...eventProps, seed: { ...eventProps.seed, remindersEnabled: false, reminderMinutes: [30, 10] },
    }));
    assert.match(paused, /role="switch"/);
    assert.doesNotMatch(paused, /daylight-reminder-(offset|remove|add)/);
    const multiple = renderToStaticMarkup<any>(React.createElement(get('EventForm'), {
      ...eventProps, seed: { ...eventProps.seed, reminderMinutes: [4461, 2] },
    }));
    assert.match(multiple, /3d 2h 21 min before/);
    assert.match(multiple, />2 min before</);
    for (const language of ['zh-CN', 'ko', 'zh-TW', 'es', 'de', 'fr', 'pt-BR'] as const) {
      store.language = language;
      i18n.setLanguage(language);
      for (const node of nodes) {
        const translated = renderToStaticMarkup<any>(node);
        assert.ok(translated.length > 0);
        assert.doesNotMatch(translated, /[ぁ-んァ-ン]/, language);
      }
      const translated = renderToStaticMarkup<any>(nodes[0]);
      const expected = { 'zh-CN':['时间线','未开始','回收站'], ko:['타임라인','시작 전','휴지통'], 'zh-TW':['時間軸','尚未開始','垃圾桶'], es:['Cronología','Pendiente','papelera'], de:['Zeitleiste','Offen','Papierkorb'], fr:['Chronologie','À faire','corbeille'], 'pt-BR':['Linha do tempo','A fazer','lixeira'] }[language];
      assert.ok(translated.includes(expected[0]), language);
      assert.ok(translated.includes(expected[1]), language);
      assert.ok(renderToStaticMarkup<any>(nodes[4]).includes(expected[2]), language);
    }
    i18n.setLanguage('ja');
    assert.ok(renderToStaticMarkup<any>(nodes[1]).includes('予定日（空欄で未定）'));
  } finally { i18n.setLanguage('ja'); }
});

test('card context menu offers work controls only for unfinished tasks and marks the current status',async()=>{
  const result=await build({entryPoints:[path.resolve('src/Kanban.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  const module={exports:{} as {cardMenuEntries:(item:Item,canDelete:boolean)=>({action:string;status?:string;checked?:boolean})[]}},require=createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{}}:uiRequire(id,require),console,Intl,Date});
  const layout=(item:Item,canDelete=true)=>module.exports.cardMenuEntries(item,canDelete).map(e=>e.action==='status'?`${e.status}${e.checked?'*':''}`:e.action).join(' ');
  const base:Item={path:'notes/T.md',title:'T',kind:'task',status:'todo',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false};
  const statuses=(current:string)=>['todo','on_going','done','on_hold','cancelled'].map(s=>s===current?`${s}*`:s).join(' ');
  assert.equal(layout(base),`open tab separator start separator ${statuses('todo')} separator delete`);
  const running={...base,status:'on_going',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:null}]};
  assert.equal(layout(running),`open tab separator pause finish separator ${statuses('on_going')} separator delete`);
  const paused={...base,status:'on_going',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-09T09:30:00')!}]};
  assert.equal(layout(paused),`open tab separator start finish separator ${statuses('on_going')} separator delete`);
  assert.equal(layout({...base,status:'done'}),`open tab separator ${statuses('done')} separator delete`);
  assert.equal(layout({...base,status:'cancelled'},false),`open tab separator ${statuses('cancelled')}`);
});

test('subtask rows detach outside card centres, re-parent on valid centres and cancel over their own parent',async()=>{
  const result=await build({entryPoints:[path.resolve('src/Kanban.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','preact','preact/*']});
  type Entry={action:string;status?:string;checked?:boolean};
  const module={exports:{} as {cardMenuEntries:(item:Item,canDelete:boolean)=>Entry[];subtaskDrop:(items:Item[],child:Item,target:Item,fraction:number)=>string}},require=createRequire(path.join(process.cwd(),'package.json'));
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{Notice:class{}}:uiRequire(id,require),console,Intl,Date});
  const base:Item={path:'notes/P.md',title:'P',kind:'task',status:'todo',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false};
  const child={...base,path:'notes/C.md',parentTaskPath:base.path};
  const grandchild={...base,path:'notes/G.md',parentTaskPath:child.path};
  const other={...base,path:'notes/X.md'};
  const items=[base,child,grandchild,other];
  const drop=(target:Item,fraction:number)=>module.exports.subtaskDrop(items,child,target,fraction);
  assert.equal(drop(base,0.5),'none');assert.equal(drop(base,0.1),'none');assert.equal(drop(child,0.5),'none');
  assert.equal(drop(other,0.5),'reparent');
  assert.equal(drop(other,0.1),'detach');assert.equal(drop(other,0.9),'detach');
  assert.equal(drop(grandchild,0.5),'detach');
  const actions=(item:Item)=>module.exports.cardMenuEntries(item,true).map(e=>e.action);
  assert.ok(actions(child).includes('detach'));assert.ok(!actions(base).includes('detach'));
});

test('Daylight views and forms emit active theme attributes and CSS token status colors', async () => {
  const result = await build({
    entryPoints: ['src/Daylight.tsx', 'src/CreateModal.tsx', 'src/EventModal.tsx', 'src/DeleteNoteModal.tsx'],
    outdir: 'unused',
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    external: ['./i18n', 'obsidian', 'preact', 'preact/*'],
  });
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  const modules = result.outputFiles.map(output => {
    const module = { exports: {} as any };
    vm.runInNewContext(output.text, {
      module,
      exports: module.exports,
      require: (id: string) => id === './i18n' ? i18n : id === 'obsidian' ? { Notice: class {}, Modal: class {}, parseYaml: JSON.parse, stringifyYaml: JSON.stringify } : uiRequire(id, require),
      Intl,
      Date,
      console,
    });
    return module.exports;
  });
  const get = (name: string) => modules.find(module => module[name])[name];
  const base: Item = {
    path: 'notes/T.md',
    title: 'タスク',
    kind: 'task',
    status: 'on_going',
    targetDate: '2026-11-06',
    start: dateTime('2026-11-06T09:00:00'),
    end: dateTime('2026-11-06T10:00:00'),
    due: null,
    projectPath: null,
    projectLabel: '',
    archived: false,
  };
  const child: Item = { ...base, path: 'notes/C.md', title: '子タスク', status: 'done', parentTaskPath: base.path };
  const eventProps = { seed: { title: '', start: '2026-11-13T09:00', end: '2026-11-13T10:00', status: 'todo', projectPath: '', memo: '' }, close: () => {} };

  for (const theme of [
    'default',
    'gruvbox',
    'gruvbox-material',
    'solarized',
    'catppuccin',
    'nord',
    'rose-pine',
    'tokyo-night',
    'everforest',
    'kanagawa',
    'github',
    'flexoki',
  ] as const) {
    const loadingStore = { subscribe: () => () => {}, snapshot: () => 1, language: 'ja', theme, isReady: () => false, items: () => [] };
    const loadingHtml = renderToStaticMarkup<any>(React.createElement(get('Daylight'), { store: loadingStore, initialDate: '2026-11-06' }));
    assert.ok(loadingHtml.includes(`data-daylight-theme="${theme}"`), `${theme} loading missing theme attr`);

    const store = { subscribe: () => () => {}, snapshot: () => 1, language: 'ja', theme, defaultReminderMinutes: 10, items: () => [base, child] };
    const html = renderToStaticMarkup<any>(React.createElement(get('Daylight'), { store, initialDate: '2026-11-06' }));
    assert.ok(html.includes(`data-daylight-theme="${theme}"`), `${theme} dashboard missing theme attr`);
    assert.ok(html.includes('--daylight-state:var(--daylight-status-on-going)'), 'slot/select should use status CSS token');
    assert.ok(html.includes('--daylight-state:var(--daylight-kanban-todo)'), 'kanban column should use kanban CSS token');
    assert.ok(html.includes('--daylight-child-state:var(--daylight-kanban-done)'), 'child status should use kanban CSS token');
    assert.doesNotMatch(html, /--daylight-(?:state|child-state):#[0-9a-fA-F]+/);

    const createHtml = renderToStaticMarkup<any>(React.createElement(get('CreateForm'), { store, kind: 'task', close: () => {} }));
    assert.ok(createHtml.includes(`data-daylight-theme="${theme}"`), `${theme} CreateForm missing theme attr`);

    const eventHtml = renderToStaticMarkup<any>(React.createElement(get('EventForm'), { ...eventProps, store }));
    assert.ok(eventHtml.includes(`data-daylight-theme="${theme}"`), `${theme} EventForm missing theme attr`);

    const deleteHtml = renderToStaticMarkup<any>(React.createElement(get('DeleteNoteForm'), { store, item: base, snapshot: { path: base.path, kind: 'task', content: '' }, close: () => {}, onDeleted: () => {} }));
    assert.ok(deleteHtml.includes(`data-daylight-theme="${theme}"`), `${theme} DeleteNoteForm missing theme attr`);
  }
});

test('project card clicks filter tasks without opening sidebar, Escape clears detail then project, and focus stays inside Daylight', async () => {
  const result = await build({
    stdin: {
      contents: "export { Daylight } from './src/Daylight'; export { setLanguage } from './src/i18n'; export { createRoot } from 'preact/compat/client'; export * as React from 'preact/compat';",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    external: ['obsidian'],
  });

  type Listener = (event: any) => void;
  class MiniNode {
    parentNode: MiniNode | null = null;
    childNodes: MiniNode[] = [];
    constructor(public nodeType: number, public ownerDocument: MiniDocument) {}
    get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
    get nextSibling(): MiniNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? this.parentNode.childNodes[idx + 1] ?? null : null;
    }
    get isConnected(): boolean {
      let cur: MiniNode | null = this;
      while (cur) {
        if (cur === this.ownerDocument.body) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent(): string {
      if (this.nodeType === 3) return (this as unknown as MiniText).data;
      return this.childNodes.map(c => c.textContent).join('');
    }
    contains(other: MiniNode | null): boolean {
      let cur: MiniNode | null = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
  }
  class MiniText extends MiniNode {
    constructor(public data: string, doc: MiniDocument) { super(3, doc); }
  }
  class MiniElement extends MiniNode {
    localName: string;
    namespaceURI = 'http://www.w3.org/1999/xhtml';
    attrs = new Map<string, string>();
    listeners = new Map<string, { fn: Listener; capture: boolean }[]>();
    style: Record<string, any> = { cssText: '', setProperty: (k: string, v: string) => { this.style[k] = v; } };
    value = '';
    disabled = false;
    checked = false;
    selected = false;
    scrollTop = 0;
    clientHeight = 500;
    scrollHeight = 1440;
    offsetHeight = 1440;
    clientTop = 0;
    focusCalls = 0;
    // Lowercase event properties ensure Preact registers lowercase DOM event names.
    onclick = null; onkeydown = null; onchange = null; oninput = null;
    onfocus = null; onblur = null; onpointerdown = null; onpointermove = null;
    onpointerup = null; onpointercancel = null; oncontextmenu = null;
    ondragstart = null; ondragover = null; ondragleave = null; ondrop = null;
    ondragend = null; onsubmit = null;
    constructor(tag: string, doc: MiniDocument, ns?: string) {
      super(1, doc);
      this.localName = tag.toLowerCase();
      if (ns) this.namespaceURI = ns;
    }
    set className(v: string) { this.setAttribute('class', v); }
    get className(): string { return this.getAttribute('class') ?? ''; }
    setAttribute(name: string, value: unknown) { this.attrs.set(name.toLowerCase(), String(value)); }
    removeAttribute(name: string) { this.attrs.delete(name.toLowerCase()); }
    getAttribute(name: string): string | null { return this.attrs.get(name.toLowerCase()) ?? null; }
    appendChild(child: MiniNode): MiniNode { return this.insertBefore(child, null); }
    insertBefore(child: MiniNode, before: MiniNode | null): MiniNode {
      if (child.parentNode && 'removeChild' in child.parentNode) (child.parentNode as MiniElement).removeChild(child);
      child.parentNode = this;
      const idx = before ? this.childNodes.indexOf(before) : -1;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child: MiniNode): MiniNode {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    addEventListener(type: string, fn: Listener, capture = false) {
      const list = this.listeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, fn: Listener, capture = false) {
      const list = this.listeners.get(type);
      if (!list) return;
      this.listeners.set(type, list.filter(item => item.fn !== fn || item.capture !== Boolean(capture)));
    }
    matches(selector: string): boolean {
      return selector.split(',').some(part => {
        const token = part.trim();
        if (!token) return false;
        const classes = [...token.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map(m => m[1]);
        const attrMatch = token.match(/\[([a-zA-Z0-9_-]+)="([^"]*)"\]/);
        const tag = token.replace(/\.[a-zA-Z0-9_-]+/g, '').replace(/\[[^\]]+\]/g, '').trim();
        if (tag && this.localName !== tag.toLowerCase()) return false;
        const elClasses = (this.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
        if (classes.some(c => !elClasses.includes(c))) return false;
        if (attrMatch && this.getAttribute(attrMatch[1]) !== attrMatch[2]) return false;
        return true;
      });
    }
    closest(selector: string): MiniElement | null {
      let cur: MiniNode | null = this;
      while (cur && cur.nodeType === 1) {
        if ((cur as MiniElement).matches(selector)) return cur as MiniElement;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector: string): MiniElement[] {
      const found: MiniElement[] = [];
      const walk = (node: MiniNode) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            const el = child as MiniElement;
            if (el.matches(selector)) found.push(el);
            walk(el);
          }
        }
      };
      walk(this);
      return found;
    }
    querySelector(selector: string): MiniElement | null { return this.querySelectorAll(selector)[0] ?? null; }
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 500, right: 500, width: 500, height: 500 }; }
    focus() { this.focusCalls++; this.ownerDocument.activeElement = this; }
    dispatch(type: string, props: Record<string, any> = {}) {
      const path: MiniElement[] = [];
      let cur: MiniNode | null = this;
      while (cur && cur.nodeType === 1) { path.unshift(cur as MiniElement); cur = cur.parentNode; }
      const event: any = {
        type,
        target: this,
        currentTarget: this,
        defaultPrevented: false,
        propagationStopped: false,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        isComposing: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        ...props,
      };
      for (const el of path) {
        if (event.propagationStopped) break;
        event.currentTarget = el;
        for (const entry of [...(el.listeners.get(type) ?? [])]) {
          if (entry.capture) entry.fn.call(el, event);
        }
      }
      for (let i = path.length - 1; i >= 0; i--) {
        if (event.propagationStopped) break;
        const el = path[i];
        event.currentTarget = el;
        for (const entry of [...(el.listeners.get(type) ?? [])]) {
          if (!entry.capture) entry.fn.call(el, event);
        }
      }
      return event;
    }
  }
  class MiniDocument {
    defaultView: any = null;
    body!: MiniElement;
    activeElement: MiniElement | null = null;
    constructor() { this.body = new MiniElement('body', this); }
    createElement(tag: string) { return new MiniElement(tag, this); }
    createElementNS(ns: string, tag: string) { return new MiniElement(tag, this, ns); }
    createTextNode(text: string) { return new MiniText(text, this); }
    querySelector(selector: string) { return this.body.querySelector(selector); }
    addEventListener() {}
    removeEventListener() {}
  }

  const doc = new MiniDocument();
  const win: any = {
    document: doc,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    ResizeObserver: class { observe() {} disconnect() {} },
    Node: MiniNode,
  };
  doc.defaultView = win;

  const module = { exports: {} as any };
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  vm.runInNewContext(result.outputFiles[0].text, {
    module,
    exports: module.exports,
    require: (id: string) => id === 'obsidian' ? { Notice: class {}, Modal: class {}, Platform: { isPhone: false }, Menu: class {}, parseYaml: JSON.parse, stringifyYaml: JSON.stringify } : require(id),
    window: win,
    document: doc,
    console,
    Intl,
    Date,
    setTimeout,
    clearTimeout,
  });
  module.exports.setLanguage('ja');

  const rows: Item[] = [
    { path: 'notes/P1.md', title: '研究', kind: 'project', status: 'on_going', targetDate: '', start: null, end: null, due: null, projectPath: null, projectLabel: '', archived: false },
    { path: 'notes/P2.md', title: '開発', kind: 'project', status: 'on_going', targetDate: '', start: null, end: null, due: null, projectPath: null, projectLabel: '', archived: false },
    { path: 'notes/T1.md', title: '研究タスク', kind: 'task', status: 'todo', targetDate: '2026-11-06', start: null, end: null, due: null, projectPath: 'notes/P1.md', projectLabel: '研究', archived: false },
    { path: 'notes/T2.md', title: '開発タスク', kind: 'task', status: 'todo', targetDate: '2026-11-06', start: null, end: null, due: null, projectPath: 'notes/P2.md', projectLabel: '開発', archived: false },
    { path: 'notes/P3.md', title: '事務', kind: 'project', status: 'on_going', targetDate: '', start: null, end: null, due: null, projectPath: null, projectLabel: '', archived: false },
    { path: 'notes/T3.md', title: '事務タスク', kind: 'task', status: 'todo', targetDate: '2026-11-06', start: null, end: null, due: null, projectPath: 'notes/P3.md', projectLabel: '事務', archived: false },
  ];
  for (const [index, project] of [rows[0], rows[1], null].entries()) {
    for (const allDay of [false, true]) {
      const title = (project?.title ?? '未分類') + (allDay ? '終日' : '会議');
      rows.push({ ...rows[2], kind: 'event', status: '', path: title + '.md', title, allDay,
        projectPath: project?.path ?? null, projectLabel: project?.title ?? '',
        start: dateTime(allDay ? '2026-11-06T00:00' : `2026-11-06T1${index}:00`),
        end: dateTime(allDay ? '2026-11-07T00:00' : `2026-11-06T1${index + 1}:00`) });
    }
  }
  const opened: { path: string; background?: boolean }[] = [];
  const store = {
    subscribe: () => () => {},
    snapshot: () => 1,
    items: () => rows,
    cachedNotes: async () => '',
    notes: async () => '',
    loadTask: async (taskPath: string) => ({ path: taskPath, title: '研究タスク', properties: { tags: ['task'], status: 'todo' }, types: {} }),
    open: async (notePath: string, background?: boolean) => { opened.push({ path: notePath, background }); },
  };
  const container = doc.createElement('div');
  const externalLeaf = doc.createElement('div');
  doc.body.appendChild(externalLeaf);
  doc.body.appendChild(container);

  const escapeRef: { current: (() => void) | null } = { current: null };
  const root = module.exports.createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 10));
  };

  root.render(module.exports.React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06', escapeRef }));
  await flush();

  const appEl = () => container.querySelector('.daylight-app')!;
  assert.equal(appEl().getAttribute('tabindex'), '-1');
  assert.ok(escapeRef.current);
  assert.equal(container.querySelector('.daylight-detail'), null);
  assert.equal(container.querySelector('.daylight-filter-chip'), null);
  assert.ok(appEl().textContent.includes('研究タスク'));
  assert.ok(appEl().textContent.includes('開発タスク'));

  // Clicking the project card body (outside buttons/select) selects the project instead of opening details.
  const checkEvents = (selected: boolean) => {
    const events = container.querySelectorAll('.daylight-slot-event');
    assert.equal(events.length, 6);
    for (const event of events) {
      assert.equal(event.style['--daylight-state'], 'var(--daylight-status-on-going)');
      assert.equal(event.matches('.is-project-match'), selected && event.textContent.includes('研究'));
    }
    assert.equal(container.querySelectorAll('.is-project-match').length, selected ? 2 : 0);
  };
  checkEvents(false);
  const researchCard = container.querySelectorAll('.daylight-project')[0];
  researchCard.dispatch('click');
  await flush();
  assert.ok(container.querySelectorAll('.daylight-project')[0].matches('.is-selected'));
  assert.equal(container.querySelector('.daylight-detail'), null);
  assert.ok(container.querySelector('.daylight-filter-chip')?.textContent.includes('研究'));
  assert.ok(appEl().textContent.includes('研究タスク'));
  checkEvents(true);
  assert.ok(!appEl().textContent.includes('開発タスク'));

  // Cmd/Ctrl+click on the project card opens the note in the background without toggling selection or opening details.
  const modEvent = researchCard.dispatch('click', { metaKey: true });
  await flush();
  assert.equal(modEvent.defaultPrevented, true);
  assert.deepEqual(opened, [{ path: 'notes/P1.md', background: true }]);
  assert.ok(container.querySelectorAll('.daylight-project')[0].matches('.is-selected'));
  assert.equal(container.querySelector('.daylight-detail'), null);

  // Clicking the selected project card again clears the project selection.
  container.querySelectorAll('.daylight-project')[0].dispatch('click');
  await flush();
  assert.equal(container.querySelector('.daylight-filter-chip'), null);
  checkEvents(false);
  assert.ok(appEl().textContent.includes('開発タスク'));

  // Selecting more projects widens the board to all of them; each can be removed on its own.
  const board = () => container.querySelectorAll('.daylight-kanban-card').map(card => card.textContent).join('|');
  const chips = () => container.querySelectorAll('.daylight-filter-chip');
  for (const index of [0, 1]) {
    container.querySelectorAll('.daylight-project')[index].dispatch('click');
    await flush();
  }
  assert.deepEqual(container.querySelectorAll('.daylight-project').map(card => card.matches('.is-selected')), [true, true, false]);
  assert.deepEqual(chips().map(chip => chip.textContent), ['研究', '開発']);
  assert.ok(board().includes('研究タスク') && board().includes('開発タスク') && !board().includes('事務タスク'));
  assert.equal(container.querySelectorAll('.is-project-match').length, 4);
  chips()[0].dispatch('click');
  await flush();
  assert.deepEqual(chips().map(chip => chip.textContent), ['開発']);
  assert.ok(!board().includes('研究タスク') && board().includes('開発タスク'));
  container.querySelectorAll('.daylight-project')[0].dispatch('click');
  await flush();
  // One Escape clears every selected project.
  escapeRef.current!();
  await flush();
  assert.equal(chips().length, 0);
  assert.ok(board().includes('事務タスク'));

  // Select project, open a task card while focus is on an external Obsidian pane, then press Escape twice.
  container.querySelectorAll('.daylight-project')[0].dispatch('click');
  await flush();
  externalLeaf.focus();
  const focusBeforeOpen = externalLeaf.focusCalls;
  const taskCard = container.querySelector('.daylight-kanban-card')!;
  taskCard.dispatch('click');
  await flush();
  assert.ok(container.querySelector('.daylight-detail'));
  assert.ok(container.querySelectorAll('.daylight-project')[0].matches('.is-selected'));

  // First Escape closes the detail sidebar, preserves project selection, and keeps focus inside Daylight.
  escapeRef.current!();
  await flush();
  assert.equal(container.querySelector('.daylight-detail'), null);
  assert.ok(container.querySelectorAll('.daylight-project')[0].matches('.is-selected'));
  assert.equal(externalLeaf.focusCalls, focusBeforeOpen);
  assert.equal(appEl().contains(doc.activeElement), true);

  // Second Escape clears the project selection.
  escapeRef.current!();
  await flush();
  assert.equal(container.querySelector('.daylight-filter-chip'), null);
  assert.equal(container.querySelectorAll('.daylight-project')[0].matches('.is-selected'), false);
  assert.ok(appEl().textContent.includes('開発タスク'));

  // Third Escape leaves Daylight cleanly without errors.
  escapeRef.current!();
  await flush();
  assert.equal(container.querySelector('.daylight-detail'), null);

  // Explicit project detail button still opens the project sidebar when clicked.
  const detailBtn = container.querySelector('[aria-label="研究の詳細"]')!;
  detailBtn.dispatch('click');
  await flush();
  assert.equal(container.querySelector('.daylight-detail')?.getAttribute('aria-label'), '研究');

  // Embedded mode (no escapeRef) handles Escape on .daylight-app unless an Obsidian menu/modal overlay is open.
  root.render(module.exports.React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06' }));
  await flush();
  const menuOverlay = doc.createElement('div');
  menuOverlay.className = 'menu';
  doc.body.appendChild(menuOverlay);
  const blockedEscape = appEl().dispatch('keydown', { key: 'Escape' });
  await flush();
  assert.equal(blockedEscape.defaultPrevented, false);
  assert.ok(container.querySelector('.daylight-detail'));

  doc.body.removeChild(menuOverlay);
  const handledEscape = appEl().dispatch('keydown', { key: 'Escape' });
  await flush();
  assert.equal(handledEscape.defaultPrevented, true);
  assert.equal(handledEscape.propagationStopped, true);
  assert.equal(container.querySelector('.daylight-detail'), null);

  root.unmount();
});

test('Command+Enter saves open detail sidebar sequentially across properties and memo regardless of focus', async () => {
  const result = await build({
    stdin: {
      contents: "export { Daylight } from './src/Daylight'; export { setLanguage } from './src/i18n'; export { createRoot } from 'preact/compat/client'; export * as React from 'preact/compat';",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    external: ['obsidian'],
  });

  type Listener = (event: any) => void;
  class MiniNode {
    parentNode: MiniNode | null = null;
    childNodes: MiniNode[] = [];
    constructor(public nodeType: number, public ownerDocument: MiniDocument) {}
    get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
    get nextSibling(): MiniNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? this.parentNode.childNodes[idx + 1] ?? null : null;
    }
    get isConnected(): boolean {
      let cur: MiniNode | null = this;
      while (cur) {
        if (cur === this.ownerDocument.body) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent(): string {
      if (this.nodeType === 3) return (this as unknown as MiniText).data;
      return this.childNodes.map(c => c.textContent).join('');
    }
    contains(other: MiniNode | null): boolean {
      let cur: MiniNode | null = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
  }
  class MiniText extends MiniNode {
    constructor(public data: string, doc: MiniDocument) { super(3, doc); }
  }
  class MiniElement extends MiniNode {
    localName: string;
    namespaceURI = 'http://www.w3.org/1999/xhtml';
    attrs = new Map<string, string>();
    listeners = new Map<string, { fn: Listener; capture: boolean }[]>();
    style: Record<string, any> = { cssText: '', setProperty: (k: string, v: string) => { this.style[k] = v; } };
    value = '';
    disabled = false;
    checked = false;
    selected = false;
    scrollTop = 0;
    clientHeight = 500;
    scrollHeight = 1440;
    offsetHeight = 1440;
    clientTop = 0;
    onclick = null; onkeydown = null; onchange = null; oninput = null;
    onfocus = null; onblur = null; onpointerdown = null; onpointermove = null;
    onpointerup = null; onpointercancel = null; oncontextmenu = null;
    ondragstart = null; ondragover = null; ondragleave = null; ondrop = null;
    ondragend = null; onsubmit = null;
    constructor(tag: string, doc: MiniDocument, ns?: string) {
      super(1, doc);
      this.localName = tag.toLowerCase();
      if (ns) this.namespaceURI = ns;
    }
    set className(v: string) { this.setAttribute('class', v); }
    get className(): string { return this.getAttribute('class') ?? ''; }
    setAttribute(name: string, value: unknown) { this.attrs.set(name.toLowerCase(), String(value)); }
    removeAttribute(name: string) { this.attrs.delete(name.toLowerCase()); }
    getAttribute(name: string): string | null { return this.attrs.get(name.toLowerCase()) ?? null; }
    appendChild(child: MiniNode): MiniNode { return this.insertBefore(child, null); }
    insertBefore(child: MiniNode, before: MiniNode | null): MiniNode {
      if (child.parentNode && 'removeChild' in child.parentNode) (child.parentNode as MiniElement).removeChild(child);
      child.parentNode = this;
      const idx = before ? this.childNodes.indexOf(before) : -1;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child: MiniNode): MiniNode {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    addEventListener(type: string, fn: Listener, capture = false) {
      const list = this.listeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, fn: Listener, capture = false) {
      const list = this.listeners.get(type);
      if (!list) return;
      this.listeners.set(type, list.filter(item => item.fn !== fn || item.capture !== Boolean(capture)));
    }
    matches(selector: string): boolean {
      return selector.split(',').some(part => {
        const token = part.trim();
        if (!token) return false;
        const classes = [...token.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map(m => m[1]);
        const attrMatch = token.match(/\[([a-zA-Z0-9_-]+)="([^"]*)"\]/);
        const tag = token.replace(/\.[a-zA-Z0-9_-]+/g, '').replace(/\[[^\]]+\]/g, '').trim();
        if (tag && this.localName !== tag.toLowerCase()) return false;
        const elClasses = (this.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
        if (classes.some(c => !elClasses.includes(c))) return false;
        if (attrMatch && this.getAttribute(attrMatch[1]) !== attrMatch[2]) return false;
        return true;
      });
    }
    closest(selector: string): MiniElement | null {
      let cur: MiniNode | null = this;
      while (cur && cur.nodeType === 1) {
        if ((cur as MiniElement).matches(selector)) return cur as MiniElement;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector: string): MiniElement[] {
      const found: MiniElement[] = [];
      const walk = (node: MiniNode) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            const el = child as MiniElement;
            if (el.matches(selector)) found.push(el);
            walk(el);
          }
        }
      };
      walk(this);
      return found;
    }
    querySelector(selector: string): MiniElement | null { return this.querySelectorAll(selector)[0] ?? null; }
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 500, right: 500, width: 500, height: 500 }; }
    focus() { this.ownerDocument.activeElement = this; }
    reportValidity() { return true; }
    dispatch(type: string, props: Record<string, any> = {}) {
      const path: MiniElement[] = [];
      let cur: MiniNode | null = this;
      while (cur && cur.nodeType === 1) { path.unshift(cur as MiniElement); cur = cur.parentNode; }
      const event: any = {
        type,
        target: this,
        currentTarget: this,
        defaultPrevented: false,
        propagationStopped: false,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        isComposing: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        ...props,
      };
      for (const el of path) {
        if (event.propagationStopped) break;
        event.currentTarget = el;
        for (const entry of [...(el.listeners.get(type) ?? [])]) {
          if (entry.capture) entry.fn.call(el, event);
        }
      }
      for (let i = path.length - 1; i >= 0; i--) {
        if (event.propagationStopped) break;
        const el = path[i];
        event.currentTarget = el;
        for (const entry of [...(el.listeners.get(type) ?? [])]) {
          if (!entry.capture) entry.fn.call(el, event);
        }
      }
      return event;
    }
  }
  class MiniDocument {
    defaultView: any = null;
    body!: MiniElement;
    activeElement: MiniElement | null = null;
    constructor() { this.body = new MiniElement('body', this); }
    createElement(tag: string) { return new MiniElement(tag, this); }
    createElementNS(ns: string, tag: string) { return new MiniElement(tag, this, ns); }
    createTextNode(text: string) { return new MiniText(text, this); }
    querySelector(selector: string) { return this.body.querySelector(selector); }
    addEventListener() {}
    removeEventListener() {}
  }

  const doc = new MiniDocument();
  const win: any = {
    document: doc,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    ResizeObserver: class { observe() {} disconnect() {} },
    Node: MiniNode,
  };
  doc.defaultView = win;

  const module = { exports: {} as any };
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  vm.runInNewContext(result.outputFiles[0].text, {
    module,
    exports: module.exports,
    require: (id: string) => id === 'obsidian' ? { Notice: class {}, Modal: class {}, Platform: { isPhone: false }, Menu: class {}, parseYaml: JSON.parse, stringifyYaml: JSON.stringify } : require(id),
    window: win,
    document: doc,
    console,
    Intl,
    Date,
    setTimeout,
    clearTimeout,
  });
  module.exports.setLanguage('ja');

  let rows: Item[] = [
    { path: 'notes/T1.md', title: '元のタスク', kind: 'task', status: 'todo', targetDate: '2026-11-06', start: null, end: null, due: null, projectPath: null, projectLabel: '', archived: false },
  ];
  let rev = 1;
  const listeners = new Set<() => void>();
  const bump = () => { rev++; for (const fn of listeners) fn(); };
  const notesMap = new Map<string, string>();
  const calls: string[] = [];
  const updatedTasks: { path: string; patch: Record<string, unknown>; nextTitle?: string }[] = [];
  const savedMemos: { path: string; text: string }[] = [];
  const store = {
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    snapshot: () => rev,
    items: () => rows,
    cachedNotes: async (p: string) => notesMap.get(p) ?? '',
    notes: async (p: string) => notesMap.get(p) ?? '',
    loadTask: async (taskPath: string) => {
      const current = rows.find(r => r.path === taskPath);
      return { path: taskPath, title: current?.title ?? '', properties: { tags: ['task'], status: current?.status ?? 'todo' }, types: {} };
    },
    updateTask: async (snapshot: { path: string; title?: string }, patch: Record<string, unknown>, nextTitle?: string) => {
      calls.push(`updateTask:${snapshot.path}->${nextTitle ?? snapshot.title ?? ''}`);
      updatedTasks.push({ path: snapshot.path, patch, nextTitle });
      const nextPath = nextTitle ? `notes/${nextTitle}.md` : snapshot.path;
      rows = rows.map(r => r.path === snapshot.path ? { ...r, path: nextPath, title: nextTitle ?? r.title } : r);
      const existingNote = notesMap.get(snapshot.path);
      if (existingNote !== undefined && nextPath !== snapshot.path) {
        notesMap.set(nextPath, existingNote);
        notesMap.delete(snapshot.path);
      }
      bump();
      return { path: nextPath };
    },
    memo: async (notePath: string, text: string) => {
      calls.push(`memo:${notePath}:${text}`);
      savedMemos.push({ path: notePath, text });
      notesMap.set(notePath, `${notesMap.get(notePath) ?? ''}\n${text}`.trim());
      bump();
    },
  };

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const saveDetailRef: { current: (() => void) | null } = { current: null };
  const escapeRef: { current: (() => void) | null } = { current: null };
  const root = module.exports.createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 10));
  };

  const triggerSave = () => {
    const fn = saveDetailRef.current;
    assert.ok(fn);
    fn();
  };
  const triggerEscape = () => {
    const fn = escapeRef.current;
    assert.ok(fn);
    fn();
  };

  root.render(module.exports.React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06', escapeRef, saveDetailRef }));
  await flush();

  // Closed sidebar leaves saveDetailRef null.
  assert.equal(saveDetailRef.current, null);

  // Open task sidebar; focus is on heading outside both forms.
  container.querySelector('.daylight-kanban-card')!.dispatch('click');
  await flush();
  assert.ok(saveDetailRef.current);
  assert.equal(doc.activeElement?.localName, 'h2');

  const detail = container.querySelector('.daylight-detail')!;
  assert.match(detail.textContent, /プロパティ[\s\S]*プロジェクト[\s\S]*親タスク[\s\S]*メモ[\s\S]*予定日[\s\S]*完了日時/);

  // Edit title only (without focusing inside the form), then save via Command+Enter handler.
  const titleInput = container.querySelector('[aria-label="タイトル"]')!;
  titleInput.value = '変更後タスク';
  titleInput.dispatch('input');
  await flush();
  doc.body.focus();
  triggerSave();
  await flush();
  assert.deepEqual(calls, ['updateTask:notes/T1.md->変更後タスク']);
  assert.equal(savedMemos.length, 0);
  assert.equal(container.querySelector('.daylight-detail')?.getAttribute('aria-label'), '変更後タスク');

  // Edit memo only and trigger Command+Enter handler: does not call updateTask again.
  const memoBox = container.querySelector('[aria-label="メモを追記"]')!;
  memoBox.value = '単独メモ';
  memoBox.dispatch('input');
  await flush();
  container.querySelector('.daylight-app')!.focus();
  triggerSave();
  await flush();
  assert.deepEqual(savedMemos, [{ path: 'notes/変更後タスク.md', text: '単独メモ' }]);
  assert.equal(updatedTasks.length, 1);
  assert.equal(container.querySelector('[aria-label="メモを追記"]')!.value, '');

  // Edit BOTH title (rename) AND memo while memo has focus: updateTask saves & renames first, then memo appends to renamed path.
  container.querySelector('[aria-label="タイトル"]')!.value = '最終タスク';
  container.querySelector('[aria-label="タイトル"]')!.dispatch('input');
  container.querySelector('[aria-label="メモを追記"]')!.value = '同時メモ';
  container.querySelector('[aria-label="メモを追記"]')!.dispatch('input');
  await flush();
  container.querySelector('[aria-label="メモを追記"]')!.focus();
  triggerSave();
  await flush();
  assert.deepEqual(calls.slice(-2), ['updateTask:notes/変更後タスク.md->最終タスク', 'memo:notes/最終タスク.md:同時メモ']);
  assert.equal(container.querySelector('[aria-label="メモを追記"]')!.value, '');
  assert.equal(container.querySelector('.daylight-detail')?.getAttribute('aria-label'), '最終タスク');

  // Invalid task title with dirty memo stops before saving memo and keeps memo draft intact.
  container.querySelector('[aria-label="タイトル"]')!.value = '   ';
  container.querySelector('[aria-label="タイトル"]')!.dispatch('input');
  container.querySelector('[aria-label="メモを追記"]')!.value = '残るメモ';
  container.querySelector('[aria-label="メモを追記"]')!.dispatch('input');
  await flush();
  triggerSave();
  await flush();
  assert.equal(savedMemos.length, 2);
  assert.equal(container.querySelector('[aria-label="メモを追記"]')!.value, '残るメモ');
  assert.ok(container.querySelector('.daylight-detail')?.querySelector('.daylight-error'));

  // Embedded mode (no saveDetailRef): Command+Enter on .daylight-app saves when no Obsidian overlay is open.
  root.render(module.exports.React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06' }));
  await flush();
  container.querySelector('[aria-label="タイトル"]')!.value = '最終タスク';
  container.querySelector('[aria-label="タイトル"]')!.dispatch('input');
  await flush();

  const overlay = doc.createElement('div');
  overlay.className = 'modal-container';
  doc.body.appendChild(overlay);
  const blocked = container.querySelector('.daylight-app')!.dispatch('keydown', { key: 'Enter', metaKey: true });
  await flush();
  assert.equal(blocked.defaultPrevented, false);
  assert.equal(savedMemos.length, 2);

  doc.body.removeChild(overlay);
  const saved = container.querySelector('.daylight-app')!.dispatch('keydown', { key: 'Enter', metaKey: true });
  await flush();
  assert.equal(saved.defaultPrevented, true);
  assert.equal(saved.propagationStopped, true);
  assert.deepEqual(savedMemos[2], { path: 'notes/最終タスク.md', text: '残るメモ' });

  // Closing the sidebar clears saveDetailRef.current back to null.
  root.render(module.exports.React.createElement(module.exports.Daylight, { store, initialDate: '2026-11-06', escapeRef, saveDetailRef }));
  await flush();
  assert.ok(saveDetailRef.current);
  triggerEscape();
  await flush();
  assert.equal(container.querySelector('.daylight-detail'), null);
  assert.equal(saveDetailRef.current, null);

  root.unmount();
});
