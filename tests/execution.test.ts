import * as i18n from '../src/i18n';
i18n.setLanguage('ja');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTaskRunning, pauseWork, recordWorkStatus, workDuration } from '../src/execution';
import { dateTime, filterTasks, Item, timeline } from '../src/model';
const item=(patch:Partial<Item>={}):Item=>({path:'notes/Task TBD.md',title:'Task',kind:'task',status:'on_going',targetDate:'',start:null,end:null,due:null,projectPath:null,projectLabel:'',archived:false,taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:null}],...patch});
test('running tasks appear without a scheduled end and grow only to the supplied current time',()=>{
  const running=item(), early=timeline([running],'2026-11-09',dateTime('2026-11-09T09:15:00')!);
  assert.equal(early.length,1); assert.equal(early[0].source,'actual'); assert.equal(early[0].start,540);assert.equal(early[0].end,555);assert.equal(early[0].running,true);
  const later=timeline([running],'2026-11-09',dateTime('2026-11-09T09:40:00')!);
  assert.equal(later[0].end,580); assert.equal(isTaskRunning(running),true);assert.equal(workDuration(running),null);
  assert.equal(timeline([running],'2026-11-09',running.taskSessions![0].start)[0].end,540);
});
test('actual work retains the scheduled block and ends at the saved finish, including midnight clipping',()=>{
  const finished=item({status:'done',taskSessions:[{start:dateTime('2026-11-08T23:30:00')!,end:dateTime('2026-11-09T01:05:59')}],start:dateTime('2026-11-09T10:00:00'),end:dateTime('2026-11-09T11:00:00')});
  const slots=timeline([finished],'2026-11-09',dateTime('2026-11-09T12:00:00')!);
  assert.equal(slots.length,2);assert.equal(slots[0].source,'actual');assert.equal(slots[0].start,0);assert.equal(slots[0].end,65+59/60);
  assert.equal(slots[1].source,'schedule');assert.equal(workDuration(finished),'01:35');assert.equal(isTaskRunning(finished),false);
  assert.equal(filterTasks([finished],'2026-11-09','day').length,1);
  assert.equal(filterTasks([item({taskSessions:[{start:dateTime('2026-11-08T20:00:00')!,end:dateTime('2026-11-08T22:00:00')}],status:'on_hold'})],'2026-11-09','day').length,0);
});
test('duration is shown only for complete valid work and does not wrap after 24 hours',()=>{
  assert.equal(workDuration(item({status:'done',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-10T10:25:45')}]})),'25:25');
  assert.equal(workDuration(item({status:'done',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-09T09:00:30')}]})),'00:00');
  assert.equal(workDuration(item({status:'done'})),null);
  assert.equal(workDuration(item({status:'done',taskSessions:[{start:dateTime('2026-11-09T09:00:00')!,end:dateTime('2026-11-09T08:00:00')}]})),null);
});
test('hold/cancel/done stop an open work block while only done records completion',()=>{
  const now=dateTime('2026-11-09T10:00:00')!;
  for(const status of ['on_hold','cancelled','done']) {
    const fm:Record<string,unknown>={status,task_start:'2026-11-09T09:00:00',task_end:null};
    recordWorkStatus(fm,'on_going',now);
    assert.deepEqual(fm.task_sessions,['2026-11-09T09:00:00..2026-11-09T10:00:00']);assert.equal(!!fm['completed at'],status==='done');
  }
  const old:Record<string,unknown>={status:'done',task_start:'2026-11-09T09:00:00',task_end:'2026-11-09T09:30:00'};
  recordWorkStatus(old,'on_hold',now);assert.deepEqual(old.task_sessions,['2026-11-09T09:00:00..2026-11-09T09:30:00']);assert.equal(old['completed at'],'2026-11-09T10:00:00');
});

test('todo clears work bounds and ongoing reopens the saved interval',()=>{
  const start='2026-11-09T09:00:00',end='2026-11-09T10:00:00';
  const reset={status:'todo',task_start:start,task_end:end,'completed at':end};
  recordWorkStatus(reset,'done');assert.equal(reset.task_start,undefined);assert.equal(reset.task_end,undefined);assert.equal(reset['completed at'],null);
  const resumed:Record<string,unknown>={status:'on_going',task_start:start,task_end:end,'completed at':end};
  recordWorkStatus(resumed,'done',dateTime(end)!);assert.equal(resumed.task_start,undefined);assert.equal(resumed.task_end,undefined);assert.equal(resumed['completed at'],null);
  assert.deepEqual(resumed.task_sessions,[start+'..'+end,end+'..']);
});


test('drag transitions stamp missing start and current finish without inventing an unknown start',()=>{
  const now=dateTime('2026-11-09T10:25:00')!;
  const first:Record<string,unknown>={status:'on_going',task_start:null,task_end:null};
  recordWorkStatus(first,'todo',now);assert.deepEqual(first.task_sessions,['2026-11-09T10:25:00..']);
  first.status='done';recordWorkStatus(first,'on_going',now+60000);assert.deepEqual(first.task_sessions,['2026-11-09T10:25:00..2026-11-09T10:26:00']);assert.equal(first['completed at'],'2026-11-09T10:26:00');
  const direct:Record<string,unknown>={status:'done'};
  recordWorkStatus(direct,'todo',now);assert.equal(direct['completed at'],'2026-11-09T10:25:00');assert.equal(direct.task_sessions,null);assert.equal(direct.task_end,undefined);assert.equal(direct.task_start,undefined);
});

test('multi-session pause stays ongoing, sums duration across sessions, and renders distinct timeline blocks',()=>{
  const t1=dateTime('2026-11-09T09:00:00')!,t2=dateTime('2026-11-09T09:45:00')!,t3=dateTime('2026-11-09T13:30:00')!,t4=dateTime('2026-11-09T14:25:00')!;
  const fm:Record<string,unknown>={status:'on_going',task_start:'2026-11-09T09:00:00',task_end:null};
  pauseWork(fm,t2);
  assert.equal(fm.status,'on_going');
  assert.deepEqual(fm.task_sessions,['2026-11-09T09:00:00..2026-11-09T09:45:00']);
  assert.equal(fm.task_end,undefined);
  recordWorkStatus(fm,'on_going',t3);
  assert.deepEqual(fm.task_sessions,['2026-11-09T09:00:00..2026-11-09T09:45:00','2026-11-09T13:30:00..']);
  assert.equal(fm.task_start,undefined);
  assert.equal(fm.task_end,undefined);
  fm.status='done';
  recordWorkStatus(fm,'on_going',t4);
  assert.deepEqual(fm.task_sessions,['2026-11-09T09:00:00..2026-11-09T09:45:00','2026-11-09T13:30:00..2026-11-09T14:25:00']);
  const multi=item({status:'done',taskSessions:[{start:t1,end:t2},{start:t3,end:t4}]});
  assert.equal(workDuration(multi),'01:40');
  const slots=timeline([multi],'2026-11-09',t4);
  assert.equal(slots.length,2);
  assert.equal(slots[0].start,540);assert.equal(slots[0].end,585);
  assert.equal(slots[1].start,810);assert.equal(slots[1].end,865);
  const paused=item({status:'on_going',taskSessions:[{start:t1,end:t2}]});
  assert.equal(isTaskRunning(paused),false);
  assert.equal(workDuration(paused),'00:45');
});
