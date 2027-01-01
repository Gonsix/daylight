import { AccountMismatch, changes, eventPath, HttpError, itemPath, pages, taskPath, type GoogleApi } from './api';
import { Conflict, eventBody, identity, keys, mergeMemo, properties, remoteSchedule, schedule, taskBody,
  type Fields, type Kind, type Remote, type Schedule } from './properties';
import { valueText } from '../value';

export interface Note { id:string; path:string; title:string; kind:Kind; fm:Fields }
export interface NoteEdit {
  event?: Schedule;
  task?: {title:string; targetDate:string|null};
  completed?: number;
  removed?: boolean;
}
export interface Notes {
  list(): Promise<Note[]>;
  importEvent(id:string, event:Schedule): Promise<Note>;
  /** Create an open task. Completion is applied afterwards like any other completion in Google. */
  importTask(id:string, task:{title:string; targetDate:string|null}): Promise<Note>;
  update(note:Note, edit:NoteEdit):Promise<Note>;
}
export interface TaskVersion { title:string; targetDate:string|null; status:string }
/** Both sides of a conflict. A choice counts only while neither side has changed since. */
export interface Review {
  local:Schedule|TaskVersion;
  /** null: deleted in Google. */
  google:Schedule|TaskVersion|null;
  etag:string; choice?:'local'|'google';
}
export interface Link {
  kind:Kind; label:string; remote?:string; etag?:string; memo?:string;
  base?:string; remoteBase?:string; readonly?:boolean; removed?:boolean;
  sending?:boolean; conflict?:boolean; deleting?:boolean; imported?:boolean;
  ambiguous?:boolean; slot?:{remote?:string}; marker?:string;
  localTitle?:string; completed?:boolean;
  /** The last block Daylight wrote, kept while the block in Google no longer matches it. */
  written?:string;
  /** Calendar ID for an event created again after Google deleted the original. Google never reuses an ID. */
  insertId?:string;
  review?:Review;
}
export interface State {
  calendar:string; token?:string; windowDay?:number; tasksSince?:string;
  links:Record<string, Link>; fields:string[]; last?:number;
  /** Titles of Google events the vault could not import, by Google ID. Retried by every pull. */
  skipped?:Record<string,string>;
  skippedTasks?:Record<string,string>;
  /** Google tasks untouched since before this time are never imported. */
  tasksFrom?:string;
}
const eventCore = (s:Schedule) => JSON.stringify([s.title,s.start,s.end,s.allDay,s.zone]);
const localCore = (note:Note) => note.kind === 'event' ? eventCore(schedule(note.title,note.fm))
  : JSON.stringify([taskBody(note.title,note.fm),note.fm.status === 'done']);
const remoteCore = (row:Remote, kind:Kind) => kind === 'event' ? eventCore(remoteSchedule(row))
  : JSON.stringify([row.title,row.due?.slice(0,10)]);
// Google adds a time zone to events sent without one. It does not change when the event takes place.
const sameEvent = (a:Schedule, b:Schedule) => eventCore({...a,zone:''}) === eventCore({...b,zone:''});
const localVersion = (note:Note):Schedule|TaskVersion => note.kind === 'event' ? schedule(note.title,note.fm)
  : {title:note.title, targetDate:taskBody(note.title,note.fm).due?.slice(0,10) ?? null, status:valueText(note.fm.status)};
const remoteVersion = (row:Remote, kind:Kind):Schedule|TaskVersion => kind === 'event' ? remoteSchedule(row)
  : {title:row.title ?? '', targetDate:row.due?.slice(0,10) || null, status:row.status === 'completed' ? 'done' : 'todo'};
/** Sides the user can keep: read-only items cannot follow Daylight, and a note needs a title. */
export const choices = (review:Review, readonly = false) => ({
  local:!readonly,
  google:!review.google || 'start' in review.google || !!review.google.title,
});
const locked = (row: Remote) => !!(row.recurringEventId || row.recurrence || row.organizer?.self === false ||
    row.attendees?.length || (row.eventType && row.eventType !== 'default'));
/** Failures of a single item. Anything else (session, quota, network, server) stops the run so it is retried as a whole. */
function itemError(error:unknown) {
  if (error instanceof Conflict) return true;
  if (!(error instanceof HttpError) || error.fatal || error instanceof AccountMismatch) return false;
  if (error.status === 403) return !/limit|quota|notConfigured|disabled|permission|scope|exhausted/i.test(error.reason);
  return [400,404,409,410,412,413].includes(error.status);
}
const deleted = (row:Remote) => row.deleted || row.status === 'cancelled';

