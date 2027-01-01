import type { Remote, Fields } from './properties';
import { isRecord } from '../value';
import { refreshDesktop, revokeDesktop, type DesktopApp, type Tokens } from './desktop';

export class HttpError extends Error {
  /** The session, account or target failed before the request was sent, so the item itself is not at fault. */
  fatal = false;
  constructor(public status: number, public reason = '') { super('HTTP '+status+(reason ? ' '+reason : '')); }
}
/** Google's machine-readable error code (e.g. accessNotConfigured), never the free-text message. */
export function errorReason(data: unknown): string {
  if (!isRecord(data)) return '';
  const error = data.error;
  let code: unknown = error;
  if (isRecord(error)) {
    const first: unknown = Array.isArray(error.errors) ? error.errors[0] : undefined;
    code = isRecord(first) && typeof first.reason === 'string' ? first.reason : error.status;
  }
  return typeof code === 'string' && /^[A-Za-z_]{1,48}$/.test(code) ? code : '';
}
export type Transport = (url: string, method: string, headers: Record<string,string>, body?: string) => Promise<{status:number; data:unknown}>;
export const calendar = 'calendar/v3/';
export const tasks = 'tasks/v1/';
export const eventPath = (id: string) => calendar + 'calendars/' + encodeURIComponent(id) + '/events';
export const taskPath = tasks + 'lists/@default/tasks';
export const itemPath = (path: string, id: string) => path+'/'+encodeURIComponent(id);
export interface Page<T> { items?: T[]; nextPageToken?: string; nextSyncToken?: string }
export interface GoogleApi {
  /** Refresh and verify the session without sending the request. */
  prepare?(path: string, method?: string): Promise<void>;
  call<T>(path: string, method?: string, body?: Fields, etag?: string): Promise<T>;
}
export async function pages<T>(api: GoogleApi, path: string, params: Record<string,string>) {
  const rows: T[] = [];
  const query = new URLSearchParams(params);
  for (;;) {
    const page = await api.call<Page<T>>(path+'?'+query.toString());
    rows.push(...page.items ?? []);
    if (!page.nextPageToken) return {rows, token:page.nextSyncToken};
    query.set('pageToken',page.nextPageToken);
  }
}
export interface Calendar { id:string; summary:string; primary?: boolean; accessRole:string }
const listPath = calendar+'users/me/calendarList';
export async function calendars(api: GoogleApi) {
  const result = await pages<Calendar>(api,listPath,{
    minAccessRole:'owner',fields:'nextPageToken,items(id,summary,primary,accessRole)',
  });
  return result.rows.filter(c => c.accessRole === 'owner');
}
export async function changes(api: GoogleApi, path: string, token: string | undefined, now: number) {
  const query = {singleEvents:'true', maxResults:'500'};
  if (token) {
    try { return {...await pages<Remote>(api,path,{...query, syncToken:token}), full:false}; }
    catch (error) { if (!(error instanceof HttpError && error.status === 410)) throw error; }
  }
  return {...await pages<Remote>(api,path,{...query,timeMin:new Date(now-30*86400000).toISOString(),
    timeMax:new Date(now+180*86400000).toISOString()}), full:true};
}

export class Client implements GoogleApi {
  private access = '';
  private until = 0;
  private stopped = false;
  private target?:{account:string; calendar:string};
  private verified = false;

  bind(account:string, selected:string) {
    if (!account || !selected) throw new HttpError(403);
    this.target = {account,calendar:selected};
    this.verified = false;
  }

  // Only the owned calendar directory is needed before choosing a destination.
  // Check both the account and ownership again after restoring or refreshing a token.
  private async checkTarget(path:string, method:string) {
    if (method === 'GET' && path.split('?')[0] === listPath) return;
    const target = this.target;
    if (!target) throw new HttpError(403);
    const resource = path.split('?')[0];
    const allowed = [eventPath(target.calendar),taskPath].some(root=>{
      if (resource === root) return true;
      if (!resource.startsWith(root+'/')) return false;
      const id = decodeURIComponent(resource.slice(root.length+1));
      return !!id && id !== '.' && id !== '..' && !/[\\/]/.test(id);
    });
    if (!allowed) throw new HttpError(403);
    if (!this.verified) {
      const owned = await calendars(this);
      if (target !== this.target || !owned.some(c=>c.primary && c.id===target.account) ||
          !owned.some(c=>c.id===target.calendar)) throw new AccountMismatch();
      this.verified = true;
    }
  }
  constructor(private origin:string|DesktopApp, private send:Transport, private session:string,
    private rotate?:(token:string)=>void, initial?:Tokens) {
    if (initial) {
      this.access = initial.access;
      this.until = Date.now()+1000*(initial.seconds-60);
    }
  }
  stop() { this.stopped = true; this.access = ''; }

  async broker(action:string, params:Fields) {
    if (typeof this.origin !== 'string' || !this.origin) throw new HttpError(0);
    const response = await this.send(this.origin+'/'+action,'POST',{'Content-Type':'application/json'},JSON.stringify(params));
    if (response.status !== 200 || !isRecord(response.data)) throw new HttpError(response.status);
    return response.data;
  }
  async revoke() {
    if (typeof this.origin === 'string') await this.broker('revoke',{session:this.session});
    else await revokeDesktop(this.send,this.session);
  }
  async prepare(path:string, method = 'GET') {
    try {
      if (this.stopped) throw new HttpError(0);
      if (!this.access || this.until <= Date.now()) {
        const {access, seconds, refresh} = typeof this.origin === 'string'
          ? await this.broker('refresh',{session:this.session})
          : await refreshDesktop(this.origin,this.send,this.session);
        if (this.stopped) throw new HttpError(0);
        if (typeof refresh === 'string' && refresh && typeof this.origin !== 'string') {
          this.rotate?.(refresh);
          this.session = refresh;
        }
        if (typeof access !== 'string' || typeof seconds !== 'number') throw new HttpError(401);
        this.access = access;
        this.verified = false;
        this.until = Date.now()+1000*(seconds-60);
      }
      await this.checkTarget(path,method);
      if (this.stopped) throw new HttpError(0);
    } catch (error) {
      if (error instanceof HttpError) error.fatal = true;
      throw error;
    }
  }
  async call<T>(path:string, method = 'GET', body?: Fields, etag?:string): Promise<T> {
    for (let attempt=0; attempt<2; attempt++) {
      await this.prepare(path,method);
      const base = path.startsWith(tasks) ? 'https://tasks.googleapis.com/' : 'https://www.googleapis.com/';
      const result = await this.send(base+path,method,{
        Authorization:'Bearer '+this.access, 'Content-Type':'application/json',
        ...(etag ? {'If-Match':etag} : {})},body ? JSON.stringify(body) : undefined);
      if (this.stopped) throw new HttpError(0);
      if (result.status === 401) { this.access = ''; continue; }
      if (result.status < 200 || result.status >= 300) throw new HttpError(result.status,errorReason(result.data));
      return result.data as T;
    }
    throw new HttpError(401);
  }
}

export class AccountMismatch extends HttpError {
  constructor() { super(403); }
}
