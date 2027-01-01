import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {runInNewContext} from 'node:vm';
import * as i18n from '../src/i18n';
import {AccountMismatch,Client,HttpError,taskPath,type GoogleApi} from '../src/google/api';
import {keys,properties,type Fields,type Remote} from '../src/google/properties';
import {Sync,type Note,type Notes,type State} from '../src/google/sync';

const hour=3600000, ID='a'.repeat(32), OTHER='b'.repeat(32);
const today=()=>Math.floor(Date.now()/86400000);
const remoteEvent=(id:string,summary:string,from=hour,to=2*hour):Remote=>({id,etag:'first',summary,
  start:{dateTime:new Date(Date.now()+from).toISOString()},end:{dateTime:new Date(Date.now()+to).toISOString()}});

/** Google as documented: PATCH merges nested objects, null deletes a field, and a time has one kind. */
function google() {
  const rows=new Map<string,Remote>(),local:Note[]=[],changed=new Set<string>();
  const calls:{path:string;method:string;body?:Fields}[]=[];
  const state:State={links:{},fields:[...keys.event,...keys.task],calendar:'primary'};
  let version=0;
  let before:(method:string,path:string)=>void=()=>{};
  let create:(title:string)=>void=()=>{};
  const copy=(note:Note):Note=>({...note,fm:{...note.fm}});
  const notes:Notes={
    async list(){return local.map(copy);},
    async importEvent(id,s){
      create(s.title);
      const note:Note={id,title:s.title,kind:'event',path:id,fm:{daylight_id:id,schedule_start:s.start,schedule_end:s.end,
        all_day:s.allDay||undefined,timezone:s.zone||undefined}};
      local.push(note);
      return copy(note);
    },
    async importTask(id,task){
      create(task.title);
      const note:Note={id,title:task.title,kind:'task',path:id,fm:{daylight_id:id,status:'todo',target_date:task.targetDate}};
      local.push(note);
      return copy(note);
    },
    async update(note,edit){
      const target=local.find(item=>item.id===note.id)!;
      if(edit.event){
        target.title=edit.event.title;
        Object.assign(target.fm,{schedule_start:edit.event.start,schedule_end:edit.event.end,
          all_day:edit.event.allDay||undefined,timezone:edit.event.zone||undefined});
      }
      if(edit.task){target.title=edit.task.title;target.fm.target_date=edit.task.targetDate;}
      if(edit.completed) target.fm.status='done';
      if(edit.removed) target.fm.google_deleted=true;
      return copy(target);
    },
  };
  const api:GoogleApi={async call<T>(path:string,method='GET',body?:Fields){
    calls.push({path,method,body});
    before(method,path);
    if(path.includes('?')) {
      const tasks=path.startsWith(taskPath);
      return {items:[...rows.values()].filter(row=>(row.title!==undefined)===tasks&&(!path.includes('syncToken')||changed.has(row.id))),
        nextSyncToken:'token-'+(++version)} as T;
    }
    const id=method==='POST'?String(body?.id??'task-'+(++version)):path.split('/').pop()!;
    const row=rows.get(id);
    if(method!=='POST'&&!row) throw new HttpError(404,'notFound');
    if(method==='POST'&&row) throw new HttpError(409,'duplicate');
    if(method==='GET') return row as T;
    const next:Record<string,unknown>={...row,id,etag:'etag-'+(++version)};
    for(const [key,value] of Object.entries(body??{})) {
      const old=next[key];
      next[key]=value&&typeof value==='object'&&!Array.isArray(value)
        ? Object.fromEntries(Object.entries({...(old as object),...value}).filter(([,item])=>item!==null)) : value;
    }
    for(const time of [next.start,next.end] as (Fields|undefined)[])
      if(time?.date&&time.dateTime) throw new HttpError(400,'invalid');
    rows.set(id,next as unknown as Remote);
    return next as T;
  }};
  const engine=new Sync(api,notes,state,()=>{},()=>true);
  function add(kind:'event'|'task',id=ID,title='Plan',fm:Fields={}) {
    const note:Note={id,kind,title,path:id,fm:{daylight_id:id,...(kind==='task'?{status:'todo',target_date:'2026-12-21'}
      :{schedule_start:'2026-12-21T13:00:00',schedule_end:'2026-12-21T14:00:00'}),...fm}};
    local.push(note);
    state.links[id]={kind,label:title};
    return note;
  }
  /** A Google-side edit, delivered by the next incremental poll. */
  function edit(id:string,values:Partial<Remote>) {
    Object.assign(rows.get(id)!,values,{etag:'google-'+(++version)});
    changed.add(id);
  }
  return {rows,local,calls,state,api,engine,add,edit,
    before:(fn:typeof before)=>{before=fn;},create:(fn:typeof create)=>{create=fn;}};
}