/**
 * What trashing a linked note means for its Google item. Copies that share the ID never touch Google.
 * forget: nothing was sent; detach: keep the Google item but stop syncing; delete: delete it in Google.
 */
export function deletionPlan(link:Link|undefined, shared:boolean) {
  if (!link || link.removed || link.ambiguous || shared) return undefined;
  if (link.kind === 'task' && !link.remote && !link.sending) return 'forget' as const;
  // Never delete Google items Daylight cannot edit or that are waiting for review.
  if (link.readonly || link.conflict) return 'detach' as const;
  return 'delete' as const;
}

export class Sync {
  constructor(private api:GoogleApi, private notes:Notes, private state:State,
    private save:()=>void, private active:()=>boolean, private failedDelete:(link:Link)=>void = ()=>{}) {}

  private check() { if (!this.active()) throw new HttpError(0); }
  private remember(link:Link, note:Note, remote:Remote, memo:string) {
    Object.assign(link,{remote:remote.id, etag:remote.etag, label:note.title, base:localCore(note),
      remoteBase:remoteCore(remote,note.kind), memo, sending:false, conflict:false,
      localTitle:note.title, completed:remote.status === 'completed', review:undefined});
    this.save();
  }
  private memo(note:Note) { return properties(note.kind,note.fm,this.state.fields,note.id); }
  private snapshot(note:Note,link:Link) {
    // A preference change alone must not publish notes on untouched imports.
    return link.imported ? properties(note.kind,note.fm,keys[note.kind]) : this.memo(note);
  }

  /** A note the vault cannot change right now must not stop the other items. */
  private async edit(note:Note, edit:NoteEdit) {
    try { return await this.notes.update(note,edit); }
    catch { throw new Conflict(); }
  }
  /** The description follows Daylight only while its block is intact. Title, time and completion sync regardless. */
  private merge(text:string, previous:string, next:string) {
    try { return mergeMemo(text,previous,next); }
    catch (error) {
      if (error instanceof Conflict) return undefined;
      throw error;
    }
  }

  /** Return the side chosen for exactly these versions, or ask the user and stop here. */
  private choose(note:Note, link:Link, row:Remote) {
    const local = localVersion(note), review = link.review;
    if (review?.choice && review.etag === row.etag && JSON.stringify(review.local) === JSON.stringify(local) &&
        choices(review,link.readonly)[review.choice]) return review.choice;
    const next:Review = {local,google:deleted(row) ? null : remoteVersion(row,note.kind),etag:row.etag};
    // Open settings hold this object. Replace it only when a side changed, or their buttons would do nothing.
    if (review && JSON.stringify({...review,choice:undefined}) === JSON.stringify(next)) delete review.choice;
    else link.review = next;
    throw new Conflict();
  }
  /** Google deleted the item, but Daylight has unsent changes: create it again or accept the deletion. */
  private async resolveDeleted(note:Note, link:Link, row:Remote, path:string) {
    if (this.choose(note,link,row) === 'google') return this.acceptDeletion(note,link);
    for (const key of ['remote','etag','memo','base','remoteBase','marker','written','localTitle','completed','review'] as const) delete link[key];
    link.imported = link.sending = false;
    // Saved before sending, so a retry after a lost response finds the same event.
    if (note.kind === 'event') link.insertId = crypto.randomUUID().replace(/-/g,'');
    this.save();
    return this.insert(note,link,path);
  }
  private async acceptDeletion(note:Note, link:Link) {
    await this.edit(note,{removed:true});
    link.removed = true;
    link.conflict = false;
    link.review = undefined;
    this.save();
  }

