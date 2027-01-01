import { parseYaml, stringifyYaml, TFile } from 'obsidian';
import { eventDocument } from '../event';
import { taskDocument } from '../task';
import { renderCreatedNote } from '../create';
import { dayKey, parseWorkSessions, titleFor } from '../model';
import { migrateWorkFields, recordWorkStatus } from '../execution';
import type { DaylightStore } from '../store';
import { Conflict, type Fields, type Kind, type Schedule, safeName } from './properties';
import type { Notes, Note, NoteEdit } from './sync';

const yaml = {parse:parseYaml,stringify:stringifyYaml};
function fields(s:Schedule) {
  return {target_date:s.start.slice(0,10), schedule_start:s.start, schedule_end:s.end,
    all_day:s.allDay || undefined, timezone:s.zone || undefined};
}
function serialize(fm:Fields, body:string, nl:string) {
  return ['---',stringifyYaml(fm).trimEnd().replace(/\r?\n/g,nl),'---',body].join(nl);
}
const documentFor = (kind:Kind) => kind === 'task' ? taskDocument : eventDocument;

export class VaultNotes implements Notes {
  constructor(private store:DaylightStore) {}
  private get app() {return this.store.app;}
  id(path:string) {
    const file = this.app.vault.getAbstractFileByPath(path);
    const id:unknown = file instanceof TFile && this.app.metadataCache.getFileCache(file)?.frontmatter?.daylight_id;
    return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) ? id : '';
  }
  async enroll(file:TFile, kind:Kind) {
    let id = crypto.randomUUID().replace(/-/g,'');
    await this.store.withGoogleWrite(async () => {
      await this.app.vault.process(file, content => {
        if (this.store.storage.kind(file.path) !== kind) throw new Conflict();
        const doc = documentFor(kind)(content,yaml);
        if (doc.fm.daylight_id) {
          if (typeof doc.fm.daylight_id !== 'string' || !/^[a-f0-9]{32}$/.test(doc.fm.daylight_id)) throw new Conflict();
          id = doc.fm.daylight_id;
          return content;
        }
        doc.fm.daylight_id = id;
        return serialize(doc.fm,doc.body,doc.newline);
      });
    });
    return id;
  }

  async list() {
    const notes:Note[] = [];
    for (const file of this.store.storage.markdownFiles()) {
      const kind = this.store.storage.kind(file.path), id = this.id(file.path);
      if (!id || (kind !== 'task' && kind !== 'event')) continue;
      const content = await this.app.vault.cachedRead(file);
      let fm:Fields;
      try { fm = documentFor(kind)(content,yaml).fm; }
      catch { continue; }
      if (fm.daylight_id === id) notes.push({id,kind,title:titleFor(file.basename,kind),fm,path:file.path});
    }
    return notes;
  }

  private destination(name:string, day:string, current = '', kind:Kind = 'event') {
    const root = current ? current.slice(0,current.lastIndexOf('/')) : this.store.storage.folder(kind);
    for (let i=0; i<10000; i++) {
      const path = root+'/'+name+' '+day+(i ? ' '+i : '')+'.md';
      if (path === current || !this.app.vault.getAbstractFileByPath(path)) return path;
    }
    throw new Conflict();
  }

  async importEvent(id:string, event:Schedule):Promise<Note> {
    const title = safeName(event.title);
    const fm:Fields = {...fields(event), 'created at':dayKey(),tags:['event'],
      daylight_id:id,reminders_enabled:false};
    let path = '';
    await this.store.withGoogleWrite(async () => {
      path = this.destination(title,event.start.slice(0,10));
      await this.app.vault.create(path,serialize(fm,'','\n'));
    });
    return {id,kind:'event',title,path,fm};
  }

  async importTask(id:string, task:{title:string; targetDate:string|null}):Promise<Note> {
    const title = safeName(task.title);
    const template = this.app.vault.getAbstractFileByPath(this.store.storage.template('task'));
    if (!(template instanceof TFile)) throw new Conflict();
    const content = renderCreatedNote(await this.app.vault.read(template),'task',
      {status:'todo',target_date:task.targetDate,daylight_id:id},'',dayKey(),yaml);
    let path = '';
    await this.store.withGoogleWrite(async () => {
      path = this.destination(title,task.targetDate ?? 'TBD','','task');
      await this.app.vault.create(path,content);
    });
    return {id,kind:'task',title,path,fm:taskDocument(content,yaml).fm};
  }

  async update(note:Note, edit:NoteEdit) {
    const file = this.app.vault.getAbstractFileByPath(note.path);
    if (!(file instanceof TFile)) throw new Conflict();
    const fm = {...note.fm};
    let title = note.title;
    if (note.kind === 'event') delete fm.status;
    else migrateWorkFields(fm);
    if (edit.event) {
      title = safeName(edit.event.title);
      Object.assign(fm,fields(edit.event));
    }
    if (edit.task) {
      if (edit.task.title !== title) title = safeName(edit.task.title);
      fm.target_date = edit.task.targetDate;
    }
    if (edit.completed !== undefined) {
      fm.status = 'done';
      // Google may report a completion from just before the running session started. Close that session at its start.
      const open = parseWorkSessions(fm.task_sessions,fm.task_start,fm.task_end).at(-1);
      const completed = open?.end === null ? Math.max(open.start,edit.completed) : edit.completed;
      try { recordWorkStatus(fm,note.fm.status,completed); } catch { throw new Conflict(); }
    }
    if (edit.removed) {
      fm.google_deleted = true;
      if (note.kind === 'event') fm.reminders_enabled = false;
    }
    await this.store.withGoogleWrite(async () => {
      const day = edit.task ? edit.task.targetDate ?? 'TBD' : edit.event?.start.slice(0,10);
      const dest = day ? this.destination(title,day,file.path,note.kind) : file.path;
      let previous = '';
      const written = await this.app.vault.process(file,latest => {
        const doc = documentFor(note.kind)(latest,yaml);
        if (file.path !== note.path || JSON.stringify(doc.fm) !== JSON.stringify(note.fm)) throw new Conflict();
        previous = latest;
        return serialize(fm,doc.body,doc.newline);
      });
      if (dest !== file.path) {
        try { await this.app.fileManager.renameFile(file,dest); }
        catch {
          if (file.path === note.path) await this.app.vault.process(file,latest => latest === written ? previous : latest);
          throw new Conflict();
        }
      }
    });
    return {...note,path:file.path,fm,title};
  }
}