/** The real controller on a virtual clock. */
async function polling(links:object={}) {
  const out=await build({entryPoints:['src/google/controller.ts'],bundle:true,write:false,platform:'browser',format:'cjs',
    external:['obsidian','../i18n','./i18n','node:http','electron'],define:{DAYLIGHT_AUTH_ORIGIN:'""',
      DAYLIGHT_GOOGLE_CLIENT_ID:'"123-tests.apps.googleusercontent.com"',DAYLIGHT_GOOGLE_CLIENT_SECRET:'"bundled"'}});
  let now=Date.now(),sequence=0,notify=()=>{},stop=()=>{};
  const google={down:false,polls:[] as boolean[]};
  const timers=new Map<number,{at:number;run:()=>void}>();
  const settle=async()=>{for(let i=0;i<20;i++) await new Promise(resolve=>setImmediate(resolve));};
  const advance=async(ms:number)=>{
    const end=now+ms;
    for(;;) {
      const next=[...timers].filter(([,timer])=>timer.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next) break;
      timers.delete(next[0]);
      now=next[1].at;
      next[1].run();
      await settle();
    }
    now=end;
  };
  class Clock extends Date {
    constructor(value?:string|number){super(value??now);}
    static now(){return now;}
  }
  const requestUrl=async({url}:{url:string})=>{
    const ok=(data:unknown)=>({status:200,text:JSON.stringify(data)});
    if(url.endsWith('/token')) return ok({access_token:'access',expires_in:3600});
    if(url.includes('calendarList')) return ok({items:[{primary:true,accessRole:'owner',id:'abc',summary:'Work'}]});
    if(url.includes('/tasks?')) return ok({items:[]});
    assert.ok(url.includes('/events?'),url);
    google.polls.push(!google.down);
    return google.down?{status:503,text:''}:ok({items:[],nextSyncToken:'cursor'});
  };
  const module={exports:{} as any};
  interface Row {name:string;desc:string;buttons:Record<string,()=>void>}
  const rows:Row[]=[];
  const element:any={addClass(){},querySelector:()=>null,addEventListener(){},createDiv:()=>element,createEl:()=>element};
  class Setting {
    settingEl=element;
    row:Row={name:'',desc:'',buttons:{}};
    constructor(){rows.push(this.row);}
    setName(name:string){this.row.name=name;return this;}
    setDesc(desc:string){this.row.desc=desc;return this;}
    addButton(fn:(button:unknown)=>void){
      let text='';
      const button={setButtonText:(value:string)=>{text=value;return button;},onClick:(run:()=>void)=>{this.row.buttons[text]=run;}};
      fn(button);
      return this;
    }
    addDropdown(){return this;}
    addToggle(){return this;}
  }
  runInNewContext(out.outputFiles[0].text,{module,exports:module.exports,
    require:(id:string)=>id==='obsidian'?{Platform:{isDesktopApp:true},TFile:class{},Setting,requestUrl,
      Notice:class{},parseYaml:JSON.parse,stringifyYaml:JSON.stringify}:i18n,
    window:{btoa,document:{},setTimeout:(run:()=>void,ms:number)=>{timers.set(++sequence,{at:now+ms,run});return sequence;},
      clearTimeout:(id:number)=>{timers.delete(id);}},crypto,TextEncoder,URLSearchParams,Intl,Date:Clock});
  const saved={origin:'desktop:123-tests.apps.googleusercontent.com',account:'abc',calendar:'abc',minutes:5,enabled:true,links,fields:[]};
  const controller=new module.exports.GoogleController({
    app:{loadLocalStorage:(key:string)=>key==='daylight.google.v1'?saved:null,saveLocalStorage(){}},
    storage:{markdownFiles:()=>[]},subscribe:(fn:()=>void)=>{notify=fn;return()=>{};},
  },{registerDomEvent(){},register:(fn:()=>void)=>{stop=fn;}},{get:()=>'refresh',set(){}});
  controller.start();
  await settle();
  const render=()=>{rows.length=0;controller.render(new Setting(),()=>{});return rows;};
  return {google,advance,render,save:()=>notify(),stop:()=>stop()};
}