  private async insert(note:Note, link:Link, path:string):Promise<void> {
    const memo = this.memo(note);
    if (note.kind === 'task') {
      // Tasks.insert has no client-supplied ID. Never retry an ambiguous POST blindly.
      if (link.sending) throw new Conflict();
      const body = {...taskBody(note.title,note.fm), notes:memo,
        status:note.fm.status === 'done' ? 'completed' : 'needsAction'};
      // A session failure here proves that nothing was sent.
      await this.api.prepare?.(path,'POST');
      this.check();
      link.sending = true;
      this.save();
      try {
        const result = await this.api.call<Remote>(path,'POST',body);
        this.remember(link,note,result,memo);
      } catch (error) {
        if (error instanceof HttpError && [400,401,403,429].includes(error.status)) {
          link.sending = false;
          this.save();
        }
        throw error;
      }
      return;
    }
    const body = {...eventBody(schedule(note.title,note.fm)),id:link.insertId ?? note.id,description:memo};
    try {
      this.remember(link,note,await this.api.call<Remote>(path,'POST',body),memo);
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 409)) throw error;
      const row = await this.api.call<Remote>(itemPath(path,body.id));
      if (deleted(row)) return this.resolveDeleted(note,link,row,path);
      if ((row.description ?? '') !== memo || !sameEvent(remoteSchedule(row),schedule(note.title,note.fm))) throw new Conflict();
      this.remember(link,note,row,memo);
    }
  }

  private async reconcile(note:Note, link:Link, incoming?:Remote) {
    const event = note.kind === 'event';
    const path = event ? eventPath(this.state.calendar) : taskPath;
    if (!link.remote) return this.insert(note,link,path);
    const url = itemPath(path,link.remote);
    let localChanged = localCore(note) !== link.base;
    const memoChanged = this.snapshot(note,link) !== link.memo;
    if ((!link.imported || link.marker || link.readonly) && !incoming && !localChanged && (link.readonly || !memoChanged) && !link.conflict) return;
    const row = incoming ?? await this.api.call<Remote>(url);
    this.check();
    if (deleted(row)) {
      return localChanged || memoChanged && !link.readonly ? this.resolveDeleted(note,link,row,path) : this.acceptDeletion(note,link);
    }
    const marker = identity(event ? row.description : row.notes);
    if (marker && marker.id !== note.id) throw new Conflict();
    const remoteChanged = remoteCore(row,note.kind) !== link.remoteBase;
    if ((!link.imported || link.marker || link.readonly) && !localChanged && !memoChanged && !remoteChanged && !link.conflict && row.etag === link.etag &&
        (event || link.completed === (row.status === 'completed'))) return;
    const patch:Fields = {};
    if (event) {
      const s = schedule(note.title,note.fm);
      link.readonly = locked(row);
      if (localChanged && (link.readonly || remoteChanged && !sameEvent(s,remoteSchedule(row))))
        localChanged = this.choose(note,link,row) === 'local';
      if ((remoteChanged || link.review) && !localChanged) {
        note = await this.edit(note,{event:remoteSchedule(row)});
      }
      if (link.readonly) return this.remember(link,note,row,this.snapshot(note,link));
      if (localChanged) {
        const before = remoteSchedule(row);
        const data = eventBody(s);
        // A foreign title may contain characters that cannot round-trip through a filename.
        if (s.title !== before.title && (s.title !== link.localTitle || link.review?.choice === 'local')) patch.summary = s.title;
        if (s.start !== before.start || s.end !== before.end || s.allDay !== before.allDay || s.zone && s.zone !== before.zone) {
          // PATCH merges into the stored time. Clear the other kind, or Google keeps both and rejects the event.
          const clear = s.allDay === before.allDay ? {} : s.allDay ? {dateTime:null,timeZone:null} : {date:null};
          patch.start = {...clear,...data.start};
          patch.end = {...clear,...data.end};
        }
      }
    } else {
      const body = taskBody(note.title,note.fm);
      const targetDate = row.due?.slice(0,10) || null;
      const dateDiffers = (body.due?.slice(0,10) ?? null) !== targetDate;
      const titleDiffers = body.title !== row.title;
      const edit:NoteEdit = {};
      const edited = remoteChanged && (titleDiffers || dateDiffers);
      const completes = row.status === 'completed' && !link.completed && note.fm.status !== 'done';
      const cancelled = note.fm.status === 'cancelled';
      const choice = edited && (localChanged || !row.title) || completes && cancelled ? this.choose(note,link,row) : undefined;
      if (choice === 'google' ? titleDiffers || dateDiffers : edited && !choice) {
        const title = row.title ?? '';
        taskBody(title,{target_date:targetDate}); // Validate before renaming the note.
        edit.task = {title,targetDate};
      }
      // A completion never competes with a title or date. Only a cancelled task needs the choice.
      if (completes && !(cancelled && choice === 'local')) {
        const completed = Date.parse(row.completed ?? '');
        if (!Number.isFinite(completed)) throw new Conflict();
        edit.completed = completed;
      } else if (row.status !== 'completed' && note.fm.status === 'done' && localChanged) {
        patch.status = 'completed';
      }
      if (edit.task || edit.completed !== undefined) note = await this.edit(note,edit);
      if (choice === 'local' || localChanged && !edit.task) {
        if (titleDiffers && (body.title !== link.localTitle || choice)) patch.title = body.title;
        if (dateDiffers) patch.due = body.due;
      }
    }
    const key = event ? 'description' : 'notes';
    const text = row[key] ?? '';
    if (link.imported && !localChanged && !memoChanged) {
      // An import publishes only the identifier, never the note's other fields.
      const block = link.marker ?? properties(note.kind,{},[],note.id);
      const marked = this.merge(text,link.marker ?? '',block) ?? text;
      if (marked !== text) patch[key] = marked;
      if (!row.etag) throw new Conflict();
      this.check();
      const result = Object.keys(patch).length ? await this.api.call<Remote>(url,'PATCH',patch,row.etag) : row;
      link.marker = block;
      return this.remember(link,note,result,this.snapshot(note,link));
    }
    const memo = this.memo(note);
    const previous = link.written ?? (link.imported ? link.marker : link.memo) ?? '';
    const merged = this.merge(text,previous,memo);
    if (merged !== undefined && merged !== text) patch[key] = merged;
    this.check();
    if (!row.etag) throw new Conflict();
    const result = Object.keys(patch).length ? await this.api.call<Remote>(url,'PATCH',patch,row.etag) : row;
    link.imported = false;
    link.written = merged === undefined ? previous : undefined;
    this.remember(link,note,result,memo);
  }

  private async removeRemote(id:string, link:Link) {
    if (link.readonly) throw new Conflict();
    const event = link.kind === 'event';
    // Daylight sends Calendar events with the Daylight ID, so an event whose insert result was lost is still addressable.
    const remote = link.remote ?? (event ? link.insertId ?? id : undefined);
    if (!remote) throw new Conflict();
    const url = itemPath(event ? eventPath(this.state.calendar) : taskPath,remote);
    const gone = (error:unknown) => error instanceof HttpError && [404,410].includes(error.status);
    // Tasks have no ETag. Calendar deletes use one; after a Google-side edit, re-read once and delete that revision.
    let etag = event ? link.etag : undefined;
    for (let attempt = 0; ; attempt++) {
      this.check();
      try {
        if (event && !etag) {
          const row = await this.api.call<Remote|undefined>(url);
          if (!row || deleted(row)) break;
          if (locked(row)) throw new Conflict();
          etag = row.etag;
        }
        await this.api.call(url,'DELETE',undefined,etag);
        break;
      } catch (error) {
        if (gone(error)) break;
        if (event && attempt === 0 && error instanceof HttpError && error.status === 412) { etag = undefined; continue; }
        throw error;
      }
    }
    link.removed = true;
    link.deleting = false;
    link.conflict = false;
    this.save();
  }

  /** Import tasks created in Google. Returns those the vault refused, to retry with the next pull. */
  private async importTasks(rows:Map<string,Remote>, notes:Map<string,Note|null>, start:number) {
    const state = this.state, skipped:Record<string,string> = {};
    const from = Date.parse(state.tasksFrom ??= state.tasksSince ?? new Date(start-60000).toISOString());
    const known = new Set(Object.values(state.links).map(link=>link.remote));
    for (const id of Object.keys(state.skippedTasks ?? {})) {
      if (rows.has(id) || known.has(id)) continue;
      this.check();
      try { rows.set(id,await this.api.call<Remote>(itemPath(taskPath,id))); }
      catch (error) { if (!itemError(error)) throw error; }
    }
    for (const row of rows.values()) {
      this.check();
      // Google saves an empty title while the user is still typing. A later poll brings the finished task.
      if (deleted(row) || known.has(row.id) || !row.title?.trim() || identity(row.notes)) continue;
      const touched = Date.parse((row.status === 'completed' ? row.completed : row.updated) ?? '');
      if (!(touched >= from)) continue;
      const id = crypto.randomUUID().replace(/-/g,'');
      let note:Note;
      try { note = await this.notes.importTask(id,{title:row.title,targetDate:row.due?.slice(0,10) || null}); }
      catch { skipped[row.id] = row.title; continue; }
      notes.set(id,note);
      const link:Link = {kind:'task', label:note.title, imported:true};
      state.links[id] = link;
      this.remember(link,note,row,this.snapshot(note,link));
      // The note starts open, so a task already completed in Google still has to be closed.
      link.completed = false;
      try { await this.reconcile(note,link,row); }
      catch (error) {
        if (!itemError(error)) throw error;
        link.conflict = true;
        this.save();
      }
    }
    return skipped;
  }

  async run(pull:boolean, initial?:Awaited<ReturnType<typeof changes>>) {
    const state = this.state;
    const start = Date.now(), day = Math.floor(start/86400000);
    const events = pull ? initial ?? await changes(this.api,eventPath(state.calendar),
      state.windowDay === day ? state.token : undefined,start) : null;
    const notes = new Map<string,Note|null>();
    for (const note of await this.notes.list()) notes.set(note.id, notes.has(note.id) ? null : note);
    // A task trashed while its insert result was unknown can only be found by its marker in a full list.
    const orphans = Object.values(state.links).some(l=>l.kind==='task' && l.deleting && !l.remote && !l.removed);
    // The same full list tells whether an interrupted insert reached Google.
    const uncertain = Object.entries(state.links).some(([id,l])=>l.kind==='task' && l.sending && !l.remote && !l.removed && notes.get(id));
    const recoverTasks = orphans || uncertain || events?.full && Array.from(notes.values()).some(n=>n?.kind==='task' && !state.links[n.id]?.remote);
    const taskChanges = pull
      ? await pages<Remote>(this.api,taskPath,{showCompleted:'true',showHidden:'true',showDeleted:'true',maxResults:'100',
          ...(!recoverTasks && state.tasksSince ? {updatedMin:state.tasksSince} : {})}) : null;
    const fullTaskScan = !!taskChanges && recoverTasks;
    this.check();
    const eventRows = new Map(events?.rows.map(row=>[row.id,row]));
    const taskRows = new Map(taskChanges?.rows.map(row=>[row.id,row]));
    // Older releases mirrored scheduled tasks as Calendar events. Leave those
    // events untouched, even if the user has edited their descriptions.
    for (const link of Object.values(state.links)) {
      if (link.kind === 'task' && link.slot?.remote) eventRows.delete(link.slot.remote);
    }
    // Resolve identifiers before importing or inserting. A copied marker is ambiguous.
    const marked = new Map<string,Remote[]>();
    for (const row of eventRows.values()) {
      const key = identity(row.description)?.id;
      if (!key || deleted(row)) continue;
      const group = marked.get(key) ?? [];
      group.push(row);
      marked.set(key,group);
    }
    const blocked = new Set<string>();
    // Incremental feeds cannot prove that a duplicate was removed.
    if (events?.full) for (const link of Object.values(state.links)) link.ambiguous = false;
    for (const row of taskRows.values()) {
      const marker = identity(row.notes);
      if (!marker || deleted(row)) continue;
      const id = marker.id, note = notes.get(id), pending = state.links[id];
      const orphan = pending?.kind === 'task' && pending.deleting && !pending.remote;
      if (note?.kind !== 'task' && !orphan) continue;
      const link = pending ?? (state.links[id] = {kind:'task',label:note?.title ?? ''});
      if (link.remote && link.remote !== row.id) {
        blocked.add(id);
        link.conflict = true;
      } else if (!link.remote) {
        link.remote = row.id;
        link.memo = marker.block;
        link.sending = false;
      }
    }
    for (const [id,group] of marked) {
      const note = notes.get(id);
      const owner = state.links[id];
      if (owner?.kind === 'task' || note?.kind === 'task') {
        for (const row of group) eventRows.delete(row.id);
        continue;
      }
      const existing = owner;
      const row = group[0];
      if (group.length === 1 && existing?.remote && existing.remote !== row.id &&
          eventRows.get(existing.remote)?.status === 'cancelled' && !existing.deleting) {
        eventRows.delete(existing.remote);
        existing.remote = row.id;
      }
      if (group.length > 1 || note === null || existing?.remote && existing.remote !== row.id) {
        blocked.add(id);
        if (owner) owner.ambiguous = owner.conflict = true;
        for (const copy of group) eventRows.delete(copy.id);
        continue;
      }
      if (owner && owner.kind !== note?.kind || !note || existing?.remote || !row.start || !row.end) continue;
      // No common baseline after losing state. Let the user choose if the values differ.
      const link:Link = {kind:'event',label:note.title,remote:row.id,etag:row.etag,
        readonly:locked(row),memo:identity(row.description)?.block};
      state.links[id] = link;
    }
    for (const [id,link] of Object.entries(state.links)) {
      if (blocked.has(id) || link.ambiguous) continue;
      this.check();
      const event = link.kind === 'event', path = event ? eventPath(state.calendar) : taskPath;
      const incoming = (event ? eventRows : taskRows).get(link.remote ?? id);
      if (event) eventRows.delete(link.remote ?? id);
      if (link.removed) continue;
      const note = notes.get(id);
      try {
        if (link.deleting) {
          // The note still exists: trashing failed, or another copy keeps the ID. Keep syncing it.
          if (notes.has(id)) { link.deleting = false; this.save(); }
          else if (link.kind === 'task' && !link.remote) {
            // Nothing in Google carries this ID, so the insert never happened.
            if (fullTaskScan) { delete state.links[id]; this.save(); }
            continue;
          } else {
            try { await this.removeRemote(id,link); }
            catch (error) {
              if (!itemError(error)) throw error;
              // The note is gone, so a conflict could never be resolved. Stop syncing and keep the Google item.
              Object.assign(link,{deleting:false,removed:true,conflict:false});
              this.save();
              this.failedDelete(link);
            }
            continue;
          }
        }
        if (note === null || note && note.kind !== link.kind) throw new Conflict();
        if (!note) {
          if (incoming || !link.remote) link.conflict = true;
          continue;
        }
        // A bounded full reload omits deleted events. Check missing links individually.
        const verify = events?.full && !incoming && event && link.remote;
        let row = incoming;
        if (verify) {
          try { row = await this.api.call<Remote>(itemPath(path,verify)); }
          catch (error) {
            if (!(error instanceof HttpError && error.status === 410)) throw error;
            row = {id:verify,etag:'',status:'cancelled'};
          }
        }
        if (fullTaskScan && link.kind === 'task' && link.sending && !link.remote) link.sending = false;
        await this.reconcile(note,link,row);
      } catch (error) {
        if (!itemError(error)) throw error;
        link.conflict = true;
        this.save();
      }
    }
    const skipped:Record<string,string> = {};
    // An incremental feed does not repeat events that an earlier pull could not import.
    if (events) for (const id of Object.keys(state.skipped ?? {})) {
      if (eventRows.has(id)) continue;
      this.check();
      try { eventRows.set(id,await this.api.call<Remote>(itemPath(eventPath(state.calendar),id))); }
      catch (error) { if (!itemError(error)) throw error; }
    }
    for (const row of eventRows.values()) {
      this.check();
      if (deleted(row) || !row.start || !row.end) continue;
      const end = Date.parse(row.end.dateTime ?? row.end.date ?? '');
      const from = Date.parse(row.start.dateTime ?? row.start.date ?? '');
      if (end < start-30*86400000 || from > start+180*86400000) continue;
      const marker = identity(row.description);
      const id = marker?.id ?? crypto.randomUUID().replace(/-/g,'');
      if (notes.has(id) || state.links[id]) continue;
      let event:Schedule;
      // A note needs an end after its start. A zero-minute event is imported once it gets a duration.
      try { event = remoteSchedule(row); }
      catch (error) { if (itemError(error)) continue; throw error; }
      let note:Note;
      try { note = await this.notes.importEvent(id,event); }
      catch { skipped[row.id] = row.summary || 'Event'; continue; }
      const link:Link = {kind:'event', label:note.title, readonly:locked(row), imported:true};
      state.links[id] = link;
      link.marker = marker?.block;
      this.remember(link,note,row,this.snapshot(note,link));
      if (!link.readonly && !marker) {
        try { await this.reconcile(note,link,row); }
        catch (error) {
          if (!itemError(error)) throw error;
          link.conflict = true;
          this.save();
        }
      }
    }
    if (taskChanges) state.skippedTasks = await this.importTasks(taskRows,notes,start);
    this.check();
    if (events) {
      state.skipped = skipped;
      state.token = events.token;
      state.windowDay = day;
      if (taskChanges) state.tasksSince = new Date(start-60000).toISOString();
      state.last = start;
    }
    this.save();
  }
}
