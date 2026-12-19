/** Single-instance OAuth broker. Serve behind HTTPS. No persistence or request logging. */
import { createServer } from 'node:http';
import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const random = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('base64url');
const valid = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);
const scopes = ['calendar.events.owned', 'calendar.calendarlist.readonly', 'tasks'].map(x => 'https://www.googleapis.com/auth/' + x);
const tokenUrl = 'https://oauth2.googleapis.com/token';

export function broker({origin, clientId, clientSecret, key, send = fetch, now = Date.now}) {
  const base = new URL(origin);
  const secret = Buffer.from(key, 'base64');
  if (base.origin !== origin || (base.protocol !== 'https:' && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
      || !clientId || !clientSecret || secret.length !== 32) throw Error('Invalid broker configuration');
  const callback = origin + '/callback';
  const pending = new Map();
  const tickets = new Map();
  const aad = Buffer.from(origin + ':' + clientId);

  function seal(token) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, iv);
    cipher.setAAD(aad);
    return Buffer.concat([iv, cipher.update(token), cipher.final(), cipher.getAuthTag()]).toString('base64url');
  }
  function open(handle) {
    const data = Buffer.from(handle, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', secret, data.subarray(0, 12));
    decipher.setAAD(aad);
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString();
  }
  async function exchange(params) {
    const response = await send(tokenUrl, {method:'POST', signal:AbortSignal.timeout(15000),
      body:new URLSearchParams({client_id:clientId, client_secret:clientSecret, ...params})});
    const data = await response.json();
    if (!response.ok || !data.access_token) {
      if (data.error === 'invalid_grant') return null;
      throw Error('Token request failed');
    }
    return data;
  }

  return createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    const reply = (status, data = {}) => {
      res.writeHead(status, {'Content-Type':'application/json'});
      res.end(JSON.stringify(data));
    };
    try {
      for (const map of [pending,tickets]) for (const [id,row] of map) if (row.until <= now()) map.delete(id);
      const url = new URL(req.url, origin);
      const query = url.searchParams;
      if (req.method === 'GET' && url.pathname === '/start') {
        const challenge = query.get('challenge');
        if (!valid(challenge)) return reply(400);
        if (pending.size + tickets.size >= 2048) return reply(429);
        const state = random(), verifier = random(), cookie = random();
        pending.set(state,{challenge, verifier, cookie, until:now()+600000});
        const params = new URLSearchParams({client_id:clientId, redirect_uri:callback, response_type:'code',
          scope:scopes.join(' '), access_type:'offline', prompt:'consent select_account',
          state, code_challenge:hash(verifier), code_challenge_method:'S256'});
        res.writeHead(302,{'Set-Cookie':'daylight='+cookie+'; HttpOnly; SameSite=Lax; Path=/callback; Max-Age=600'+(base.protocol==='https:'?'; Secure':''),
          Location:'https://accounts.google.com/o/oauth2/v2/auth?'+params});
        return res.end();
      }
      if (req.method === 'GET' && url.pathname === '/callback') {
        const state = query.get('state'), flow = pending.get(state);
        if (!flow || !req.headers.cookie?.split(/;\s*/).includes('daylight='+flow.cookie)) return reply(403);
        pending.delete(state);
        if (!query.get('code')) return reply(400,{error:'Access denied. Return to Daylight to retry.'});
        const data = await exchange({grant_type:'authorization_code', code:query.get('code'),
          code_verifier:flow.verifier, redirect_uri:callback});
        if (!data?.refresh_token || !scopes.every(scope => data.scope?.split(' ').includes(scope)))
          return reply(403,{error:'Grant all requested permissions and reconnect in Daylight.'});
        const ticket = random();
        tickets.set(ticket,{challenge:flow.challenge, session:seal(data.refresh_token), until:now()+120000});
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end('<!doctype html><meta name="viewport" content="width=device-width"><title>Daylight</title><h1>Daylight</h1><p><a href="obsidian://daylight-google?ticket='+ticket+'">Return to Obsidian / Obsidian に戻る</a></p><p>Only use this code in the Daylight window where you started. Expires in 2 minutes.</p><code>'+ticket+'</code>');
      }
      if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(404);
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8192) return reply(413);
      }
      let input;
      try { input = JSON.parse(body); } catch { return reply(400); }
      if (url.pathname === '/claim') {
        const ticket = tickets.get(input?.ticket);
        if (!ticket || !valid(input.verifier) || hash(input.verifier) !== ticket.challenge) return reply(403);
        tickets.delete(input.ticket);
        return reply(200,{session:ticket.session});
      }
      let refresh;
      try { refresh = open(input.session); } catch { return reply(401); }
      if (url.pathname === '/refresh') {
        const data = await exchange({grant_type:'refresh_token',refresh_token:refresh});
        return data ? reply(200,{access:data.access_token, seconds:data.expires_in}) : reply(401);
      }
      if (url.pathname === '/revoke') {
        const response = await send('https://oauth2.googleapis.com/revoke',{method:'POST',
          signal:AbortSignal.timeout(15000),body:new URLSearchParams({token:refresh})});
        return reply(response.ok || response.status===400 ? 200 : 502);
      }
      return reply(404);
    } catch { return reply(502); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  broker({origin:env.DAYLIGHT_AUTH_ORIGIN, clientId:env.GOOGLE_CLIENT_ID,
    clientSecret:env.GOOGLE_CLIENT_SECRET, key:env.DAYLIGHT_SESSION_KEY})
    .listen(Number(env.PORT || 8787),'127.0.0.1');
}