test('saving a note after a failed poll does not stop automatic polling',async t=>{
  const p=await polling();
  t.after(p.stop);
  assert.deepEqual(p.google.polls,[true]);
  p.google.down=true;
  while(p.google.polls.length<2) await p.advance(1000);
  // The push succeeds within the retry delay. It must not cancel the pending pull.
  p.save();
  await p.advance(1000);
  p.google.down=false;
  await p.advance(hour);
  const successes=p.google.polls.filter(Boolean).length;
  assert.ok(successes>=11&&successes<=14,`expected a poll about every 5 minutes, got ${successes}`);
});

test('a zero-minute Google event is skipped without stopping other imports',async()=>{
  const f=google();
  f.rows.set('zero',remoteEvent('zero','Zero',hour,hour));
  f.rows.set('normal',remoteEvent('normal','Normal'));
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>note.title),['Normal']);
  assert.ok(f.state.token);
  // It is imported once it has a duration.
  f.edit('zero',{end:{dateTime:new Date(Date.now()+2*hour).toISOString()}});
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>note.title),['Normal','Zero']);
});

test('an item Google rejects does not stop the items after it',async()=>{
  for(const error of [new HttpError(400,'invalid'),new HttpError(403,'forbidden')]) {
    const f=google();
    f.add('event',ID,'Rejected');
    f.add('event',OTHER,'Accepted');
    f.rows.set('import',remoteEvent('import','Import'));
    f.before((method,path)=>{if(method==='POST'&&!f.calls.at(-1)!.path.includes('?')&&f.calls.at(-1)!.body?.id===ID) throw error;});
    await f.engine.run(true);
    assert.equal(f.state.links[ID].conflict,true);
    assert.equal(f.rows.get(OTHER)?.summary,'Accepted');
    assert.ok(f.local.some(note=>note.title==='Import'));
    assert.ok(f.state.token);
    f.before(()=>{});
    await f.engine.run(false);
    assert.equal(f.rows.get(ID)?.summary,'Rejected');
    assert.equal(f.state.links[ID].conflict,false);
  }
});

test('account, quota and server failures still stop the run so it can be retried',async()=>{
  const session=new HttpError(400,'invalid_request');
  session.fatal=true;
  for(const error of [session,new AccountMismatch(),new HttpError(401),new HttpError(403,'rateLimitExceeded'),
    new HttpError(403,'insufficientPermissions'),new HttpError(429),new HttpError(503),new Error('offline')]) {
    const f=google();
    f.add('event');
    f.before(method=>{if(method==='POST') throw error;});
    await assert.rejects(()=>f.engine.run(true),error);
    assert.equal(f.state.token,undefined);
    assert.ok(!f.state.links[ID].conflict);
  }
});

test('a rate limit never abandons a queued deletion',async()=>{
  const f=google();
  f.add('event');
  await f.engine.run(false);
  f.local.length=0;
  f.state.links[ID].deleting=true;
  f.before(method=>{if(method==='DELETE') throw new HttpError(403,'rateLimitExceeded');});
  await assert.rejects(()=>f.engine.run(false));
  assert.equal(f.state.links[ID].deleting,true);
});

test('an import the vault refuses is reported and retried by later polls',async()=>{
  const f=google();
  f.rows.set('first',remoteEvent('first','First'));
  f.rows.set('second',remoteEvent('second','Second'));
  f.create(title=>{if(title==='First') throw new Error('File already exists.');});
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>note.title),['Second']);
  assert.deepEqual(f.state.skipped,{first:'First'});
  f.create(()=>{});
  // Google does not repeat an unchanged event in the incremental feed.
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>note.title),['Second','First']);
  assert.deepEqual(f.state.skipped,{});
});

