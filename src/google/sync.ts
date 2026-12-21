import { changes, eventPath, HttpError, itemPath, pages, taskPath, type GoogleApi } from './api';
import { Conflict, eventBody, identity, keys, mergeMemo, properties, remoteSchedule, schedule, taskBody,
  type Fields, type Kind, type Remote, type Schedule } from './properties';

export interface Note { id:string; path:string; title:string; kind:Kind; fm:Fields }
export interface Notes {
  list(): Promise<Note[]>;
  importEvent(id:string, event:Schedule): Promise<Note>;
  update(note:Note, edit:{event?:Schedule; completed?:number; removed?:boolean}):Promise<Note>;
}
export interface Link {
  kind:Kind; label:string; remote?:string; etag?:string; memo?:string;
  base?:string; remoteBase?:string; readonly?:boolean; removed?:boolean;
  sending?:boolean; conflict?:boolean; deleting?:boolean; imported?:boolean;
  ambiguous?:boolean; slot?:Link; eventId?:string; marker?:string;
  localTitle?:string; completed?:boolean;
  review?:{local:Schedule; google:Schedule; etag:string; choice?:'local'|'google'};
}
export interface State {
  calendar:string; token?:string; windowDay?:number; tasksSince?:string;
  links:Record<string, Link>; fields:string[]; last?:number;
}
const eventCore = (s:Schedule) => JSON.stringify([s.title,s.start,s.end,s.allDay,s.zone]);
const localCore = (note:Note) => note.kind === 'event' ? eventCore(schedule(note.title,note.fm))
  : JSON.stringify([taskBody(note.title,note.fm),note.fm.status === 'done']);
const remoteCore = (row:Remote, kind:Kind) => kind === 'event' ? eventCore(remoteSchedule(row))
  : JSON.stringify([row.title,row.due?.slice(0,10)]);
const locked = (row: Remote) => !!(row.recurringEventId || row.recurrence || row.organizer?.self === false ||
    row.attendees?.length || (row.eventType && row.eventType !== 'default'));
const deleted = (row:Remote) => row.deleted || row.status === 'cancelled';

export class Sync {
  constructor(private api:GoogleApi, private notes:Notes, private state:State,
    private save:()=>void, private active:()=>boolean) {}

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

