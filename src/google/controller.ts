import { Notice, Platform, requestUrl, Setting, TFile, type Plugin } from 'obsidian';
import { OAuthError, signIn, validId, type Login } from './desktop';
import { AccountMismatch, Client, calendars, changes, eventPath, HttpError, type Calendar, type Transport } from './api';
import { keys, type Kind } from './properties';
import { choices, deletionPlan, Sync, type Review, type State } from './sync';
import { VaultNotes } from './vault';
import { getLanguage, t } from '../i18n';
import type { DaylightStore } from '../store';
import { titleFor } from '../model';

declare const DAYLIGHT_AUTH_ORIGIN: string;
declare const DAYLIGHT_GOOGLE_CLIENT_ID: string;
declare const DAYLIGHT_GOOGLE_CLIENT_SECRET: string;
const desktopId = typeof DAYLIGHT_GOOGLE_CLIENT_ID === 'string' ? DAYLIGHT_GOOGLE_CLIENT_ID : '';
// Only meaningful together with the bundled ID it was issued for.
const bundledSecret = desktopId && typeof DAYLIGHT_GOOGLE_CLIENT_SECRET === 'string' ? DAYLIGHT_GOOGLE_CLIENT_SECRET : '';
const idKey = 'daylight.google.desktop-id';
const refreshKey = 'daylight-google-refresh';
const clientSecretKey = 'daylight-google-desktop-secret';
const origin = typeof DAYLIGHT_AUTH_ORIGIN === 'string' ? DAYLIGHT_AUTH_ORIGIN : '';
const storage = 'daylight.google.v1';
const secret = 'daylight-google-session';
const host = window;
const send:Transport = async (url,method,headers,body) => {
  const res = await requestUrl({url,method,headers,body,throw:false});
  let data:unknown = {};
  if (res.text && (res.status < 300 || url.startsWith('https://oauth2.googleapis.com/'))) {
    try { data = JSON.parse(res.text); }
    catch { throw new HttpError(res.status); }
  } else if (res.text && /^https:\/\/[a-z]+\.googleapis\.com\//.test(url)) {
    // Keep Google's error body so settings can say why a request failed.
    try { data = JSON.parse(res.text); } catch { data = {}; }
  }
  return {status:res.status,data};
};
const encode = (data:Uint8Array) => host.btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const label = (en:string, ja:string) => getLanguage() === 'ja' ? ja : en;
interface Config extends State {
  origin:string; account:string; minutes:number; enabled:boolean;
}
const defaults = ():Config => ({origin, account:'', minutes:5, calendar:'', links:{}, fields:Array.from(new Set([...keys.event,...keys.task])),
  enabled:false});

export class GoogleController {
  // Never fall back to a hosted sign-in service on desktop, even in a mobile-enabled build.
  private readonly desktop = Platform.isDesktopApp;
  private clientId = desktopId;
  private login?:Login;
  private config:Config;
  private client?:Client;
  private vault:VaultNotes;
  private verifier = '';
  private authUrl = '';
  private choices:Calendar[] = [];
  private preview?:Awaited<ReturnType<typeof changes>>;
  private running = false;
  private pending = false;
  private pendingPull = false;
  private stopped = false;
  private poll = 0;
  private push = 0;
  private retry = 0;
  /** The pending retry must pull, even if only pushes failed or succeeded since. */
  private retryPull = false;
  private failures = 0;
  private error = '';
  /** User's open/closed choice for the sync settings section; undefined follows the default. */
  private expanded?:boolean;
  private refresh?:()=>void;
  private get app() { return this.store.app; }