test('switching an event between all-day and timed replaces the kind of time',async()=>{
  const f=google(),note=f.add('event',ID,'Trip',{schedule_start:'2026-12-21T00:00:00',schedule_end:'2026-12-22T00:00:00',all_day:true});
  await f.engine.run(false);
  assert.deepEqual(f.rows.get(ID)!.start,{date:'2026-12-21'});
  Object.assign(note.fm,{schedule_start:'2026-12-21T10:00:00',schedule_end:'2026-12-21T11:00:00',all_day:undefined,timezone:'Asia/Tokyo'});
  await f.engine.run(false);
  assert.deepEqual(f.rows.get(ID)!.start,{dateTime:new Date('2026-12-21T10:00:00').toISOString(),timeZone:'Asia/Tokyo'});
  Object.assign(note.fm,{schedule_start:'2026-12-23T00:00:00',schedule_end:'2026-12-24T00:00:00',all_day:true});
  await f.engine.run(false);
  assert.deepEqual(f.rows.get(ID)!.start,{date:'2026-12-23'});
  assert.deepEqual(f.rows.get(ID)!.end,{date:'2026-12-24'});
});

test('a task whose insert was interrupted is sent once Google shows it is missing',async()=>{
  const f=google();
  f.add('task');
  f.before(method=>{if(method==='POST') throw new Error('offline');});
  await assert.rejects(()=>f.engine.run(false));
  f.before(()=>{});
  f.state.token='token';
  f.state.windowDay=today();
  f.state.tasksSince=new Date().toISOString();
  await f.engine.run(false);
  assert.equal(f.rows.size,0,'a push must not repeat an uncertain insert');
  await f.engine.run(true);
  assert.equal(f.rows.size,1);
  assert.equal(f.state.links[ID].conflict,false);
  await f.engine.run(true);
  assert.equal(f.rows.size,1);
});

test('a task Google did receive is linked instead of sent twice',async()=>{
  const f=google();
  f.add('task');
  const call=f.api.call.bind(f.api);
  f.api.call=(async(path:string,method?:string,body?:Fields)=>{
    const result=await call(path,method,body);
    if(method==='POST') throw new Error('connection lost');
    return result;
  }) as GoogleApi['call'];
  await assert.rejects(()=>f.engine.run(false));
  await f.engine.run(true);
  assert.equal(f.rows.size,1);
  assert.equal(f.state.links[ID].remote,[...f.rows.keys()][0]);
  assert.equal(f.calls.filter(item=>item.method==='POST').length,1);
});

test('failing to refresh the session leaves a new task ready to send',async()=>{
  const f=google();
  f.add('task');
  let online=false;
  const client=new Client({id:'123.apps.googleusercontent.com'},async(url,method)=>{
    if(!online) throw new Error('offline');
    if(url.endsWith('/token')) return {status:200,data:{access_token:'access',expires_in:3600}};
    if(url.includes('calendarList')) return {status:200,data:{items:[{id:'primary',primary:true,accessRole:'owner'}]}};
    assert.equal(method,'POST');
    return {status:200,data:{id:'remote',etag:'one',title:'Plan'}};
  },'refresh');
  client.bind('primary','primary');
  const engine=new Sync(client,{list:async()=>f.local,importEvent:async()=>{throw new Error('unused');},importTask:async()=>{throw new Error('unused');},update:async note=>note},
    f.state,()=>{},()=>true);
  await assert.rejects(()=>engine.run(false));
  assert.ok(!f.state.links[ID].sending);
  online=true;
  await engine.run(false);
  assert.equal(f.state.links[ID].remote,'remote');
});

test('session failures are marked fatal, item failures are not',async()=>{
  let refresh=400;
  const client=new Client({id:'123.apps.googleusercontent.com'},async url=>{
    if(url.endsWith('/token')) return refresh===200?{status:200,data:{access_token:'access',expires_in:3600}}:{status:refresh,data:{}};
    if(url.includes('calendarList')) return {status:200,data:{items:[{id:'primary',primary:true,accessRole:'owner'}]}};
    return {status:400,data:{error:{errors:[{reason:'invalid'}]}}};
  },'refresh');
  client.bind('primary','primary');
  await assert.rejects(()=>client.call(taskPath+'/id'),(error:HttpError)=>error.status===400&&error.fatal);
  refresh=200;
  await assert.rejects(()=>client.call(taskPath+'/id'),(error:HttpError)=>error.status===400&&!error.fatal);
});

