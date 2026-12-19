import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as http from 'node:http';
import {AccountMismatch, Client, errorReason, eventPath, HttpError, taskPath, type Transport} from '../src/google/api';
import {signIn, OAuthError, validId, refreshDesktop} from '../src/google/desktop';

const app = {id:'123-test.apps.googleusercontent.com'};
const timers = {setTimeout,clearTimeout} as unknown as Window;
const hash = (s:string) => createHash('sha256').update(s).digest('base64url');
const start = (transport:Transport, timeout?:number)=>{
  let opened!:(url:URL)=>void;
  const browser = new Promise<URL>(resolve=>{opened=resolve;});
  const login = signIn(app,transport,url=>opened(new URL(url)),http,timers,timeout);
  return {browser,login};
};

test('desktop OAuth binds IPv4 loopback, checks state, and uses S256 and an exact redirect',async t=>{
  let sent = 0;
  const {login,browser} = start(async (url,method,headers,body)=>{
    sent++;
    const params = new URLSearchParams(body);
    assert.equal(url,'https://oauth2.googleapis.com/token');
    assert.equal(method,'POST');
    assert.equal(headers['Content-Type'],'application/x-www-form-urlencoded');
    assert.equal(params.get('client_id'),app.id);
    assert.equal(params.get('code'),'sample /=');
    assert.equal(params.has('client_secret'),false);
    assert.equal(params.get('grant_type'),'authorization_code');
    assert.equal(params.get('redirect_uri'),redirect);
    assert.equal(hash(params.get('code_verifier')!),q.get('code_challenge'));
    return {status:200,data:{access_token:'access',refresh_token:'refresh',expires_in:3600,scope:q.get('scope')}};
  });
  t.after(()=>login.cancel());
  const url = await browser;
  assert.equal(url.origin,'https://accounts.google.com');
  const q = url.searchParams;
  const redirect = q.get('redirect_uri')!;
  assert.match(redirect,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(q.get('code_challenge_method'),'S256');
  assert.equal(q.get('access_type'),'offline');
  assert.ok(!q.has('code_verifier'));
  assert.equal(q.get('state')!.length,43);
  const state = q.get('state');
  for (const [path,status] of [['/other?code=bad',400],['/?code=bad&state=invalid',403],
    ['/?state='+state+'&state=bad&code=bad',403],['/?state='+state+'&code=x&code=y',400]] as const) {
    const response=await fetch(redirect+path);
    assert.equal(response.status,status);
    await response.text();
  }
  assert.equal(sent,0);
  const page = await fetch(redirect+'/?code=sample%20%2F%3D&state='+state);
  assert.equal(page.status,200);
  assert.doesNotMatch(await page.text(),/sample|access|refresh/);
  assert.equal((await login.result).refresh,'refresh');
  await assert.rejects(fetch(redirect+'/?code=retry&state='+state));
  assert.equal(sent,1);
});

test('two concurrent attempts are isolated and cancelled, expired and denied logins close the port',async ()=>{
  const fail:Transport = async ()=>{throw Error('must not exchange');};
  const a=start(fail),b=start(fail);
  const [first,second]=await Promise.all([a.browser,b.browser]);
  const redir = first.searchParams.get('redirect_uri');
  assert.notEqual(redir,second.searchParams.get('redirect_uri'));
  assert.notEqual(first.searchParams.get('code_challenge'),second.searchParams.get('code_challenge'));
  const wrong = await fetch(redir+'/?state='+second.searchParams.get('state')+'&code=wrong');
  assert.equal(wrong.status,403);
  await wrong.text();
  const denied=assert.rejects(a.login.result,{reason:'denied'});
  await fetch(redir+'/?state='+first.searchParams.get('state')+'&error=access_denied');
  await denied;
  b.login.cancel();
  await assert.rejects(b.login.result,{reason:'cancelled'});
  await assert.rejects(fetch(second.searchParams.get('redirect_uri')!));
  const exp=start(fail,100);
  await assert.rejects(exp.login.result,{reason:'timeout'});
  await assert.rejects(fetch((await exp.browser).searchParams.get('redirect_uri')!));
});

test('partial consent and missing offline access fail closed',async ()=>{
  for(const reason of ['permissions','missing']){
    const {login,browser}=start(async()=>({status:200,data:{access_token:'a',expires_in:3600,
      scope:reason==='missing' ? params.get('scope') : 'https://www.googleapis.com/auth/tasks'}}));
    const params=(await browser).searchParams;
    const rejected=assert.rejects(login.result,{reason});
    await fetch(params.get('redirect_uri')+'/?code=ok&state='+params.get('state'));
    await rejected;
  }
});

test('Google token refresh, rotation and revocation never go to the broker or Calendar',async ()=>{
  const urls:string[]=[];
  let saved='';
  const api = new Client({...app,clientSecret:'test-only'},async(url,method,headers,raw)=>{
    urls.push(url);
    const body = new URLSearchParams(raw);
    if(url==='https://oauth2.googleapis.com/token'){
      assert.equal(body.get('refresh_token'),'initial');
      assert.equal(body.get('client_secret'),'test-only');
      return {status:200,data:{access_token:'access',expires_in:3600,refresh_token:'rotated'}};
    }
    if(url==='https://oauth2.googleapis.com/revoke'){
      assert.equal(body.get('token'),'rotated');
      return {status:200,data:{}};
    }
    assert.equal(headers.Authorization,'Bearer access');
    assert.equal(raw,undefined);
    if(url.includes('calendarList')) return {status:200,data:{items:[{id:'me',primary:true,accessRole:'owner'}]}};
    return {status:200,data:{}};
  },'initial',token=>{saved=token;});
  api.bind('me','me');
  await api.call(eventPath('me'));
  await api.call(taskPath);
  assert.equal(saved,'rotated');
  api.stop();
  await api.revoke();
  assert.deepEqual(urls.map(url=>url.split('?')[0]),['https://oauth2.googleapis.com/token',
    'https://www.googleapis.com/calendar/v3/users/me/calendarList',
    'https://www.googleapis.com/'+eventPath('me'),
    'https://tasks.googleapis.com/'+taskPath,'https://oauth2.googleapis.com/revoke']);
  await assert.rejects(refreshDesktop(app,async()=>({status:400,data:{error:'invalid_grant'}}),'invalid'),HttpError);
  await assert.rejects(refreshDesktop(app,async()=>({status:400,data:{error:'invalid_client'}}),'invalid'),OAuthError);
  assert.ok(validId(app.id));
  assert.ok(!validId('https://example.org'));
});

test('restored credentials cannot access a different account, an unowned calendar or another list',async ()=>{
  const dataRequests:string[]=[];
  let account='other',role='owner';
  const api=new Client(app,async url=>{
    if(url.endsWith('/token')) return {status:200,data:{access_token:'access',expires_in:3600}};
    if(url.includes('/calendarList?')) return {status:200,data:{items:[
      {primary:true,id:account,accessRole:'owner'},{id:'selected',accessRole:role},
    ]}};
    dataRequests.push(url);
    return {status:200,data:{}};
  },'local-refresh');
  const path=eventPath('selected');
  await assert.rejects(api.call(path),HttpError);
  api.bind('original','selected');
  await assert.rejects(api.call(path),AccountMismatch);
  await assert.rejects(api.call(taskPath,'POST',{title:'private'}),AccountMismatch);
  account='original';
  role='reader';
  await assert.rejects(api.call(path),AccountMismatch);
  role='owner';
  await api.call(path+'?singleEvents=true');
  await assert.rejects(api.call(eventPath('original')+'/event','DELETE'),HttpError);
  await assert.rejects(api.call('tasks/v1/lists/other/tasks'),HttpError);
  await assert.rejects(api.call(path+'/..'),HttpError);
  assert.deepEqual(dataRequests,['https://www.googleapis.com/'+path+'?singleEvents=true']);
});

test('a replacement access token must pass the account check before a write is retried',async ()=>{
  let generation=0, writes=0;
  const api=new Client(app,async url=>{
    if(url.endsWith('/token')) return {status:200,data:{access_token:String(++generation),expires_in:3600}};
    if(url.includes('/calendarList?')) return {status:200,data:{items:[
      {primary:true,id:generation===1?'original':'other',accessRole:'owner'},
    ]}};
    writes++;
    return {status:401,data:{}};
  },'local-refresh');
  api.bind('original','original');
  await assert.rejects(api.call(taskPath,'POST',{title:'private'}),AccountMismatch);
  assert.equal(writes,1);
  assert.equal(generation,2);
});

test('Google error codes are kept for settings, free text and odd values are dropped',async ()=>{
  assert.equal(errorReason({error:'unauthorized_client',error_description:'Private text'}),'unauthorized_client');
  assert.equal(errorReason({error:{code:403,status:'PERMISSION_DENIED',errors:[{reason:'accessNotConfigured',message:'x'}]}}),'accessNotConfigured');
  assert.equal(errorReason({error:{code:403,status:'SERVICE_DISABLED'}}),'SERVICE_DISABLED');
  assert.equal(errorReason({error:'has spaces <b>'}),'');
  assert.equal(errorReason('text'),'');
  const api=new Client(app,async url=>url.endsWith('/token')
    ? {status:400,data:{error:'unauthorized_client'}}
    : {status:200,data:{}},'local-refresh');
  await assert.rejects(api.call(eventPath('selected')),(error:unknown)=>
    error instanceof HttpError && error.status===400 && error.reason==='unauthorized_client');
  const listed=new Client(app,async url=>url.endsWith('/token')
    ? {status:200,data:{access_token:'access',expires_in:3600}}
    : {status:403,data:{error:{errors:[{reason:'accessNotConfigured'}]}}},'local-refresh');
  await assert.rejects(listed.call('calendar/v3/users/me/calendarList'),(error:unknown)=>
    error instanceof HttpError && error.status===403 && error.reason==='accessNotConfigured');
});