  private async insert(note:Note, link:Link, path:string) {
    const memo = this.memo(note);
    if (note.kind === 'task') {
      // Tasks.insert has no client-supplied ID. Never retry an ambiguous POST blindly.
      if (link.sending) throw new Conflict();
      const body = {...taskBody(note.title,note.fm), notes:memo,
        status:note.fm.status === 'done' ? 'completed' : 'needsAction'};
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
    const body = {...eventBody(schedule(note.title,note.fm)),id:link.eventId ?? note.id,description:memo};
    try {
      this.remember(link,note,await this.api.call<Remote>(path,'POST',body),memo);
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 409)) throw error;
      const row = await this.api.call<Remote>(itemPath(path,body.id));
      if (deleted(row) || (row.description ?? '') !== memo || remoteCore(row,'event') !== localCore(note)) throw new Conflict();
      this.remember(link,note,row,memo);
    }
  }

  private async reconcile(note:Note, link:Link, incoming?:Remote) {
    const original = note;
    const event = link.kind === 'event';
    if (event && note.kind === 'task') note = {...note,kind:'event'};
    const path = event ? eventPath(this.state.calendar) : taskPath;
    if (!link.remote) return this.insert(note,link,path);
    const url = itemPath(path,link.remote);
    let localChanged = localCore(note) !== link.base;
    const memoChanged = this.snapshot(note,link) !== link.memo;
    if ((!link.imported || link.marker || link.readonly) && !incoming && !localChanged && (link.readonly || !memoChanged) && !link.conflict) return;
    const row = incoming ?? await this.api.call<Remote>(url);
    this.check();
    if (deleted(row)) {
      if (localChanged || memoChanged && !link.readonly) throw new Conflict();
      if (event) Object.assign(original,await this.notes.update(original,{removed:true}));
      link.removed = true;
      link.conflict = false;
      this.save();
      return;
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
      if (localChanged && (link.readonly || remoteChanged && eventCore(s) !== remoteCore(row,'event'))) {
        const review = link.review;
        const choice = review && review.etag === row.etag && eventCore(review.local) === eventCore(s)
          ? review.choice : undefined;
        if (!choice || link.readonly && choice === 'local') {
          link.review = {local:s,google:remoteSchedule(row),etag:row.etag};
          throw new Conflict();
        }
        localChanged = choice === 'local';
      }
      if ((remoteChanged || link.review) && !localChanged) {
        Object.assign(original,await this.notes.update(original,{event:remoteSchedule(row)}));
        note = {...original,kind:'event'};
      }
      if (link.readonly) return this.remember(link,note,row,this.snapshot(note,link));
      if (link.imported && !localChanged && !memoChanged) {
        // An import publishes only the identifier, never the note's other fields.
        const block = link.marker ?? properties('event',{},[],note.id);
        const description = mergeMemo(row.description ?? '',link.marker ?? '',block);
        if (!row.etag) throw new Conflict();
        this.check();
        const result = description === (row.description ?? '') ? row :
          await this.api.call<Remote>(url,'PATCH',{description},row.etag);
        link.marker = block;
        return this.remember(link,note,result,this.snapshot(note,link));
      }
      if (localChanged) {
        const before = remoteSchedule(row);
        const data = eventBody(s);
        // A foreign title may contain characters that cannot round-trip through a filename.
        if (s.title !== before.title && (s.title !== link.localTitle || link.review?.choice === 'local')) patch.summary = s.title;
        if (s.start !== before.start || s.end !== before.end || s.allDay !== before.allDay || s.zone !== before.zone) {
          patch.start = data.start;
          patch.end = data.end;
        }
      }
    } else {
      const body = taskBody(note.title,note.fm);
      // Google task fields are outbound except for the completed transition.
      if (remoteChanged && (body.title !== row.title || body.due?.slice(0,10) !== row.due?.slice(0,10))) throw new Conflict();
      if (row.status === 'completed' && !link.completed && note.fm.status !== 'done') {
        const completed = Date.parse(row.completed ?? '');
        if (!Number.isFinite(completed) || note.fm.status === 'cancelled') throw new Conflict();
        note = await this.notes.update(note,{completed});
        localChanged = true;
      } else if (row.status !== 'completed' && note.fm.status === 'done' && localChanged) {
        patch.status = 'completed';
      }
      if (localChanged) {
        if (row.title !== body.title) patch.title = body.title;
        if (row.due?.slice(0,10) !== body.due?.slice(0,10)) patch.due = body.due;
      }
    }
    const key = event ? 'description' : 'notes';
    const memo = this.memo(note);
    const text = row[key] ?? '';
    const merged = mergeMemo(text, link.imported ? link.marker ?? '' : link.memo ?? '', memo);
    if (merged !== text) patch[key] = merged;
    this.check();
    if (!row.etag) throw new Conflict();
    const result = Object.keys(patch).length ? await this.api.call<Remote>(url,'PATCH',patch,row.etag) : row;
    link.imported = false;
    this.remember(link,note,result,memo);
  }

  private async removeEvent(link:Link) {
    if (!link.remote || !link.etag || link.readonly) throw new Conflict();
    this.check();
    try {
      await this.api.call(itemPath(eventPath(this.state.calendar),link.remote),'DELETE',undefined,link.etag);
    } catch (error) {
      if (!(error instanceof HttpError && [404,410].includes(error.status))) throw error;
    }
    link.removed = true;
    link.deleting = false;
    link.conflict = false;
    this.save();
  }

  async run(pull:boolean, initial?:Awaited<ReturnType<typeof changes>>) {
    const state = this.state;
    const start = Date.now(), day = Math.floor(start/86400000);
    const events = pull ? initial ?? await changes(this.api,eventPath(state.calendar),
      state.windowDay === day ? state.token : undefined,start) : null;
    const notes = new Map<string,Note|null>();
    for (const note of await this.notes.list()) notes.set(note.id, notes.has(note.id) ? null : note);
    const recoverTasks = events?.full && Array.from(notes.values()).some(n=>n?.kind==='task' && !state.links[n.id]?.remote);
    const taskChanges = pull && (recoverTasks || Object.values(state.links).some(l=>l.kind==='task' && !l.removed))
      ? await pages<Remote>(this.api,taskPath,{showCompleted:'true',showHidden:'true',showDeleted:'true',maxResults:'100',
          ...(!recoverTasks && state.tasksSince ? {updatedMin:state.tasksSince} : {})}) : null;
    this.check();
    const eventRows = new Map(events?.rows.map(row=>[row.id,row]));
    const taskRows = new Map(taskChanges?.rows.map(row=>[row.id,row]));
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
      const id = marker.id, note = notes.get(id);
      if (note?.kind !== 'task') continue;
      const link = state.links[id] ??= {kind:'task',label:note.title};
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
      const existing = owner?.kind === 'task' ? owner.slot : owner;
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
      if (note.kind === 'task' && (!note.fm.schedule_start || !note.fm.schedule_end)) {
        eventRows.delete(row.id);
        if (owner) owner.conflict = true;
        blocked.add(id);
        continue;
      }
      // No common baseline after losing state. Let the user choose if the values differ.
      const link:Link = {kind:'event',label:note.title,remote:row.id,etag:row.etag,
        readonly:locked(row),memo:identity(row.description)?.block};
      if (note.kind === 'task') {
        if (!owner) { eventRows.delete(row.id); continue; }
        owner.slot = link;
      } else state.links[id] = link;
    }
    for (const [id,link] of Object.entries(state.links)) {
      if (blocked.has(id) || link.ambiguous) continue;
      this.check();
      const event = link.kind === 'event', path = event ? eventPath(state.calendar) : taskPath;
      const incoming = (event ? eventRows : taskRows).get(link.remote ?? id);
      if (event) eventRows.delete(link.remote ?? id);
      const calendar = event ? link : link.slot;
      const slotKey = link.slot?.remote ?? link.slot?.eventId ?? id;
      const calendarRow = event ? incoming : eventRows.get(slotKey);
      if (link.slot) eventRows.delete(slotKey);
      if (link.removed && !link.slot) continue;
      const note = notes.get(id);
      try {
        if (calendar?.deleting) {
          await this.removeEvent(calendar);
          if (!event) link.removed = true;
          continue;
        }
        if (note === null || note && note.kind !== link.kind) throw new Conflict();
        if (!note) {
          if (incoming || !link.remote) link.conflict = true;
          continue;
        }
        if (!event) {
          const scheduled = !!(note.fm.schedule_start || note.fm.schedule_end);
          if (scheduled && (!link.slot || link.slot.removed)) {
            link.slot = {kind:'event',label:note.title,eventId:link.slot ? crypto.randomUUID().replace(/-/g,'') : id};
          }
          const slot = link.slot;
          if (slot && !slot.removed) {
            const key = slot.remote ?? slot.eventId ?? id;
            eventRows.delete(key);
            const path = eventPath(state.calendar);
            try {
              if (!scheduled) {
                if (slot.remote) await this.removeEvent(slot);
                else slot.removed = true;
              } else {
                const row = calendarRow ?? (events?.full && slot.remote
                  ? await this.api.call<Remote>(itemPath(path,key)) : undefined);
                await this.reconcile(note,slot,row);
              }
            } catch (error) {
              if (!(error instanceof Conflict || error instanceof HttpError && [404,409,410,412].includes(error.status))) throw error;
              slot.conflict = true;
              this.save();
            }
          }
        }
        if (link.removed) continue;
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
        await this.reconcile(note,link,row);
      } catch (error) {
        if (!(error instanceof Conflict || error instanceof HttpError && [404,409,410,412].includes(error.status))) throw error;
        link.conflict = true;
        this.save();
      }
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
      const note = await this.notes.importEvent(id,remoteSchedule(row));
      const link:Link = {kind:'event', label:note.title, readonly:locked(row), imported:true};
      state.links[id] = link;
      link.marker = marker?.block;
      this.remember(link,note,row,this.snapshot(note,link));
      if (!link.readonly && !marker) {
        try { await this.reconcile(note,link,row); }
        catch (error) {
          if (!(error instanceof Conflict || error instanceof HttpError && error.status === 412)) throw error;
          link.conflict = true;
          this.save();
        }
      }
    }
    this.check();
    if (events) {
      state.token = events.token;
      state.windowDay = day;
      if (taskChanges) state.tasksSince = new Date(start-60000).toISOString();
      state.last = start;
    }
    this.save();
  }
}