test('an edited or removed description block pauses only the description',async()=>{
  for(const damage of [()=>'',(text:string)=>text.replace('schedule_start','start')]) {
    const f=google(),note=f.add('event');
    await f.engine.run(true);
    const written=f.rows.get(ID)!.description!,broken=damage(written);
    f.edit(ID,{description:broken,summary:'From Google'});
    await f.engine.run(true);
    assert.equal(note.title,'From Google');
    assert.equal(f.state.links[ID].conflict,false);
    f.edit(ID,{summary:'Again'});
    await f.engine.run(true);
    assert.equal(note.title,'Again');
    note.title='From Daylight';
    note.fm.schedule_end='2026-12-21T15:00:00';
    await f.engine.run(false);
    assert.equal(f.rows.get(ID)!.summary,'From Daylight');
    assert.equal(f.rows.get(ID)!.description,broken);
    // Without new edits a push must not read the event again.
    f.calls.length=0;
    await f.engine.run(false);
    assert.equal(f.calls.length,0);
    // Restoring the block resumes updates.
    f.edit(ID,{description:'Mine\n'+written});
    await f.engine.run(true);
    assert.match(f.rows.get(ID)!.description!,/^Mine\n\[Daylight\][\s\S]*schedule_end: 2026-12-21T15:00:00/);
  }
});

test('an import keeps receiving Google edits after its identifier is removed',async()=>{
  const f=google();
  f.rows.set('import',remoteEvent('import','Import'));
  await f.engine.run(true);
  assert.match(f.rows.get('import')!.description!,/daylight-id/);
  for(const summary of ['One','Two']) {
    f.edit('import',{description:'',summary});
    await f.engine.run(true);
    assert.equal(f.local[0].title,summary);
    assert.equal(f.rows.get('import')!.description,'');
  }
  f.local[0].title='From Daylight';
  await f.engine.run(false);
  assert.equal(f.rows.get('import')!.summary,'From Daylight');
});

test('a block whose line breaks became HTML is still recognized and updated',async()=>{
  const f=google(),note=f.add('event');
  await f.engine.run(true);
  f.edit(ID,{description:'Mine<br>'+f.rows.get(ID)!.description!.replace(/\n/g,'<br>')});
  note.fm.schedule_end='2026-12-21T15:00:00';
  await f.engine.run(true);
  assert.match(f.rows.get(ID)!.description!,/^Mine<br>\[Daylight\]\ndaylight-id: a+\n[\s\S]*schedule_end: 2026-12-21T15:00:00\n/);
});

test('a time zone added by Google is not a conflict when title and time agree',async()=>{
  const zoned=(f:ReturnType<typeof google>,note:Note):Remote=>({id:ID,etag:'sent',summary:note.title,
    description:properties('event',note.fm,f.state.fields,ID),
    start:{dateTime:new Date('2026-12-21T13:00:00').toISOString(),timeZone:'Asia/Tokyo'},
    end:{dateTime:new Date('2026-12-21T14:00:00').toISOString(),timeZone:'Asia/Tokyo'}});
  // The insert reached Google, but its response was lost. Retry by push and by pull.
  for(const pull of [false,true]) {
    const f=google(),note=f.add('event');
    f.rows.set(ID,zoned(f,note));
    await f.engine.run(pull);
    assert.equal(f.state.links[ID].conflict,false);
    assert.equal(f.state.links[ID].review,undefined);
    assert.equal(f.calls.filter(call=>call.method==='PATCH').length,0);
    f.calls.length=0;
    await f.engine.run(false);
    assert.equal(f.calls.length,0);
  }
  // A different time is still reviewed.
  const f=google(),note=f.add('event'),row=zoned(f,note);
  row.start!.dateTime=new Date('2026-12-21T12:00:00').toISOString();
  f.rows.set(ID,row);
  await f.engine.run(true);
  assert.ok(f.state.links[ID].review);
});