  constructor(private store:DaylightStore, plugin:Plugin,
    private secrets:{get(key:string):string|null; set(key:string,value:string):void}) {
    this.vault = new VaultNotes(store);
    const data = this.app.loadLocalStorage(storage) as Config|null;
    if (this.desktop && !desktopId) {
      const saved:unknown = this.app.loadLocalStorage(idKey);
      if (typeof saved === 'string' && validId(saved)) this.clientId = saved;
    }
    const provider = this.desktop ? 'desktop:'+this.clientId : origin;
    this.config = data ?? defaults();
    if (!this.desktop && !origin) return;
    // Preserve note mappings on provider changes, but never pass a desktop token to a broker.
    if (data?.origin !== provider) this.config.enabled = false;
    const session = this.secrets.get(this.desktop ? refreshKey : secret);
    if (session && data?.origin === provider && data.account && data.calendar) {
      if (this.desktop && this.clientId) this.client = new Client(this.desktopApp(),send,session,this.rotate);
      else if (!this.desktop) this.client = new Client(origin,send,session);
      this.client?.bind(data.account,data.calendar);
    }
    if (!this.desktop) plugin.registerObsidianProtocolHandler('daylight-google',({ticket})=>{
      if (this.verifier && ticket) void this.action(()=>this.claim(ticket));
    });
    const stop = store.subscribe(()=>this.queuePush());
    plugin.registerDomEvent(host.document,'visibilitychange',()=>{
      if (!host.document.hidden && this.config.minutes) void this.run(true);
    });
    plugin.registerDomEvent(host,'online',()=>{void this.run(!!this.config.minutes);});
    plugin.register(()=>{
      this.stopped = true;
      stop();
      this.cancelTimers();
      this.client?.stop();
      this.login?.cancel();
      this.verifier = '';
    });
  }
  start() { if (this.enabled()) void this.run(!!this.config.minutes); }
  private enabled() { return !this.stopped && this.config.enabled && !!this.client; }
  private save() { if (!this.stopped) this.app.saveLocalStorage(storage,this.config); }
  private cancelTimers() {
    host.clearTimeout(this.poll);
    host.clearTimeout(this.push);
    this.clearRetry();
  }
  private clearRetry() {
    host.clearTimeout(this.retry);
    this.retryPull = false;
  }
  private schedule() {
    host.clearTimeout(this.poll);
    if (this.enabled() && this.config.minutes)
      this.poll = host.setTimeout(()=>{void this.run(true);}, this.config.minutes*60000*(0.95+Math.random()*0.1));
  }
  private queuePush() {
    if (!this.enabled()) return;
    host.clearTimeout(this.push);
    this.push = host.setTimeout(()=>{void this.run(false);},600);
  }
  private report(error:unknown) {
    if (error instanceof AccountMismatch) {
      this.cancelTimers();
      this.config.enabled = false;
      this.preview = undefined;
      this.save();
      this.error = label('Sync paused. Reconnect to the original Google account and check calendar ownership.',
        '同期を停止しました。元のGoogleアカウントで再接続し、カレンダーの所有権をご確認ください。');
      if (!this.stopped) new Notice(this.error);
      return;
    }
    if (error instanceof OAuthError) {
      if (error.reason==='cancelled') return;
      this.error = {
        timeout:label('Sign-in timed out. Try again.','認証がタイムアウトしました。もう一度お試しください。'),
        denied:label('Google access was denied.','Googleのアクセスが許可されませんでした。'),
        listener:label('Could not open a local port.','端末内の認証用ポートを開けませんでした。'),
        permissions:label('Grant Calendar and Tasks access to connect.','カレンダーとタスクの両方の権限を許可してください。'),
        missing:label('No refresh token received. Reconnect.','更新トークンを取得できませんでした。再接続してください。'),
        client:label('Google rejected the Desktop OAuth client. Check the client ID and, if Google requires it, the Desktop client secret.','Googleがデスクトップ用クライアントを拒否しました。クライアントIDと、必要な場合はデスクトップ用クライアントシークレットをご確認ください。'),
      }[error.reason];
      if (!this.stopped) new Notice(this.error);
      return;
    }
    const reason = error instanceof HttpError ? error.reason : '';
    this.error = /^(accessNotConfigured|SERVICE_DISABLED)$/.test(reason)
      ? label('Google Calendar API or Google Tasks API is not enabled in Google Cloud.','Google CloudでGoogle Calendar APIまたはGoogle Tasks APIが有効になっていません。')
      : /^(insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|PERMISSION_DENIED)$/.test(reason)
        ? label('Grant Calendar and Tasks access to connect.','カレンダーとタスクの両方の権限を許可してください。')
        : error instanceof HttpError && error.status === 401
          ? label('Authorization expired. Reconnect to Google.','認証が失効しました。再接続してください。')
          : label('Google sync failed. Check your connection and permissions.','Google連携に失敗しました。接続と権限をご確認ください。');
    if (error instanceof HttpError) this.error += ' ('+[error.status,reason].filter(Boolean).join(' ')+')';
    else if (error instanceof Error && error.name !== 'Error') this.error += ' ('+error.name+')';
    if (!this.stopped && this.failures < 2) new Notice(this.error);
  }
  private async action(fn:()=>Promise<void>, redraw=true) {
    if (this.stopped) return;
    if (this.running) {
      new Notice(label('Sync in progress. Please retry shortly.','同期中です。完了後にもう一度お試しください。'));
      return;
    }
    this.running = true;
    this.error = '';
    try { await fn(); } catch (error) { this.report(error); }
    finally {
      this.running = false;
      if (!this.stopped && (redraw || this.error)) this.refresh?.();
      if (this.pending) {
        const pull = this.pendingPull;
        this.pending = this.pendingPull = false;
        void this.run(pull);
      }
    }
  }
  private async run(pull:boolean) {
    if (!this.enabled() || !this.client) return;
    if (this.running) { this.pending = true; this.pendingPull ||= pull; return; }
    const api = this.client;
    const before = this.config.last;
    const issues = this.issues();
    await this.action(async ()=>{
      try {
        const engine = new Sync(api,this.vault,this.config,()=>this.save(),()=>this.enabled() && api===this.client,link=>this.failedDelete(link));
        await engine.run(pull,this.preview);
        this.preview = undefined;
        // A successful push says nothing about a failed pull. Keep its retry, or polling would never resume.
        if (pull || !this.retryPull) {
          this.failures = 0;
          this.clearRetry();
        }
        if (pull) this.schedule();
      } catch (error) {
        this.preview = undefined;
        this.failures++;
        const retryPull = pull || this.retryPull;
        this.clearRetry();
        if (!(error instanceof AccountMismatch) && !(error instanceof HttpError && error.status===401) && !this.stopped) {
          const delay = Math.min(300000,5000*2**Math.min(this.failures-1,6))+Math.random()*1000;
          this.retryPull = retryPull;
          this.retry = host.setTimeout(()=>{void this.run(retryPull);},delay);
        }
        throw error;
      }
    },pull);
    if (!pull && (before !== this.config.last || issues !== this.issues())) this.refresh?.();
  }
  private issues() {
    return [...Object.values(this.config.links).filter(link=>link.conflict || link.sending).map(link=>link.label),
      ...Object.values(this.config.skipped ?? {}),...Object.values(this.config.skippedTasks ?? {})].join(' · ');
  }
  hide() { this.refresh = undefined; }
  private desktopApp() {
    // Google requires the Desktop client's secret for most Desktop clients, bundled ID or not.
    return {id:this.clientId,clientSecret:bundledSecret || this.secrets.get(clientSecretKey) || undefined};
  }
  private rotate = (token:string)=>this.secrets.set(refreshKey,token);
  private async connectDesktop() {
    if (!Platform.isDesktopApp) return;
    if (!validId(this.clientId)) throw new OAuthError('client');
    const app = this.desktopApp();
    const http = require('node:http') as typeof import('node:http');
    this.login = signIn(app,send,url=>{
      this.authUrl = url;
      this.refresh?.();
      // Use the system browser even if Obsidian's embedded Web Viewer is enabled.
      const electron = require('electron') as {shell:{openExternal(url:string):Promise<void>}};
      void electron.shell.openExternal(url).catch(()=>{
        if (this.login) new Notice(label('Use Copy link to open Google in your browser.','リンクをコピーしてブラウザで開いてください。'));
      });
    },http,host);
    try {
      const token = await this.login.result;
      if (this.stopped || !token.refresh) return;
      const api = new Client(app,send,token.refresh,this.rotate,token);
      await this.attach(api,token.refresh);
    } finally {
      this.authUrl = '';
      this.login = undefined;
    }
  }
  private async connect() {
    if (this.desktop) return this.connectDesktop();
    this.verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(this.verifier))));
    this.authUrl = origin+'/start?challenge='+challenge;
    host.open(this.authUrl,'_blank','noopener');
  }
  private async claim(ticket:string) {
    if (!this.verifier || !/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw new HttpError(400);
    const {session} = await new Client(origin,send,'').broker('claim',{ticket,verifier:this.verifier});
    this.verifier = '';
    if (typeof session !== 'string' || this.stopped) throw new HttpError(401);
    await this.attach(new Client(origin,send,session),session);
  }
  private async attach(api:Client,session:string) {
    const options = await calendars(api);
    const account = options.find(item=>item.primary)?.id;
    if (!account || this.stopped) throw new HttpError(403);
    if (this.config.account && this.config.account !== account) {
      this.error = label('Signed in with a different Google account. Reconnect with '+this.config.account+'.',
        '別のGoogleアカウントで認証されました。'+this.config.account+' で再接続してください。');
      new Notice(this.error);
      return;
    }
    const selected = this.config.calendar || account;
    if (!options.some(item=>item.id===selected)) throw new AccountMismatch();
    api.bind(account,selected);
    this.preview = undefined;
    this.config.origin = this.desktop ? 'desktop:'+this.clientId : origin;
    this.config.account = account;
    this.config.calendar = selected;
    this.save();
    this.secrets.set(this.desktop ? refreshKey : secret,session);
    this.client?.stop();
    this.client = api;
    this.choices = options;
    if (this.config.enabled) {
      this.schedule();
      this.pending = true;
      this.pendingPull = !!this.config.minutes;
    }
  }
  private async disconnect() {
    this.cancelTimers();
    const api = this.client;
    this.client = undefined;
    this.verifier = '';
    this.preview = undefined;
    api?.stop();
    this.secrets.set(this.desktop ? refreshKey : secret,'');
    this.config.enabled = false;
    // Never run a deletion queued before disconnecting after a later reconnect. Keep the Google item instead.
    for (const link of Object.values(this.config.links)) if (link.deleting) { link.deleting = false; link.removed = true; }
    this.choices = [];
    this.save();
    try { await api?.revoke(); }
    catch { new Notice(label('Disconnected locally. Revoke access in your Google Account.','端末の接続を解除しました。Googleアカウントでもアクセスを取り消してください。')); }
  }

  private async enroll(file:TFile,kind:Kind) {
    if (!this.enabled()) return;
    const id = await this.vault.enroll(file,kind);
    if (this.config.links[id]) return;
    this.config.links[id] = {kind,label:titleFor(file.basename,kind)};
    this.save();
    this.queuePush();
  }
  // New notes are sent by default while connected; the create dialogs let people opt out per note.
  defaultSync() {
    return this.enabled() ? true : undefined;
  }
  created(file:TFile,kind:Kind) {
    void this.enroll(file,kind).catch(error=>this.report(error));
  }
  private deletion(path:string) {
    if (!this.enabled()) return undefined;
    const id = this.vault.id(path), link = id ? this.config.links[id] : undefined;
    const shared = !!id && this.store.storage.markdownFiles().some(file=>file.path !== path && this.vault.id(file.path) === id);
    const plan = deletionPlan(link,shared);
    return plan && link ? {id,link,plan} : undefined;
  }
  /** What happens to an edit of this note, for the CLI to report. */
  syncState(path:string) {
    if (!this.enabled()) return 'not connected' as const;
    const id = this.vault.id(path), link = id ? this.config.links[id] : undefined;
    if (!link || link.removed || link.readonly) return 'not synced' as const;
    return link.conflict ? 'conflict' as const : 'queued' as const;
  }
  canDelete(path:string) { return this.deletion(path)?.plan === 'delete'; }
  /**
   * Call before trashing a note. Run done() after the note is trashed, or revert() if trashing fails.
   * The deletion intent is saved first, so it survives a failure after the note is gone.
   */
  markDelete(path:string) {
    const target = this.deletion(path);
    if (!target) return undefined;
    const {id,link,plan} = target;
    if (plan === 'forget') return {done:()=>{ delete this.config.links[id]; this.save(); }, revert:()=>{}};
    if (plan === 'detach') return {done:()=>{ link.removed = true; link.conflict = false; this.save(); }, revert:()=>{}};
    link.deleting = true;
    this.save();
    return {
      done:()=>{ link.deleting = true; this.save(); this.queuePush(); },
      revert:()=>{ link.deleting = false; this.save(); },
    };
  }
  private failedDelete(link:{label:string}) {
    if (this.stopped) return;
    new Notice(label(`Could not delete “${link.label}” in Google. Delete it in Google if you no longer need it.`,
      `「${link.label}」をGoogleで削除できませんでした。不要な場合はGoogle側で削除してください。`));
  }

  /** Connection and sync state shown in settings, so users can tell whether Google is connected. */
  status():{state:'disconnected'|'waiting'|'error'|'connected'|'syncing'; name:string; desc:string} {
    const c = this.config;
    if (this.login || this.verifier) return {state:'waiting',name:label('Waiting for Google sign-in','Googleの認証待ち'),
      desc:label('Finish signing in in your browser. This page updates when it completes.','ブラウザで認証を完了してください。完了するとこの表示が切り替わります。')};
    if (!this.client) return this.error
      ? {state:'error',name:label('Not connected','未接続'),desc:this.error}
      : {state:'disconnected',name:label('Not connected','未接続'),
        desc:label('Press Connect to Google to sign in.','「Connect to Google」を押して接続してください。')};
    const calendar = this.choices.find(item=>item.id===c.calendar)?.summary || c.calendar;
    const who = label('Connected as ','接続中のアカウント: ')+c.account;
    if (this.error) return {state:'error',name:label('Connected · sync error','接続済み・同期エラー'),desc:who+' · '+this.error};
    if (!c.enabled) return {state:'connected',name:label('Connected · sync not started','接続済み・同期は未開始'),
      desc:who+' · '+label('Choose a calendar, press Preview, then Start sync.','カレンダーを選び「プレビュー」→「同期を開始」を押してください。')};
    const last = c.last ? label('Last synced ','最終同期: ')+new Date(c.last).toLocaleString() : label('Not synced yet','まだ同期していません');
    return {state:'syncing',name:label('Connected · syncing','接続済み・同期中'),
      desc:who+' · '+label('Calendar: ','カレンダー: ')+calendar+' · '+last};
  }
  render(setting:Setting, refresh:()=>void) {
    this.refresh = refresh;
    const c = this.config;
    const button = (s:Setting, text:string, run:()=>void) =>
      s.addButton(b=>b.setButtonText(text).onClick(run));
    if (!this.desktop && !origin) {
      setting.setDesc(label('Connect from Obsidian on desktop. This mobile build has no sign-in service.','デスクトップ版Obsidianから接続してください。このモバイル版には認証サービスが設定されていません。'));
      return;
    }
    // Obsidian 1.13+ renders only this row's own element, so nest sub-settings inside it
    // instead of appending siblings to a parent that may be discarded.
    setting.settingEl.addClass('daylight-google-setting');
    setting.settingEl.querySelector(':scope > .daylight-google-rows')?.remove();
    const box = setting.settingEl.createDiv({cls:'daylight-google-rows'});
    let target:HTMLElement = box;
    const row = (name:string,desc='')=>new Setting(target).setName(name).setDesc(desc);
    const status = this.status();
    const badge = row(status.name,status.desc);
    badge.settingEl.addClass?.('daylight-google-status','is-'+status.state);
    setting.setDesc(t("予定とタスクを同期します。編集可能な予定の説明欄にDaylight IDを追記します。接続はVaultごとに1台で行ってください。"));
    if (this.login) {
      button(setting,label('Cancel','キャンセル'),()=>this.login?.cancel());
      button(setting,label('Copy link','リンクをコピー'),()=>{
        void host.navigator.clipboard.writeText(this.authUrl).catch(()=>new Notice(label('Unable to copy link.','リンクをコピーできませんでした。')));
      });
      return;
    }
    if (this.desktop && !desktopId && !this.client) {
      const setup = row(label('Desktop OAuth client ID','デスクトップ用OAuthクライアントID'),
        label('This build has no bundled ID. Use a Desktop app client from Google Cloud.','このビルドにはIDが未登録です。Google Cloudの「デスクトップ アプリ」用のIDを使用します。'));
      let lastValid = validId(this.clientId) ? this.clientId : '';
      setup.addText(text=>text.setPlaceholder('…apps.googleusercontent.com').setValue(this.clientId).onChange(value=>{
        this.clientId = value.trim();
        if (!validId(this.clientId)) { this.app.saveLocalStorage(idKey,null); return; }
        this.app.saveLocalStorage(idKey,this.clientId);
        // A secret belongs to one client: drop it only when switching to a different client, not on re-paste.
        if (lastValid && lastValid !== this.clientId) this.secrets.set(clientSecretKey,'');
        lastValid = this.clientId;
      }));
    }
    if (this.desktop && !bundledSecret && !this.client) {
      const credentials = row(label('Desktop client secret','デスクトップ用クライアントシークレット'),
        label('Google requires it for most Desktop app clients. Saved in Obsidian SecretStorage, not in the vault. Never enter a Web client secret.',
          'デスクトップ アプリ用のクライアントでは、ほとんどの場合Googleが要求します。Vaultではなく、ObsidianのSecretStorageに保存されます。ウェブ用のシークレットは入力しないでください。'));
      credentials.addText(text=>{
        text.inputEl.type='password';
        text.inputEl.autocomplete='off';
        text.setPlaceholder(this.secrets.get(clientSecretKey) ? '••••••••' : '')
          .onChange(value=>this.secrets.set(clientSecretKey,value.trim()));
      });
    }
    if (!this.client) {
      button(setting,'Connect to Google',()=>{void this.action(()=>this.connect());});
    } else {
      button(setting,label('Reconnect','再接続'),()=>{void this.action(()=>this.connect());});
      button(setting,label('Disconnect','接続解除'),()=>{void this.action(()=>this.disconnect());});
    }
    if (this.verifier) {
      const browser = row(label('Open in a browser','外部ブラウザで開く'),label('If the sign-in page did not open, copy the link to your browser.','認証画面が開かない場合はリンクをコピーしてブラウザで開いてください。'));
      button(browser,label('Copy link','リンクをコピー'),()=>{
        void host.navigator.clipboard.writeText(this.authUrl).catch(()=>new Notice(label('Unable to copy link.','リンクをコピーできませんでした。')));
      });
      let code = '';
      const fallback = row(label('Return code','接続コード'),label('Only if the browser did not return to this vault.','ブラウザからこのVaultに戻れない場合のみ入力します。'));
      fallback.addText(t=>t.onChange(value=>{ code=value.trim(); }));
      button(fallback,label('Finish','接続を完了'),()=>{void this.action(()=>this.claim(code));});
    }
    if (!this.client) return;
    const api = this.client;
    // Collapsible: open while setup or a conflict needs the user, otherwise closed unless they opened it.
    const details = box.createEl('details',{cls:'daylight-google-details'});
    details.open = this.expanded ?? (!c.enabled || !!this.issues());
    details.createEl('summary',{text:label('Sync settings','同期の設定')});
    details.addEventListener('toggle',()=>{ this.expanded = details.open; });
    target = details;
    if (!c.enabled) {
      const choose = row(label('Calendar','カレンダー'),label('Past 30 days and next 180 days. Existing local notes stay private.','過去30日から今後180日まで。既存のローカルノートは送信しません。'));
      if (!this.choices.length || Object.keys(c.links).length) choose.setDesc(c.calendar);
      else choose.addDropdown(d=>{
        for (const item of this.choices) d.addOption(item.id,item.summary);
        d.setValue(c.calendar).onChange(value=>{
          if (this.running || c.enabled || !this.choices.some(item=>item.id===value)) {
            d.setValue(c.calendar);
            return;
          }
          api.bind(c.account,value);
          c.calendar=value;
          this.preview=undefined;
          this.save();
          refresh();
        });
      });
      button(choose,label('Preview','プレビュー'),()=>{void this.action(async ()=>{
        this.preview = await changes(api,eventPath(c.calendar),undefined,Date.now());
      });});
      if (this.preview) button(row(label('Events in range','期間内の予定')+' · '+this.preview.rows.length),
        label('Start sync','同期を開始'),()=>{c.enabled=true;this.save();void this.run(true);});
    } else {
      const frequency = row(label('Receive changes','変更の取得間隔'),c.calendar);
      frequency.addDropdown(d=>{
        for (const minutes of [5,10,15,30,60,0]) d.addOption(String(minutes),minutes ? minutes+label(' minutes','分') : label('Manual','手動'));
        d.setValue(String(c.minutes)).onChange(v=>{ c.minutes=Number(v);this.save();this.schedule(); });
      });
      button(frequency,label('Sync now','今すぐ同期'),()=>{void this.run(true);});
      let selected = '';
      const existing = row(label('Send one existing note','既存ノートを個別に送信'));
      existing.addDropdown(d=>{
        d.addOption('','—');
        for (const item of this.store.items()) if (item.kind !== 'project' && !c.links[this.vault.id(item.path)]) d.addOption(item.path,item.path);
        d.onChange(value=>{selected=value;});
      });
      button(existing,label('Send','送信'),()=>{
        const file = this.app.vault.getAbstractFileByPath(selected);
        const kind = this.store.storage.kind(selected);
        if (file instanceof TFile && (kind==='task'||kind==='event')) void this.action(()=>this.enroll(file,kind));
      });
      const issues = this.issues();
      if (issues) row(label('Review changes in Google and Daylight','GoogleとDaylightで変更内容を確認'),issues);
      for (const link of Object.values(c.links)) {
        if (!link.conflict || !link.review) continue;
        const review = link.review;
        // The status matters only when a cancelled task was completed in Google.
        const cancelled = 'status' in review.local && review.local.status === 'cancelled';
        const format = (side:Review['google']) => !side ? label('Deleted','削除済み')
          : 'start' in side ? [side.title,side.start,'–',side.end].join(' ')
          : [side.title || label('Untitled','タイトルなし'),side.targetDate ?? label('No date','日付なし'),
            ...(!cancelled ? [] : side.status === 'cancelled' ? [label('Cancelled','中止')] : side.status === 'done' ? [label('Completed','完了')] : []),
          ].join(' · ');
        const compare = row('Daylight · '+format(review.local),'Google · '+format(review.google));
        const resolve = (choice:'local'|'google')=>{
          review.choice = choice;
          void this.run(true);
        };
        const allowed = choices(review,link.readonly);
        if (allowed.google) button(compare,review.google ? label('Keep Google','Googleを優先')
          : link.kind === 'event' ? label('Remove from timeline','タイムラインから外す') : label('Remove from Daylight','Daylightから外す'),()=>resolve('google'));
        if (allowed.local) button(compare,review.google ? label('Keep Daylight','Daylightを優先')
          : label('Create again in Google','Googleに作り直す'),()=>resolve('local'));
      }
    }
    row(label('Properties in notes and descriptions','メモ・説明欄のプロパティ'),
      label('Calendar descriptions may be visible to other people. Changes apply to linked notes.','説明欄は他の人に見える場合があります。変更は連携中のノートにも適用されます。'));
    for (const key of defaults().fields) row(key).addToggle(b=>b.setValue(c.fields.includes(key)).onChange(v=>{
      c.fields = v ? [...c.fields,key] : c.fields.filter(x=>x!==key);
      this.save();
      this.queuePush();
    }));
  }
}
