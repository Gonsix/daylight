import type { Server, ServerResponse } from 'node:http';
import { isRecord } from '../value';
import { errorReason, HttpError, type Transport } from './api';

export interface DesktopApp { id:string; clientSecret?:string }
export interface Tokens { access:string; seconds:number; refresh?:string }
export const validId = (id:string) => /^[0-9]+(?:-[a-zA-Z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(id);
const scope = ['calendar.events.owned','calendar.calendarlist.readonly','tasks']
  .map(name=>'https://www.googleapis.com/auth/'+name);
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const form = {'Content-Type':'application/x-www-form-urlencoded'};
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const encode = (bytes:Uint8Array) => btoa(String.fromCharCode(...bytes))
  .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

export class OAuthError extends Error {
  constructor(public reason:'denied'|'timeout'|'cancelled'|'client'|'missing'|'listener'|'permissions') {
    super(reason);
  }
}

async function tokens(app:DesktopApp,send:Transport,params:Record<string,string>):Promise<Tokens> {
  const body = new URLSearchParams({...params,client_id:app.id});
  if (app.clientSecret) body.set('client_secret',app.clientSecret);
  const {status,data} = await send(tokenEndpoint,'POST',form,body.toString());
  if (isRecord(data)) {
    if (data.error === 'invalid_client' || data.error === 'invalid_request' &&
      String(data.error_description).includes('client_secret')) throw new OAuthError('client');
    if (data.error === 'invalid_grant') throw new HttpError(401);
    if (status === 200 && typeof data.access_token === 'string' && data.access_token &&
        typeof data.expires_in === 'number' && data.expires_in > 0) {
      if (params.grant_type === 'authorization_code' &&
          (typeof data.scope !== 'string' || !scope.every(s=>String(data.scope).split(' ').includes(s))))
        throw new OAuthError('permissions');
      return {access:data.access_token,seconds:data.expires_in,
        refresh:typeof data.refresh_token==='string' ? data.refresh_token : undefined};
    }
  }
  throw new HttpError(status,errorReason(data));
}

export const refreshDesktop = (app:DesktopApp,send:Transport,refresh:string) =>
  tokens(app,send,{grant_type:'refresh_token',refresh_token:refresh});
export async function revokeDesktop(send:Transport,refresh:string) {
  const result = await send('https://oauth2.googleapis.com/revoke','POST',form,new URLSearchParams({token:refresh}).toString());
  if (result.status !== 200 && !(result.status === 400 && isRecord(result.data) && result.data.error === 'invalid_token'))
    throw new HttpError(result.status);
}

function page(res:ServerResponse,status:number,message:string) {
  res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
    Connection:'close','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options':'nosniff'});
  res.end(message);
}

export interface Login {
  cancel():void;
  result:Promise<Tokens>;
}

// Only called in the desktop app. Do not resolve Node modules at plugin load on mobile.
export function signIn(app:DesktopApp,send:Transport,open:(url:string)=>void,
  http:typeof import('node:http'), timers:Pick<Window,'setTimeout'|'clearTimeout'>, timeout=300000):Login {
  const verifier = random(), state = random();
  let server:Server|undefined;
  let timer:number|undefined;
  let cancelled = false;
  let finish: (reason:OAuthError)=>void;
  const result = new Promise<Tokens>((resolve,reject)=>{
    finish = reason=>{cancelled = true; reject(reason);};
    let used = false;
    const listener = http.createServer({requestTimeout:10000,headersTimeout:5000},(req,res)=>{
      const address = listener.address();
      if (used || cancelled || !address || typeof address==='string' ||
          req.method!=='GET' || req.headers.host !== '127.0.0.1:'+address.port ||
          !req.url?.startsWith('/?')) return page(res,400,'Invalid request');
      const params = new URLSearchParams(req.url.slice(2));
      if (params.getAll('state').length!==1 || params.get('state')!==state)
        return page(res,403,'Invalid state');
      if (params.has('error')) {
        page(res,403,'Access denied. Return to Daylight.');
        finish(new OAuthError('denied'));
        return;
      }
      const code = params.get('code');
      if (!code || params.getAll('code').length!==1) return page(res,400,'Missing or invalid code');
      used = true;
      page(res,200,'Daylight — Return to Obsidian to check the connection. この画面を閉じてObsidianに戻ってください。');
      listener.close();
      void tokens(app,send,{grant_type:'authorization_code',code,code_verifier:verifier,
        redirect_uri:'http://127.0.0.1:'+address.port}).then(data=>{
        if (!data.refresh) reject(new OAuthError('missing'));
        else resolve(data);
      },reject);
    });
    server = listener;
    listener.on('error',()=>finish(new OAuthError('listener')));
    timer = timers.setTimeout(()=>finish(new OAuthError('timeout')),timeout);
    listener.listen(0,'127.0.0.1',()=>{
      if (cancelled) { listener.close(); return; }
      const address = listener.address();
      if (!address || typeof address==='string') return finish(new OAuthError('listener'));
      void crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)).then(hash=>{
        if (cancelled) return;
        const params = new URLSearchParams({client_id:app.id,redirect_uri:'http://127.0.0.1:'+address.port,
          response_type:'code',scope:scope.join(' '),access_type:'offline',prompt:'consent select_account',
          state,code_challenge_method:'S256',code_challenge:encode(new Uint8Array(hash))});
        open('https://accounts.google.com/o/oauth2/v2/auth?'+params.toString());
      }).catch(reject);
    });
  }).finally(()=>{
    timers.clearTimeout(timer);
    if (server?.listening) server.close();
    server?.closeAllConnections();
  });
  return {cancel:()=>finish(new OAuthError('cancelled')),result};
}