/** A task edited on both sides since the last sync. */
async function taskConflict() {
  const f=google(),note=f.add('task');
  await f.engine.run(true);
  const id=f.state.links[ID].remote!;
  f.edit(id,{title:'Google title',due:'2026-12-25T00:00:00.000Z'});
  note.fm.target_date='2026-12-23';
  await f.engine.run(true);
  return {...f,note,link:f.state.links[ID],remote:()=>f.rows.get(id)!,id};
}
test('a task edited on both sides waits for a choice, then follows it',async()=>{
  const a=await taskConflict();
  assert.equal(a.link.conflict,true);
  assert.deepEqual(a.link.review?.local,{title:'Plan',targetDate:'2026-12-23',status:'todo'});
  assert.deepEqual(a.link.review?.google,{title:'Google title',targetDate:'2026-12-25',status:'todo'});
  assert.equal(a.note.title,'Plan');
  assert.equal(a.remote().title,'Google title');
  a.link.review!.choice='google';
  await a.engine.run(true);
  assert.equal(a.note.title,'Google title');
  assert.equal(a.note.fm.target_date,'2026-12-25');
  assert.equal(a.remote().title,'Google title');
  assert.equal(a.remote().due,'2026-12-25T00:00:00.000Z');
  assert.equal(a.link.conflict,false);
  assert.equal(a.link.review,undefined);

  const b=await taskConflict();
  b.link.review!.choice='local';
  await b.engine.run(true);
  assert.equal(b.note.title,'Plan');
  // The whole Daylight version wins, including the title it did not change.
  assert.equal(b.remote().title,'Plan');
  assert.equal(b.remote().due,'2026-12-23T00:00:00.000Z');
  assert.equal(b.link.conflict,false);
  b.calls.length=0;
  await b.engine.run(false);
  assert.equal(b.calls.length,0);
});
test('a task choice applies only to the reviewed versions',async()=>{
  for(const later of ['google','local']) {
    const f=await taskConflict();
    f.link.review!.choice='local';
    if(later==='google') f.edit(f.id,{title:'Newer'});
    else f.note.title='Newer';
    await f.engine.run(true);
    assert.equal(f.link.conflict,true);
    assert.equal(f.link.review?.choice,undefined);
    assert.equal((later==='google'?f.link.review?.google:f.link.review?.local)?.title,'Newer');
    assert.equal(f.remote().title,later==='google'?'Newer':'Google title');
  }
});
test('completion still syncs both ways when a task title is resolved',async()=>{
  const a=await taskConflict();
  a.note.fm.status='done';
  await a.engine.run(true);
  a.link.review!.choice='google';
  await a.engine.run(true);
  assert.equal(a.note.title,'Google title');
  assert.equal(a.remote().status,'completed');
  const b=await taskConflict();
  b.edit(b.id,{status:'completed',completed:new Date().toISOString()});
  await b.engine.run(true);
  b.link.review!.choice='local';
  await b.engine.run(true);
  assert.equal(b.remote().title,'Plan');
  assert.equal(b.note.fm.status,'done');
});
test('a cancelled task completed in Google keeps or takes the completion by choice',async()=>{
  for(const choice of ['local','google'] as const) {
    const f=google(),note=f.add('task');
    await f.engine.run(true);
    note.fm.status='cancelled';
    await f.engine.run(false);
    const id=f.state.links[ID].remote!;
    f.edit(id,{status:'completed',completed:new Date().toISOString()});
    await f.engine.run(true);
    assert.equal(f.state.links[ID].review?.local.title,'Plan');
    f.state.links[ID].review!.choice=choice;
    await f.engine.run(true);
    assert.equal(note.fm.status,choice==='local'?'cancelled':'done');
    assert.equal(f.rows.get(id)!.status,'completed');
    await f.engine.run(true);
    assert.equal(f.state.links[ID].conflict,false);
  }
});
test('a Google task without a title cannot replace the note',async()=>{
  const f=google(),note=f.add('task');
  await f.engine.run(true);
  f.edit(f.state.links[ID].remote!,{title:''});
  await f.engine.run(true);
  f.state.links[ID].review!.choice='google';
  await f.engine.run(true);
  assert.equal(note.title,'Plan');
  assert.equal(f.state.links[ID].conflict,true);
  f.state.links[ID].review!.choice='local';
  await f.engine.run(true);
  assert.equal(f.rows.get(f.state.links[ID].remote!)!.title,'Plan');
});

