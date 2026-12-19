import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { broker } from '../scripts/google-auth.mjs';
import { once } from 'node:events';

const random = ()=>randomBytes(32).toString('base64url');
const hash = value=>createHash('sha256').update(value).digest('base64url');

test('OAuth broker binds consent to browser and plugin, exchanges once and revokes',async t=>{
  const grant = random(), clientSecret = random();
  let now = Date.now(), consent, revoked = false;
  const send = async (url,{body})=>{
    if (url.endsWith('revoke')) {
      assert.equal(body.get('token'),grant);
      revoked = true;
      return Response.json({});
    }
    assert.equal(body.get('client_secret'),clientSecret);
    if (body.get('grant_type')==='authorization_code') {
      assert.equal(hash(body.get('code_verifier')),consent.get('code_challenge'));
      return Response.json({refresh_token:grant,access_token:'a',scope:consent.get('scope')});
    }
    assert.equal(body.get('refresh_token'),grant);
    return Response.json({access_token:'b',expires_in:3600});
  };
  const server = broker({origin:'https://example.org',key:random(),clientId:'id',clientSecret,send,now:()=>now});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:'+server.address().port;
  const post = (path,input)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  const verifier = random();
  async function authorize() {
    const start = await fetch(base+'/start?challenge='+hash(verifier),{redirect:'manual'});
    consent = new URL(start.headers.get('location')).searchParams;
    assert.equal(consent.get('redirect_uri'),'https://example.org/callback');
    assert.match(consent.get('scope'),/auth\/tasks/);
    const callback = base+'/callback?code=sample&state='+consent.get('state');
    const headers = {cookie:start.headers.get('set-cookie').split(';')[0]};
    assert.equal((await fetch(callback)).status,403);
    const page = await (await fetch(callback,{headers})).text();
    assert.ok(!page.includes(grant) && !page.includes(clientSecret));
    assert.equal((await fetch(callback,{headers})).status,403);
    return page.match(/ticket=([a-zA-Z0-9_-]+)/)[1];
  }
  const ticket = await authorize();
  assert.equal((await post('/claim',{ticket,verifier:random()})).status,403);
  const {session} = await (await post('/claim',{ticket,verifier})).json();
  assert.ok(session && !session.includes(grant));
  assert.equal((await post('/claim',{ticket,verifier})).status,403);
  assert.equal((await post('/refresh',{session:'bad'})).status,401);
  assert.deepEqual(await (await post('/refresh',{session})).json(),{access:'b',seconds:3600});
  await post('/revoke',{session});
  assert.ok(revoked);
  const stale = await authorize();
  now += 121000;
  assert.equal((await post('/claim',{ticket:stale,verifier})).status,403);
});
