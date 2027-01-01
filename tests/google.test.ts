import {test} from 'node:test';
import assert from 'node:assert/strict';
import { changes, Client, eventPath, HttpError, taskPath, type GoogleApi } from '../src/google/api';
import { Conflict, keys, mergeMemo, properties, taskBody, eventBody, remoteSchedule, type Fields, type Remote } from '../src/google/properties';
import { deletionPlan, Sync, type Notes, type Note, type State } from '../src/google/sync';
import { recordWorkStatus } from '../src/execution';
import { localTimestamp } from '../src/model';

const fm = {status:'on_going',project:'[[private/path/Study]]',target_date:'2026-12-21',
  schedule_start:'2026-12-21T13:00:00',schedule_end:'2026-12-21T14:00:00',due:'2026-12-25T15:00:00'};
const appointment = ():Remote=>({id:'google',etag:'one',summary:'Meeting',
  start:{dateTime:new Date(Date.now()+3600000).toISOString()}, end:{dateTime:new Date(Date.now()+7200000).toISOString()},
  description:'Manual notes'});
test('property blocks use Daylight keys, allowlist and preserve manual notes',()=>{
  const block = properties('task',{...fm,task_sessions:['secret'],memo:'private',api_key:'private'},[...keys.task,'api_key']);
  assert.equal(block,'[Daylight]\nproject: Study\nstatus: on_going\ntarget_date: 2026-12-21\ndue: 2026-12-25T15:00:00\n[/Daylight]');
  assert.equal(properties('event',{all_day:true,reminder_minutes:[5,10],reminders_enabled:false},keys.event),
    '[Daylight]\nall_day: true\nreminders_enabled: false\nreminder_minutes: [5,10]\n[/Daylight]');
  const next = properties('task', {...fm,status:'done'}, ['status']);
  const before = '前\n'+block+'\nAfter';
  assert.equal(mergeMemo(before,block,next),'前\n'+next+'\nAfter');
  assert.equal(mergeMemo(before,block,block),before);
  for (const text of [before+block,before.replace('Study','Edits'),'[Daylight]', 'deleted'])
    assert.throws(()=>mergeMemo(text,block,next),Conflict);
  assert.deepEqual(taskBody('Plan',fm),{title:'Plan',due:'2026-12-21T00:00:00.000Z'});
  assert.equal(taskBody('Plan',{due:fm.due}).due,null);
});
test('all-day dates remain exclusive, timed events preserve instants',()=>{
  const row = {id:'x',etag:'1',summary:'Trip',start:{date:'2026-12-30'},end:{date:'2027-01-02'}};
  assert.deepEqual(eventBody(remoteSchedule(row)),{summary:'Trip',start:row.start,end:row.end});
  const timed = {...row,start:{dateTime:'2026-11-09T11:00:00+09:00'},end:{dateTime:'2026-11-09T12:00:00+09:00'}};
  assert.deepEqual(eventBody(remoteSchedule(timed)).start,{dateTime:'2026-11-09T02:00:00.000Z'});
});
test('expired cursor restarts bounded pagination, incremental queries omit time filters',async ()=>{
  const calls:string[] = [];
  const api:GoogleApi={async call<T>(path:string){
    calls.push(path);
    if(calls.length===1) throw new HttpError(410);
    return (calls.length===2 ? {items:[appointment()],nextPageToken:'next'}:{nextSyncToken:'new'}) as T;
  }};
  const result = await changes(api,'events','expired',Date.now());
  assert.doesNotMatch(calls[0],/timeMin|timeMax/);
  assert.match(calls[1],/timeMin=/);
  assert.match(calls[2],/pageToken=next/);
  assert.equal(result.token,'new');
  assert.equal(result.rows.length,1);
  assert.ok(result.full);
});
test('client refreshes expired access and sends only access token to Google',async ()=>{
  let attempts = 0;
  const api = new Client('https://example.org',async(url,method,headers,body)=>{
    if(url==='https://example.org/refresh'){
      assert.equal(body,JSON.stringify({session:'opaque'}));
      return {status:200,data:{access:'abc',seconds:3600}};
    }
    assert.match(url,/^https:\/\/www.googleapis.com\//);
    assert.equal(headers.Authorization,'Bearer abc');
    if (url.includes('calendarList')) return {status:200,data:{items:[{id:'account',primary:true,accessRole:'owner'}]}};
    assert.equal(headers['If-Match'],'old');
    return {status:++attempts===1?401:200,data:{}};
  },'opaque');
  api.bind('account','account');
  await api.call(eventPath('account')+'/id','PATCH',{},'old');
  assert.equal(attempts,2);
  api.stop();
  await assert.rejects(()=>api.call('calendar'),HttpError);
});

function fixture() {
  const rows = new Map<string,Remote>();
  const local:Note[] = [];
  const calls:{path:string;method:string;body?:Fields;etag?:string}[]=[];
  const state:State = {links:{},fields:[...keys.event,...keys.task],calendar:'primary'};
  let fail = 0;
  const notes:Notes = {
    async list(){return local;},
    async importEvent(id,s) {
      const note:Note = {id,title:s.title,kind:'event',path:'a.md',fm:{schedule_start:s.start,schedule_end:s.end,status:'todo'}};
      local.push(note); return note;
    },
    async importTask(){throw new Error('unused');},
    async update(note,edit) {
      if(edit.task) {
        note.title=edit.task.title;
        note.fm.target_date=edit.task.targetDate;
      }
      if(edit.event) {
        note.title = edit.event.title;
        Object.assign(note.fm,{schedule_start:edit.event.start,schedule_end:edit.event.end});
      }
      if(edit.completed) {
        const previous = note.fm.status;
        note.fm.status = 'done';
        recordWorkStatus(note.fm,previous,edit.completed);
      }
      if(edit.removed && note.kind==='task') note.fm.schedule_start=note.fm.schedule_end=null;
      else if(edit.removed) note.fm.google_deleted = true;
      return note;
    },
  };
  const api:GoogleApi={async call<T>(path:string,method='GET',body?:Fields,etag?:string) {
    calls.push({path,method,body,etag});
    if(fail) throw new HttpError(fail);
    const isTask = path.startsWith(taskPath);
    if (path.includes('?')) return {items:[...rows.values()].filter(row=>!!row.title===isTask),nextSyncToken:'token'} as T;
    const id = method==='POST' ? String(body?.id ?? 'task1') : path.split('/').pop()!;
    const row = rows.get(id);
    if(method==='GET') return row as T;
    if(method==='DELETE'){rows.delete(id);return {} as T;}
    const updated = {...row,...body, id,etag:'etag-'+calls.length};
    rows.set(id,updated);
    return updated as T;
  }};
  const engine = new Sync(api,notes,state,()=>{},()=>true);
  function add(kind:'event'|'task') {
    const note:Note = {kind,id:'abc',path:'a.md',title:'Plan',fm:{...fm}};
    local.push(note);
    state.links.abc = {kind,label:'Plan'};
    return note;
  }
  return {engine,local,calls,state,rows,add,fail:(n:number)=>{fail=n;}};
}

test('task creation is date-only, remote completion closes work at completion time exactly once',async ()=>{
  const {engine,add,rows,calls} = fixture();
  const note = add('task');
  note.fm.task_sessions = ['2026-12-21T13:00:00..'];
  await engine.run(false);
  const task = rows.get('task1')!;
  assert.equal(task.due,'2026-12-21T00:00:00.000Z');
  assert.equal(task.notes,properties('task',fm,keys.task,note.id));
  const at = new Date('2026-12-21T13:45:00');
  Object.assign(task,{status:'completed',completed:at.toISOString(),notes:'Manual\n'+task.notes});
  await engine.run(true);
  assert.equal(note.fm.status,'done');
  assert.equal(note.fm['completed at'],localTimestamp(at.getTime()));
  assert.equal(note.fm.task_end,undefined);
  assert.deepEqual(note.fm.task_sessions,['2026-12-21T13:00:00..'+localTimestamp(at.getTime())]);
  assert.match(rows.get('task1')!.notes!,/^Manual\n\[Daylight\][\s\S]*status: done/);
  assert.ok(calls.some(c=>c.path.includes('showHidden=true')&&c.path.includes('showCompleted=true')));
  await engine.run(true);
  assert.equal(calls.filter(c=>c.method==='PATCH').length,1);
});
test('local task completion patches Google and uncertain task inserts are not repeated',async ()=>{
  const f = fixture(), note=f.add('task');
  await f.engine.run(false);
  note.fm.status='done';
  await f.engine.run(false);
  assert.equal(f.rows.get('task1')?.status,'completed');
  const other = fixture();
  const unscheduled = other.add('task');
  unscheduled.fm.schedule_start=unscheduled.fm.schedule_end=null;
  other.fail(503);
  await assert.rejects(()=>other.engine.run(false));
  other.fail(0);
  await other.engine.run(false);
  assert.equal(other.calls.length,1);
  assert.equal(other.state.links.abc.conflict,true);
});
test('local event changes patch specific fields, preserve manual text, and enforce etags',async ()=>{
  const f=fixture(),note=f.add('event');
  await f.engine.run(false);
  await f.engine.run(false);
  assert.equal(f.calls.length,1);
  const row=f.rows.get('abc')!;
  row.description='manual\n'+row.description;
  note.fm.schedule_end='2026-12-21T15:00:00';
  await f.engine.run(false);
  assert.equal(f.calls.at(-1)?.etag,row.etag);
  assert.match(f.rows.get('abc')!.description!,/^manual\n/);
  assert.equal(f.calls.at(-1)?.body?.summary,undefined);
  // A deletion never reaches Google while a note with the ID is still in the vault.
  f.state.links.abc.deleting=true;
  await f.engine.run(false);
  assert.ok(f.rows.has('abc'));
  assert.equal(f.state.links.abc.deleting,false);
  f.local.splice(f.local.indexOf(note),1);
  f.state.links.abc.deleting=true;
  await f.engine.run(false);
  assert.ok(!f.rows.has('abc'));
});
test('Google deletes recover from stale revisions and lost inserts, and give up visibly otherwise',async ()=>{
  // A Google-side edit after the last sync changes the ETag. Re-read once and delete that revision.
  // Calendar rejects a DELETE whose ETag is not the current revision.
  const strict=(f:ReturnType<typeof fixture>)=>{
    const api=(f.engine as unknown as {api:GoogleApi}).api, call=api.call.bind(api);
    api.call=(async (path:string,method?:string,body?:Fields,etag?:string)=>{
      if(method==='DELETE'&&etag!==f.rows.get(path.split('/').pop()!)?.etag) throw new HttpError(412);
      return call(path,method,body,etag);
    }) as GoogleApi['call'];
    return api;
  };
  const a=fixture(),event=a.add('event');
  await a.engine.run(false);
  a.local.splice(a.local.indexOf(event),1);
  a.rows.get('abc')!.etag='edited-in-google';
  strict(a);
  a.state.links.abc.deleting=true;
  await a.engine.run(false);
  assert.ok(!a.rows.has('abc'));
  assert.equal(a.state.links.abc.removed,true);
  // An event whose insert result was lost is addressed by its Daylight ID.
  const b=fixture(),lost=b.add('event');
  b.rows.set('abc',{id:'abc',etag:'e1',summary:'Plan'});
  b.local.splice(b.local.indexOf(lost),1);
  b.state.links.abc.deleting=true;
  await b.engine.run(false);
  assert.ok(!b.rows.has('abc'));
  // A task whose insert result was lost is found by its marker in a full list, then deleted.
  const c=fixture(),id='a'.repeat(32);
  c.state.links[id]={kind:'task',label:'Plan',sending:true,deleting:true};
  c.rows.set('remote-task',{id:'remote-task',etag:'t',title:'Plan',notes:properties('task',fm,keys.task,id)});
  await c.engine.run(false);
  assert.ok(c.rows.has('remote-task'),'a push without a full list must not guess');
  await c.engine.run(true);
  assert.ok(!c.rows.has('remote-task'));
  assert.equal(c.state.links[id].removed,true);
  // Nothing carries the ID: the insert never happened, so the link is dropped instead of becoming a conflict.
  const d=fixture(),never=d.add('task');
  d.local.splice(d.local.indexOf(never),1);
  Object.assign(d.state.links.abc,{sending:true,deleting:true});
  await d.engine.run(true);
  assert.equal(d.state.links.abc,undefined);
  // Read-only items and failures stop syncing, keep the Google item and tell the user.
  const failed:string[]=[];
  const e=fixture(),locked=e.add('event');
  await e.engine.run(false);
  e.local.splice(e.local.indexOf(locked),1);
  const engine=new Sync(strict(e),{list:async()=>e.local,importEvent:async()=>{throw new Error('unused');},importTask:async()=>{throw new Error('unused');},update:async n=>n},
    e.state,()=>{},()=>true,link=>failed.push(link.label));
  e.rows.get('abc')!.etag='other';
  e.rows.get('abc')!.organizer={self:false};
  e.state.links.abc.deleting=true;
  await engine.run(false);
  assert.ok(e.rows.has('abc'));
  assert.deepEqual(failed,['Plan']);
  assert.equal(e.state.links.abc.deleting,false);
  assert.equal(e.state.links.abc.removed,true);
  assert.equal(e.state.links.abc.conflict,false);
});
test('deleting a task or moving an event in Daylight reaches Google',async ()=>{
  const t=fixture(),task=t.add('task');
  await t.engine.run(false);
  assert.ok(t.rows.has('task1'));
  t.local.splice(t.local.indexOf(task),1);
  t.state.links.abc.deleting=true;
  await t.engine.run(false);
  assert.ok(!t.rows.has('task1'));
  assert.equal(t.calls.at(-1)?.method,'DELETE');
  assert.equal(t.calls.at(-1)?.etag,undefined);
  assert.equal(t.state.links.abc.removed,true);
  const e=fixture(),event=e.add('event');
  await e.engine.run(false);
  event.fm.schedule_start='2026-12-21T15:00:00';
  event.fm.schedule_end='2026-12-21T16:30:00';
  await e.engine.run(false);
  const patch=e.calls.at(-1)!;
  assert.equal(patch.method,'PATCH');
  assert.match(JSON.stringify(patch.body),/15:00:00/);
  assert.match(JSON.stringify(patch.body),/16:30:00/);
});
test('remote event imports once, preserves edits, deletion retains the local document',async ()=>{
  const f=fixture(),row=appointment();
  f.rows.set(row.id,row);
  await f.engine.run(true);
  await f.engine.run(false);
  await f.engine.run(true);
  assert.equal(f.local.length,1);
  assert.equal(f.calls.filter(c=>c.method!=='GET').length,1);
  assert.equal(f.rows.get(row.id)!.description,'Manual notes\n\n[Daylight]\ndaylight-id: '+f.local[0].id+'\n[/Daylight]');
  f.rows.get(row.id)!.summary='Moved';
  await f.engine.run(true);
  assert.equal(f.local[0].title,'Moved');
  f.local[0].title='Local';
  await f.engine.run(false);
  assert.match(f.rows.get(row.id)!.description!,/^Manual notes\n\n\[Daylight\]/);
  f.rows.get(row.id)!.status='cancelled';
  await f.engine.run(true);
  assert.ok(f.local[0].fm.google_deleted);
});
test('concurrent changes, copied identifiers and read-only invitations never overwrite Google',async ()=>{
  const f=fixture(),row=appointment();
  row.attendees=[{}];
  f.rows.set(row.id,row);
  await f.engine.run(true);
  f.local[0].title='Change';
  await f.engine.run(false);
  assert.ok(f.state.links[f.local[0].id].conflict);
  delete row.attendees;
  row.summary='Other change';
  await f.engine.run(true);
  assert.ok(f.state.links[f.local[0].id].conflict);
  f.local.push({...f.local[0]});
  await f.engine.run(false);
  assert.ok(f.calls.every(c=>c.method==='GET'));
});

test('event conflict selection is bound to the reviewed revisions',async ()=>{
  const f=fixture(), row=appointment();
  f.rows.set(row.id,row);
  await f.engine.run(true);
  const note = f.local[0], link = f.state.links[note.id];
  Object.assign(row,f.rows.get(row.id));
  f.rows.set(row.id,row);
  note.title='Local';
  row.summary='Remote';
  row.etag='two';
  await f.engine.run(true);
  assert.equal(link.review?.google?.title,'Remote');
  link.review!.choice='local';
  row.etag='three';
  row.summary='Changed again';
  await f.engine.run(true);
  assert.equal(link.review?.choice,undefined);
  assert.equal(link.review?.google?.title,'Changed again');
  link.review!.choice='google';
  await f.engine.run(true);
  assert.equal(note.title,'Changed again');
  assert.equal(link.review,undefined);
  assert.equal(link.conflict,false);
});
test('changing the memo allowlist never publishes untouched calendar imports',async ()=>{
  const f=fixture(), row=appointment();
  f.rows.set(row.id,row);
  await f.engine.run(true);
  f.calls.length=0;
  f.state.fields = ['target_date'];
  await f.engine.run(false);
  await f.engine.run(true);
  assert.ok(f.calls.every(c=>c.method==='GET'));
});
test('poll without changes does not read every linked event again',async ()=>{
  const f=fixture(),row=appointment();
  f.rows.set(row.id,row);
  await f.engine.run(true);
  f.rows.clear();
  f.calls.length=0;
  await f.engine.run(true);
  // One incremental request each for events and tasks.
  assert.equal(f.calls.length,2);
  assert.match(f.calls[0].path,/syncToken=token/);
  assert.match(f.calls[1].path,/updatedMin=/);
});

function identified(kind:'event'|'task') {
  const f=fixture(), note=f.add(kind);
  const id=crypto.randomUUID().replace(/-/g,'');
  note.id=id;
  note.fm.daylight_id=id;
  f.state.links[id]=f.state.links.abc;
  delete f.state.links.abc;
  return {...f,note,id};
}

test('tasks use only target_date and never create Calendar events, even with legacy times',async()=>{
  const f=identified('task');
  await f.engine.run(false);
  assert.equal(f.rows.size,1);
  const row=f.rows.get('task1')!;
  assert.equal(row.due,'2026-12-21T00:00:00.000Z');
  assert.ok(row.notes!.includes(f.id));
  assert.doesNotMatch(row.notes!,/schedule_start|schedule_end/);
  row.title='Moved';
  row.due='2026-12-23T00:00:00.000Z';
  await f.engine.run(true);
  assert.equal(f.note.title,'Moved');
  assert.equal(f.note.fm.target_date,'2026-12-23');
  assert.equal(f.note.fm.due,fm.due);
  f.note.fm.target_date=null;
  await f.engine.run(false);
  assert.equal(f.rows.get('task1')!.due,null);
  assert.ok(f.calls.filter(c=>c.method!=='GET').every(c=>c.path.startsWith(taskPath)));
});

test('recover event links by marker and review changed titles without importing duplicates',async()=>{
  const f=identified('event');
  await f.engine.run(false);
  f.state.links={};
  const row=f.rows.get(f.id)!;
  f.rows.delete(f.id);
  row.id='other';
  row.summary='Google edit';
  f.rows.set(row.id,row);
  await f.engine.run(true);
  const link=f.state.links[f.id];
  assert.equal(link.review?.google?.title,'Google edit');
  assert.equal(f.local.length,1);
  link.review!.choice='google';
  await f.engine.run(true);
  assert.equal(f.note.title,'Google edit');
  assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
});

test('duplicate Google markers pause sync without importing copies or publishing edits',async()=>{
  const f=identified('event');
  await f.engine.run(false);
  f.rows.set('copy',{...f.rows.get(f.id)!,id:'copy'});
  f.note.title='Local edit';
  await f.engine.run(true);
  assert.equal(f.state.links[f.id].conflict,true);
  await f.engine.run(false);
  assert.equal(f.local.length,1);
  assert.equal(f.rows.get(f.id)!.summary,'Plan');
});

test('legacy Calendar copies stay untouched and do not produce duplicate notes',async()=>{
  const f=identified('task');
  await f.engine.run(false);
  const old=appointment();
  old.description=f.rows.get('task1')!.notes;
  f.rows.set(old.id,old);
  f.state.links[f.id].slot={remote:old.id};
  f.note.fm.target_date='2026-12-29';
  await f.engine.run(true);
  assert.equal(f.rows.get('task1')!.due,'2026-12-29T00:00:00.000Z');
  f.state.links={};
  delete f.state.token;
  await f.engine.run(true);
  assert.equal(f.local.length,1);
  assert.equal(f.state.links[f.id].remote,'task1');
  assert.equal(f.rows.get(old.id),old);
  assert.ok(f.calls.filter(c=>c.method!=='GET').every(c=>c.path.startsWith(taskPath)));
});
test('trashing a note deletes in Google only for its own editable, reviewed link',()=>{
  assert.equal(deletionPlan(undefined,false),undefined);
  assert.equal(deletionPlan({kind:'event',label:'x',remote:'r',etag:'e'},false),'delete');
  assert.equal(deletionPlan({kind:'task',label:'x',remote:'r'},false),'delete');
  // A copy with the same ID, or a link sync already marked ambiguous, must never delete the original's item.
  assert.equal(deletionPlan({kind:'event',label:'x',remote:'r',etag:'e'},true),undefined);
  assert.equal(deletionPlan({kind:'task',label:'x',remote:'r',ambiguous:true},false),undefined);
  assert.equal(deletionPlan({kind:'task',label:'x',remote:'r',removed:true},false),undefined);
  // Never sent: forget. Insert result unknown: delete, found by marker later.
  assert.equal(deletionPlan({kind:'task',label:'x'},false),'forget');
  assert.equal(deletionPlan({kind:'task',label:'x',sending:true},false),'delete');
  assert.equal(deletionPlan({kind:'event',label:'x'},false),'delete');
  // Read-only invitations and conflicts keep the Google item.
  assert.equal(deletionPlan({kind:'event',label:'x',remote:'r',etag:'e',readonly:true},false),'detach');
  assert.equal(deletionPlan({kind:'task',label:'x',remote:'r',conflict:true},false),'detach');
});