test('an item deleted in Google but edited in Daylight can be dropped or created again',async()=>{
  for(const kind of ['event','task'] as const) for(const choice of ['google','local'] as const) {
    const f=google(),note=f.add(kind);
    await f.engine.run(true);
    const link=f.state.links[ID],old=link.remote!;
    f.edit(old,kind==='event'?{status:'cancelled'}:{deleted:true});
    note.title='Edited';
    await f.engine.run(true);
    assert.equal(link.conflict,true);
    assert.equal(link.review?.google,null);
    assert.equal(link.review?.local.title,'Edited');
    link.review!.choice=choice;
    await f.engine.run(true);
    assert.equal(link.conflict,false);
    assert.equal(link.review,undefined);
    if(choice==='google') {
      assert.equal(link.removed,true);
      assert.equal(f.rows.size,1);
      assert.equal(note.fm.google_deleted,true);
      continue;
    }
    assert.notEqual(link.remote,old);
    const created=f.rows.get(link.remote!)!;
    assert.equal(kind==='event'?created.summary:created.title,'Edited');
    f.edit(link.remote!,kind==='event'?{summary:'Later'}:{title:'Later'});
    await f.engine.run(true);
    assert.equal(note.title,'Later');
    assert.equal(f.local.length,1);
  }
});
test('creating a deleted event again survives a lost response without duplicates',async()=>{
  const f=google(),note=f.add('event');
  await f.engine.run(true);
  f.edit(ID,{status:'cancelled'});
  note.title='Edited';
  await f.engine.run(true);
  f.state.links[ID].review!.choice='local';
  const call=f.api.call.bind(f.api);
  f.api.call=(async(path:string,method?:string,body?:Fields)=>{
    const result=await call(path,method,body);
    if(method==='POST') throw new Error('connection lost');
    return result;
  }) as GoogleApi['call'];
  await assert.rejects(()=>f.engine.run(true));
  f.api.call=call;
  await f.engine.run(false);
  assert.equal(f.rows.size,2);
  assert.equal(f.rows.get(f.state.links[ID].remote!)!.summary,'Edited');
  assert.equal(f.state.links[ID].conflict,false);
});

test('settings offer a choice for task conflicts and deleted items',async t=>{
  const review=(local:object,google:object|null)=>({local,google,etag:'one'});
  const task={title:'Plan',targetDate:null,status:'todo'};
  const links={
    a:{kind:'task',label:'Plan',conflict:true,review:review(task,{...task,title:'Renamed',targetDate:'2026-12-25'})},
    b:{kind:'task',label:'Gone',conflict:true,review:review({...task,title:'Gone'},null)},
    c:{kind:'event',label:'Trip',conflict:true,review:review({title:'Trip',start:'2026-12-21T13:00:00',end:'2026-12-21T14:00:00',allDay:false,zone:''},null)},
    d:{kind:'task',label:'Untitled',conflict:true,review:review({...task,title:'Untitled'},{...task,title:''})},
    e:{kind:'event',label:'Invite',readonly:true,conflict:true,review:review({title:'Invite',start:'2026-12-21T13:00:00',end:'2026-12-21T14:00:00',allDay:false,zone:''},null)},
  };
  const p=await polling(links);
  t.after(p.stop);
  const rows=p.render();
  const find=(name:string)=>rows.find(row=>row.name.startsWith('Daylight · '+name))!;
  assert.deepEqual([find('Plan').name,find('Plan').desc],['Daylight · Plan · No date','Google · Renamed · 2026-12-25']);
  assert.deepEqual(Object.keys(find('Plan').buttons),['Keep Google','Keep Daylight']);
  assert.equal(find('Gone').desc,'Google · Deleted');
  assert.deepEqual(Object.keys(find('Gone').buttons),['Remove from Daylight','Create again in Google']);
  assert.deepEqual(Object.keys(find('Trip').buttons),['Remove from timeline','Create again in Google']);
  assert.deepEqual(Object.keys(find('Untitled').buttons),['Keep Daylight']);
  assert.deepEqual(Object.keys(find('Invite').buttons),['Remove from timeline']);
  find('Plan').buttons['Keep Google']();
  assert.equal((links.a.review as {choice?:string}).choice,'google');
});
test('keeping Google for a cancelled task also drops its unsent title',async()=>{
  const f=google(),note=f.add('task');
  await f.engine.run(true);
  const id=f.state.links[ID].remote!;
  f.edit(id,{status:'completed',completed:new Date().toISOString()});
  note.fm.status='cancelled';
  note.title='Unsent';
  await f.engine.run(true);
  f.state.links[ID].review!.choice='google';
  await f.engine.run(true);
  assert.equal(note.title,'Plan');
  assert.equal(f.rows.get(id)!.title,'Plan');
  assert.equal(note.fm.status,'done');
});
test('a choice made in open settings survives pushes that do not redraw them',async()=>{
  const f=await taskConflict();
  const shown=f.link.review!;
  await f.engine.run(false);
  await f.engine.run(true);
  shown.choice='local';
  await f.engine.run(true);
  assert.equal(f.link.conflict,false);
  assert.equal(f.remote().title,'Plan');
});

