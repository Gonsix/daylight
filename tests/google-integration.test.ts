import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {createHash} from 'node:crypto';
import * as http from 'node:http';
import * as i18n from '../src/i18n';

class File {
  extension = 'md';
  constructor(public path:string,public text:string) {}
  get basename() {return this.path.split('/').at(-1)!.slice(0,-3);}
  get fm() {return JSON.parse(this.text.split('\n')[1]);}
}
class Setting {
  constructor(public container?:unknown) {}
  settingEl = {classes:[] as string[],addClass(...names:string[]){this.classes.push(...names);},
    querySelector:()=>null,createDiv:()=>({nested:true,createEl:()=>(details={nested:true,open:false,createEl:()=>({}),addEventListener(){}} as any)})};
  buttons:Record<string,()=>void> = {};
  setName(name:string) {settings.set(name,this);return this;}
  setDesc(desc:string) {return this;}
  addButton(fn:(button:any)=>void) {
    let key = '';
    const btn = {setButtonText(text:string){key=text;return btn;},onClick:(f:()=>void)=>{this.buttons[key]=f;}};
    fn(btn);return this;
  }
  addToggle(){return this;}
  input?: (value:string)=>void;
  addText(fn:(text:any)=>void){
    const field={inputEl:{},setPlaceholder:()=>field,setValue:()=>field,onChange:(cb:(value:string)=>void)=>{this.input=cb;}};
    fn(field);
    return this;
  }
  addDropdown(){return this;}
}
const settings = new Map<string,Setting>();
let details:{open:boolean;nested?:boolean}|undefined;
for (const mode of ['desktop','bundled-id-only','personal','desktop-with-mobile-origin','broker']) test(mode+' login, preview, import, edits and disconnect',async t=>{
  const desktop = mode !== 'broker';
  const personal = mode === 'personal' || mode === 'desktop-with-mobile-origin';
  settings.clear();
  const out = await build({entryPoints:['src/google/controller.ts'],bundle:true,write:false,platform:'browser',format:'cjs',
    external:['obsidian','../i18n','./i18n','node:http','electron'],define:mode==='personal'?undefined:{DAYLIGHT_AUTH_ORIGIN:JSON.stringify('https://auth.example.org'),
      DAYLIGHT_GOOGLE_CLIENT_ID:JSON.stringify(personal?'':'123-tests.apps.googleusercontent.com'),
      DAYLIGHT_GOOGLE_CLIENT_SECRET:JSON.stringify(mode==='desktop'?'bundled-desktop-value':'')}});
  const local=new Map<string,any>(), secrets=new Map<string,string>(),files:File[]=[],calls:string[]=[];
  const event:any={id:'row',etag:'a',summary:'Planning: launch?',description:'Human',
    start:{dateTime:new Date(Date.now()+3600000).toISOString()},end:{dateTime:new Date(Date.now()+7200000).toISOString()}};
  let opened='',callback:any,stop:any,notify:any;
  const notices:string[]=[];
  const requestUrl = async ({url,method,headers,body}:any)=>{
    calls.push(url);
    const result=(obj:any)=>({status:200,text:JSON.stringify(obj)});
    if (desktop) {
      assert.notEqual(new URL(url).origin,'https://auth.example.org');
      if (url==='https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(body);
        const query = new URL(opened).searchParams;
        assert.equal(query.get('code_challenge'),createHash('sha256').update(form.get('code_verifier')!).digest('base64url'));
        assert.equal(form.get('redirect_uri'),query.get('redirect_uri'));
        assert.equal(form.get('code'),'test-code');
        assert.equal(form.get('client_secret'),mode==='desktop'?'bundled-desktop-value':'private-desktop-value');
        return result({access_token:'access-only',expires_in:3600,refresh_token:'private-session',scope:query.get('scope')});
      }
      if (url==='https://oauth2.googleapis.com/revoke') {
        assert.equal(new URLSearchParams(body).get('token'),'private-session');
        return result({});
      }
    }
    if(url.endsWith('/claim')) {
      assert.equal(new URL(opened).searchParams.get('challenge'),createHash('sha256').update(JSON.parse(body).verifier).digest('base64url'));
      return result({session:'private-session'});
    }
    if(url.endsWith('/refresh'))return result({access:'access-only',seconds:3600});
    if(url.endsWith('/revoke'))return result({});
    assert.equal(headers.Authorization,'Bearer access-only');
    if(url.includes('calendarList'))return result({items:[{primary:true,accessRole:'owner',id:'abc',summary:'Work'}]});
    if(url.includes('/tasks?'))return result({items:[]});
    if(url.includes('/events?'))return result({items:[event],nextSyncToken:'cursor'});
    if(url.endsWith('/events/row')){
      if (method==='PATCH') {
        assert.equal(headers['If-Match'],event.etag);
        Object.assign(event,JSON.parse(body),{etag:'b'});
      }
      return result(event);
    }
    throw Error(url);
  };
  const module={exports:{} as any};
  runInNewContext(out.outputFiles[0].text,{module,exports:module.exports,btoa,require:(id:string)=>{
    if (id==='electron'||id==='node:http') {
      assert.equal(desktop,true);
      return id==='node:http'?http:{shell:{openExternal:async(url:string)=>{opened=url;}}};
    }
    return id==='obsidian'?
    {Platform:{isDesktopApp:desktop},TFile:File,parseYaml:JSON.parse,stringifyYaml:JSON.stringify,Setting,requestUrl,Notice:class{constructor(s:string){notices.push(s);}}}:i18n;},
    window:{open:(url:string)=>{opened=url;},btoa,document:{},setTimeout,clearTimeout},crypto,TextEncoder,URLSearchParams,Intl,Date});
  const store={
    app:{loadLocalStorage:(k:string)=>local.get(k),saveLocalStorage:(k:string,v:any)=>local.set(k,structuredClone(v)),
      metadataCache:{getFileCache:(f:File)=>({frontmatter:f.fm})},
      vault:{getAbstractFileByPath:(path:string)=>files.find(f=>f.path===path),
        create:(path:string,body:string)=>{files.push(new File(path,body));},
        process:(file:File,fn:any)=>file.text=fn(file.text),cachedRead:(f:File)=>f.text},
      fileManager:{renameFile:(file:File,dest:string)=>{file.path=dest;}}},
    storage:{markdownFiles:()=>files,kind:()=> 'event',folder:()=> 'Daylight/Events'},
    subscribe:(f:any)=>{notify=f;return ()=>{};},items:()=>[],withGoogleWrite:(fn:any)=>fn(),
  };
  const controller=new module.exports.GoogleController(store,{
    registerObsidianProtocolHandler:(id:string,fn:any)=>{assert.equal(id,'daylight-google');callback=fn;},
    registerDomEvent:()=>{},register:(fn:any)=>{stop=fn;},
  },secrets);
  t.after(()=>stop());
  const render=()=>{settings.clear();controller.render(new Setting().setName('Google'),render);};
  const click=async (name:string)=>{
    const button = Array.from(settings.values()).find(s=>s.buttons[name])?.buttons[name];
    assert.ok(button,name);
    button();
    for(let i=0; i<30 && controller.running;i++)await new Promise(r=>setTimeout(r,2));
  };
  const state=()=>Array.from(settings.values()).find(s=>s.settingEl.classes.includes('daylight-google-status'))?.settingEl.classes[1];
  controller.start();
  render();
  assert.equal(state(),'is-disconnected');
  if (personal) {
    settings.get('Desktop OAuth client ID')!.input!('123-tests.apps.googleusercontent.com');
    settings.get('Desktop client secret')!.input!('private-desktop-value');
    assert.ok(!JSON.stringify([...local]).includes('private-desktop-value'));
  } else {
    assert.ok(!settings.has('Desktop OAuth client ID'));
    // Users touch neither value when both are bundled; a bundled ID alone still asks for the secret.
    assert.equal(settings.has('Desktop client secret'),mode==='bundled-id-only');
    if (mode==='bundled-id-only') settings.get('Desktop client secret')!.input!('private-desktop-value');
  }
  if (desktop) assert.equal(callback,undefined);
  else callback({ticket:'a'.repeat(43)});
  assert.equal(calls.length,0);
  await click('Connect to Google');
  assert.equal(state(),'is-waiting');
  if (desktop) {
    const url = new URL(opened);
    assert.equal(url.origin,'https://accounts.google.com');
    const response = await fetch(url.searchParams.get('redirect_uri')+'/?state='+url.searchParams.get('state')+'&code=test-code');
    assert.equal(response.status,200);
  } else {
    assert.equal(new URL(opened).origin,'https://auth.example.org');
    callback({ticket:'b'.repeat(43)});
  }
  await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(notices,[]);
  const key = desktop ? 'daylight-google-refresh' : 'daylight-google-session';
  assert.equal(secrets.get(key),'private-session');
  assert.ok(!JSON.stringify([...local]).includes('private-session'));
  assert.equal(state(),'is-connected');
  assert.equal(details?.open,true,'sync settings start open before the first sync');
  // Obsidian 1.13+ keeps only the main row's element: every sub-row must live inside it.
  for (const [name,item] of settings) if (name!=='Google') assert.equal((item.container as {nested?:boolean})?.nested,true,name);
  assert.ok(settings.has('Connected · sync not started'));
  await click('Preview');
  assert.equal(files.length,0);
  await click('Start sync');
  assert.equal(files.length,1);
  assert.equal(state(),'is-syncing');
  assert.equal(details?.open,false,'sync settings collapse once syncing');
  const note = files[0];
  assert.match(note.path,/Planning launch /);
  assert.doesNotMatch(note.text,/"status"/);
  note.text+='Private notes\n';
  await click('Sync now');
  assert.match(event.description,/^Human\n\n\[Daylight\]\ndaylight-id: [a-f0-9]{32}/);
  assert.doesNotMatch(event.description,/Private notes/);
  event.summary='Renamed';
  await click('Sync now');
  assert.match(note.path,/Renamed/);
  assert.match(note.text,/Private notes/);
  await click('Disconnect');
  assert.equal(secrets.get(key),'');
  assert.equal(state(),'is-disconnected');
  const count=calls.length;
  notify();
  await controller.run(true);
  assert.equal(calls.length,count);
  assert.deepEqual(notices,[]);
})