const remoteTask=(id:string,title:string,values:Partial<Remote>={}):Remote=>({id,etag:'first',title,status:'needsAction',
  updated:new Date().toISOString(),...values});
test('a task created in Google is imported once and then syncs both ways',async()=>{
  const f=google();
  await f.engine.run(true);
  f.rows.set('new',remoteTask('new','Buy milk',{due:'2026-12-24T00:00:00.000Z',notes:'Two bottles'}));
  await f.engine.run(true);
  await f.engine.run(true);
  assert.equal(f.local.length,1);
  const note=f.local[0];
  assert.deepEqual([note.kind,note.title,note.fm.status,note.fm.target_date],['task','Buy milk','todo','2026-12-24']);
  // Only the identifier is added to the user's own text.
  assert.equal(f.rows.get('new')!.notes,'Two bottles\n\n[Daylight]\ndaylight-id: '+note.id+'\n[/Daylight]');
  f.edit('new',{title:'Buy oat milk',due:'2026-12-25T00:00:00.000Z'});
  await f.engine.run(true);
  assert.deepEqual([note.title,note.fm.target_date],['Buy oat milk','2026-12-25']);
  note.title='Buy tea';
  await f.engine.run(false);
  assert.equal(f.rows.get('new')!.title,'Buy tea');
  assert.match(f.rows.get('new')!.notes!,/^Two bottles\n/);
  f.edit('new',{status:'completed',completed:new Date().toISOString()});
  await f.engine.run(true);
  assert.equal(note.fm.status,'done');
  assert.equal(f.calls.filter(call=>call.method==='POST').length,0);
});
test('a task created and completed between polls is imported as done',async()=>{
  const f=google();
  await f.engine.run(true);
  f.rows.set('quick',remoteTask('quick','Quick',{status:'completed',completed:new Date().toISOString()}));
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>[note.title,note.fm.status]),[['Quick','done']]);
});
test('old, untitled, deleted and Daylight-made tasks are not imported',async()=>{
  const f=google(), old=new Date(Date.now()-30*24*hour).toISOString();
  f.rows.set('old',remoteTask('old','Old',{updated:old}));
  f.rows.set('finished',remoteTask('finished','Finished',{status:'completed',completed:old}));
  f.rows.set('blank',remoteTask('blank',''));
  f.rows.set('gone',remoteTask('gone','Gone',{deleted:true}));
  f.rows.set('other',remoteTask('other','Other',{notes:properties('task',{},[],OTHER)}));
  await f.engine.run(true);
  assert.equal(f.local.length,0);
  // A later edit brings an old open task in, even after a full list.
  f.edit('old',{updated:new Date().toISOString()});
  f.state.windowDay=0;
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>note.title),['Old']);
});
test('a task deleted in Google leaves Daylight and is never imported again',async()=>{
  const f=google(),note=f.add('task');
  await f.engine.run(true);
  const id=f.state.links[ID].remote!;
  f.edit(id,{deleted:true});
  await f.engine.run(true);
  assert.equal(note.fm.google_deleted,true);
  assert.equal(f.state.links[ID].removed,true);
  f.edit(id,{deleted:false,updated:new Date().toISOString(),notes:''});
  await f.engine.run(true);
  assert.equal(f.local.length,1);
});
test('a task import the vault refuses is reported and retried',async()=>{
  const f=google();
  await f.engine.run(true);
  const row=remoteTask('new','New');
  f.rows.set('new',row);
  f.create(()=>{throw new Error('File already exists.');});
  await f.engine.run(true);
  assert.deepEqual(f.state.skippedTasks,{new:'New'});
  f.create(()=>{});
  const call=f.api.call.bind(f.api);
  // The incremental list no longer repeats the task.
  f.api.call=(async(path:string,...rest:[])=>path.startsWith(taskPath+'?')?{items:[]}:call(path,...rest)) as GoogleApi['call'];
  await f.engine.run(true);
  assert.deepEqual(f.local.map(note=>note.title),['New']);
  assert.deepEqual(f.state.skippedTasks,{});
});
