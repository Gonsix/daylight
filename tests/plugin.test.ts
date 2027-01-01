import { uiRequire } from './preact-runtime';
import * as i18n from '../src/i18n';
i18n.setLanguage('ja');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

async function loadPlugin(saved: any = null, existing: any[] = [], storageError?: Error, modernSettings = false, macOS = false) {
  const result=await build({loader:{'.md':'text'},entryPoints:[path.resolve('src/main.tsx')],bundle:true,write:false,format:'cjs',platform:'node',external:['./i18n','obsidian','electron','preact','preact/*']});
  const registrations:any={notices:[],errors:[],openedLeaves:[],leafArgs:[],revealedLeaves:[],scopes:[]};
  let layoutReady=false;
  class Plugin {
    app:any; registerEvent() {} registerDomEvent() {} register(callback:any) { registrations.cleanup = callback; }
    async loadData() { return saved; }
    async saveData(data:any) { registrations.saved = { ...data }; }
    addSettingTab(tab:any) { registrations.settingsTab = tab; }
    registerView(type:string,factory:any){registrations.view={type,factory};}
    addRibbonIcon(_icon:string,_label:string,callback:any){registrations.ribbon=callback;}
    addCommand(command:any){registrations.command=command;}
    registerCliHandler(command:string,_description:string,flags:any,handler:any){(registrations.cli??={})[command]={flags,handler};}
    registerMarkdownCodeBlockProcessor(type:string,callback:any){registrations.markdown={type,callback};(registrations.markdowns??={})[type]=callback;}
  }
  class TFile { extension='md'; constructor(public path:string){}}
  class TFolder { children:any[]=[]; constructor(public path:string){}}
  registrations.TFile = TFile;
  const storageFiles=new Map<string,any>();
  class MarkdownRenderChild { constructor(public containerEl:any){} }
  class Scope {
    handlers: { modifiers: unknown; key: unknown; func: (evt: unknown, ctx?: unknown) => unknown }[] = [];
    constructor(public parent?: unknown) { registrations.scopes.push(this); }
    register(modifiers: unknown, key: unknown, func: (evt: unknown, ctx?: unknown) => unknown) {
      const entry = { modifiers, key, func };
      this.handlers.push(entry);
      return entry;
    }
    unregister() {}
  }
  const require=createRequire(path.join(process.cwd(),'package.json'));const module={exports:{} as any};
  const systemNotifications: { title: string; options: NotificationOptions }[] = [];
  const reminderTones: number[] = [];
  const reminderPeaks: number[] = [];
  class AudioContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    createOscillator() {
      return {
        frequency: { setValueAtTime() {} },
        connect() {},
        start: (time: number) => reminderTones.push(time),
        stop() {},
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime: (peak: number) => reminderPeaks.push(peak), exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
  }
  class SystemNotification {
    static permission: NotificationPermission = 'granted';
    constructor(title: string, options: NotificationOptions) { systemNotifications.push({ title, options }); }
    addEventListener() {}
  }
  type NoticeElement = { ownerDocument: TestDocument; message: string };
  type TestDocument = {
    notices: Set<NoticeElement>;
    body: { querySelector: () => { appendChild: (element: NoticeElement) => void } };
  };
  const makeDocument = (): TestDocument => {
    const document: TestDocument = { notices: new Set(), body: { querySelector: () => host } };
    const host = {
      appendChild(element: NoticeElement) {
        element.ownerDocument.notices.delete(element);
        element.ownerDocument = document;
        document.notices.add(element);
      },
    };
    return document;
  };
  const win = {setTimeout,clearTimeout,Notification:SystemNotification,AudioContext,document:makeDocument()};
  class Notice {
    containerEl: NoticeElement;
    constructor(message: string) {
      registrations.notices.push(message);
      const ownerDocument = registrations.activeDocument ?? win.document;
      this.containerEl = { ownerDocument, message };
      ownerDocument.notices.add(this.containerEl);
    }
  }
  const createFragment = (render: (fragment: { createEl: (tag: string, options?: { text: string }) => void; appendText: (text: string) => void }) => void) => {
    const text: string[] = [];
    render({ createEl: (tag, options) => text.push(tag === 'br' ? '\n' : options?.text ?? ''), appendText: value => text.push(value) });
    return text.join('');
  };
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,window:win,createFragment,console:{...console,error:(...args:any[])=>registrations.errors.push(args)},Intl,Date,setTimeout,clearTimeout,
    require:(id:string)=>id==='./i18n'?i18n:id==='obsidian'?{TFile,TFolder,Platform:{isMacOS:macOS},requireApiVersion:()=>modernSettings,addIcon:()=>{},Plugin,PluginSettingTab:class { update(){registrations.settingsUpdated=(registrations.settingsUpdated??0)+1;} containerEl:any; constructor(..._args:any[]){} },Setting:class {
      private name = '';
      controlEl = {
        createDiv: (opts?: { cls?: string; attr?: Record<string, string> }) => {
          const attrs: Record<string, string> = { ...(opts?.attr ?? {}) };
          const spans: { cls?: string }[] = [];
          const el = {
            cls: opts?.cls,
            attrs,
            spans,
            setAttribute: (k: string, v: string) => { attrs[k] = v; },
            getAttribute: (k: string) => attrs[k] ?? null,
            createSpan: (spanOpts?: { cls?: string }) => {
              const span = { cls: spanOpts?.cls };
              spans.push(span);
              return span;
            },
          };
          if (opts?.cls?.includes('daylight-theme-preview')) registrations.themePreview = el;
          return el;
        },
      };
      setName(name:string){this.name=name;(registrations.settingNames??=[]).push(name);return this;}
      setDesc(){return this;}
      addText(){return this;}
      addButton(){return this;}
      addToggle(){return this;}
      addSlider(){return this;}
      addDropdown(callback:any){
        if(this.name===i18n.t("通知音の種類"))return this;
        if(this.name===i18n.t("テーマ")){
          const attrs: Record<string, string> = {};
          registrations.themeOptions={};
          registrations.themeDropdownAttrs=attrs;
          const dropdown={
            selectEl:{replaceChildren:()=>{registrations.themeOptions={};},setAttribute:(k:string,v:string)=>{attrs[k]=v;}},
            addOption:(value:string,label:string)=>{registrations.themeOptions[value]=label;return dropdown;},
            setValue:(value:string)=>{registrations.selectedTheme=value;return dropdown;},
            onChange:(handler:any)=>{registrations.changeTheme=handler;return dropdown;},
          };
          callback(dropdown);
          return this;
        }
        const dropdown={selectEl:{replaceChildren:()=>{registrations.languageOptions={};},setAttribute:()=>{}},addOption:(value:string,label:string)=>{registrations.languageOptions[value]=label;return dropdown;},setValue:(value:string)=>{registrations.selectedLanguage=value;return dropdown;},onChange:(handler:any)=>{registrations.changeLanguage=handler;return dropdown;}};registrations.languageOptions={'ar':'العربية','en-GB':'English (GB)'};callback(dropdown);return this;
      }
    },Notice,Modal:class{},ItemView:class{},Scope,MarkdownRenderChild,parseYaml:(text:string)=>({date:text.split(':').slice(1).join(':').trim().replaceAll('"','')})}:uiRequire(id,require)});
  const plugin=new module.exports.default();
  plugin.app={scope:{id:'app-scope'},metadataCache:{on:()=>({})},vault:{on:()=>({}),getMarkdownFiles:()=>[],getAbstractFileByPath:(path:string)=>storageFiles.get(path),createFolder:async(path:string)=>{if(!layoutReady)throw new Error('Vault not ready');if(storageError)throw storageError;storageFiles.set(path,new TFolder(path));},create:async(path:string)=>{const file=new TFile(path);storageFiles.set(path,file);return file;}},workspace:{on:()=>({}),iterateAllLeaves:(callback:any)=>{for(const container of registrations.windowContainers??[])callback({getContainer:()=>container});},onLayoutReady:(callback:any)=>{registrations.ready=()=>{layoutReady=true;return callback();};},getLeavesOfType:()=>existing,getLeaf:(arg?:any)=>{registrations.leafArgs.push(arg);const leaf:any={setViewState:async(state:any)=>{registrations.opened=state;registrations.openedLeaves.push({leaf,state});}};return leaf;},revealLeaf:async(leaf:any)=>{registrations.revealed=leaf;registrations.revealedLeaves.push(leaf);}}};
  await plugin.onload();
  return { plugin, registrations, storageFiles, win, systemNotifications, makeDocument, reminderTones, reminderPeaks };
}

test('plugin loads and registers independent view, command and date-aware Markdown embeds', async () => {
  const { registrations } = await loadPlugin();
  assert.equal(registrations.view.type,'daylight');assert.equal(registrations.markdown.type,'daylight');
  assert.equal(registrations.view.factory({}).getDisplayText(),'Daylight');
  assert.equal(registrations.command.id,'open-daylight');
  assert.equal(registrations.command.name,'Open dashboard in new tab');
  assert.equal(typeof registrations.markdowns['vault-dashboard'],'function');
  registrations.command.callback();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(registrations.opened.type,'daylight');
  let child:any;let error='';
  const el={createEl:(_tag:string,props:any)=>{error=props.text;}};
  const ctx={sourcePath:'daily_notes/01_daily/2026-11-06.md',addChild:(value:any)=>{child=value;}};
  registrations.markdown.callback('',el,ctx);assert.equal(child.date,'2026-11-06');
  registrations.markdown.callback('date: today',el,ctx);assert.equal(child.date,null);
  registrations.markdown.callback('date: "2026-11-07"',el,ctx);assert.equal(child.date,'2026-11-07');
  registrations.markdown.callback('date: "2026-02-30"',el,ctx);assert.ok(error.includes('YYYY-MM-DD'));
});

test('language defaults to English, persists, and is restored from settings', async () => {
  const first = await loadPlugin();
  assert.equal(first.plugin.settings.language, 'en');
  assert.equal(first.plugin.store.language, 'en');
  first.plugin.settings.language = 'ja';
  await first.plugin.saveSettings();
  assert.equal(first.registrations.saved.language, 'ja');
  assert.equal(first.plugin.store.language, 'ja');
  assert.equal(first.registrations.command.name, 'ダッシュボードを新しいタブで開く');
  const restored = await loadPlugin(first.registrations.saved);
  assert.equal(restored.plugin.settings.language, 'ja');
  assert.equal(restored.plugin.store.language, 'ja');
  const invalid = await loadPlugin({ language: 'unsupported' });
  assert.equal(invalid.plugin.settings.language, 'en');
});


test('startup waits for layout readiness and reuses the restored dashboard tab', async () => {
  const existing = {};
  const { registrations } = await loadPlugin({ openOnStartup: true }, [existing]);
  assert.equal(registrations.revealed, undefined);
  await registrations.ready();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(registrations.revealed, existing);
  assert.equal(registrations.opened, undefined);
});

test('startup opens a dedicated tab when enabled and none was restored', async () => {
  const { registrations } = await loadPlugin({ openOnStartup: true });
  await registrations.ready();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(registrations.opened.type, 'daylight');
  assert.equal(registrations.opened.active, true);
});

test('startup stays off by default, for disabled or invalid settings, and after unload', async () => {
  for (const saved of [null, { openOnStartup: false }, { openOnStartup: 'true' }]) {
    const { registrations } = await loadPlugin(saved);
    await registrations.ready();
    assert.equal(registrations.opened, undefined);
  }
  const { registrations } = await loadPlugin({ openOnStartup: true });
  registrations.cleanup();
  await registrations.ready();
  assert.equal(registrations.opened, undefined);
});

test('startup preference is persisted', async () => {
  const { plugin, registrations } = await loadPlugin();
  assert.ok(registrations.settingsTab);
  plugin.settings.openOnStartup = true;
  await plugin.saveSettings();
  assert.equal(registrations.saved.openOnStartup, true);
});

test('macOS reminders send the same title and time to both notification channels', async () => {
  const { plugin, registrations, systemNotifications, win } = await loadPlugin(
    { defaultReminderMinutes: 0, reminderSound: false }, [], undefined, false, true,
  );
  assert.equal(plugin.store.defaultReminderMinutes, 0);
  const start = new Date(2026, 11, 12, 15).getTime();
  await plugin.showEventReminder('Review', start);
  assert.equal(systemNotifications[0].title, 'Review');
  assert.equal(systemNotifications[0].options.silent, true);
  assert.equal(registrations.notices[0], `Review\n${systemNotifications[0].options.body}`);

  win.Notification.permission = 'denied';
  await plugin.showEventReminder('Still visible in Obsidian', start);
  assert.equal(systemNotifications.length, 1);
  assert.match(registrations.notices[1], /Still visible in Obsidian/);
});

test('test and scheduled reminders each show once in every open Obsidian window', async () => {
  const { plugin, registrations, systemNotifications, win, makeDocument, reminderTones } = await loadPlugin(null, [], undefined, false, true);
  const firstPopup = makeDocument();
  const secondPopup = makeDocument();
  const closedPopup = makeDocument();
  registrations.activeDocument = secondPopup;
  registrations.windowContainers = [
    { doc: win.document, win: { closed: false } },
    { doc: firstPopup, win: { closed: false } },
    { doc: firstPopup, win: { closed: false } },
    { doc: secondPopup, win: { closed: false } },
    { doc: closedPopup, win: { closed: true } },
  ];
  const start = new Date(2026, 11, 12, 15).getTime();
  await plugin.showEventReminder('Test reminder', start, true);
  await plugin.showEventReminder('Scheduled reminder', start);

  for (const document of [win.document, firstPopup, secondPopup]) {
    assert.deepEqual([...document.notices].map(notice => notice.message.split('\n')[0]), ['Test reminder', 'Scheduled reminder']);
  }
  assert.equal(closedPopup.notices.size, 0);
  assert.deepEqual(systemNotifications.map(notification => notification.title), ['Test reminder', 'Scheduled reminder']);
  assert.equal(reminderTones.length, 2);
  assert.ok(systemNotifications.every(notification => notification.options.silent));
});

test('the reminder sound works with OS notifications denied and follows the sound switch', async () => {
  const { plugin, registrations, win, systemNotifications, reminderTones } = await loadPlugin(null, [], undefined, false, true);
  win.Notification.permission = 'denied';
  await plugin.showEventReminder('Audible', Date.now());
  assert.equal(reminderTones.length, 1);
  plugin.settings.reminderSound = false;
  await plugin.showEventReminder('Silent', Date.now());
  assert.equal(reminderTones.length, 1);
  assert.equal(registrations.notices.length, 2);
  assert.equal(systemNotifications.length, 0);
});

test('reminder tone and volume apply to playback and zero volume stays silent', async () => {
  const { plugin, reminderTones, reminderPeaks } = await loadPlugin({ reminderTone: 'double', reminderVolume: 50 });
  await plugin.showEventReminder('Preview', Date.now(), true);
  assert.deepEqual(reminderTones, [0, 0.16]);
  assert.deepEqual(reminderPeaks, [0.09, 0.09]);
  plugin.settings.reminderVolume = 0;
  await plugin.showEventReminder('Scheduled reminder', Date.now());
  assert.equal(reminderTones.length, 2);

  const invalid = await loadPlugin({ reminderTone: 'unknown', reminderVolume: 101 });
  assert.equal(invalid.plugin.settings.reminderTone, 'original');
  assert.equal(invalid.plugin.settings.reminderVolume, 100);
});

test('obsolete kanban preference is discarded while startup and storage settings are preserved',async()=>{
  for(const enableKanban of [true,false,'true']) {
    const {plugin,registrations}=await loadPlugin({enableKanban,openOnStartup:true,rootFolder:'etc/Daylight'});
    assert.equal(Object.hasOwn(plugin.settings,'enableKanban'),false);
    assert.equal(Object.hasOwn(plugin.store,'kanbanEnabled'),false);
    assert.equal(Object.hasOwn(registrations.saved,'enableKanban'),false);
    assert.equal(plugin.settings.openOnStartup,true);assert.equal(plugin.settings.rootFolder,'etc/Daylight');
  }
});

test('saved root configuration is normalized and initialized on installation',async()=>{
  const {plugin,storageFiles,registrations}=await loadPlugin({rootFolder:'/etc/Daylight/'});
  assert.equal(storageFiles.size,0);
  await registrations.ready();
  assert.equal(plugin.settings.rootFolder,'etc/Daylight');assert.equal(plugin.store.storage.root,'etc/Daylight');
  for(const name of ['Tasks','Events','Projects','Templates'])assert.ok(storageFiles.has(`etc/Daylight/${name}`));
  for(const name of ['Task','Event','Project'])assert.ok(storageFiles.has(`etc/Daylight/Templates/${name}.md`));
  assert.equal(storageFiles.has('Daylight'),false);
  await plugin.saveSettings();assert.equal(registrations.saved.rootFolder,'etc/Daylight');
});


test('storage failure after layout does not prevent plugin registration or startup display',async()=>{
  const {registrations}=await loadPlugin({openOnStartup:true},[],new Error('Storage unavailable'));
  assert.equal(registrations.view.type,'daylight');
  await registrations.ready();
  assert.equal(registrations.opened.type,'daylight');
  assert.equal(registrations.errors.length,1);
  assert.ok(registrations.notices.some((message:string)=>message.includes('folders')));
});

test('unloading before layout skips storage initialization',async()=>{
  const {registrations,storageFiles}=await loadPlugin();
  registrations.cleanup();
  await registrations.ready();
  assert.equal(storageFiles.size,0);
});

test('store stays in loading state until layout and storage initialization finish', async () => {
  const { plugin, registrations } = await loadPlugin();
  assert.equal(plugin.store.isReady(), false);
  await registrations.ready();
  assert.equal(plugin.store.isReady(), true);

  const failing = await loadPlugin({ openOnStartup: true }, [], new Error('Storage unavailable'));
  assert.equal(failing.plugin.store.isReady(), false);
  await failing.registrations.ready();
  assert.equal(failing.plugin.store.isReady(), true);
});

test('startup waits for unresolved dashboard metadata before marking the store ready', async () => {
  const { plugin, registrations } = await loadPlugin();
  let resolved: (() => void) | undefined;
  let removed = false;
  // Storage folders are created during layout initialization.
  const originalLookup = plugin.app.vault.getAbstractFileByPath;
  plugin.app.vault.getAbstractFileByPath = (path: string) => {
    const result = originalLookup(path);
    if (path === 'Daylight/Tasks' && result) result.children = [new registrations.TFile('Daylight/Tasks/example.md')];
    return result;
  };
  plugin.app.metadataCache.getFileCache = () => null;
  plugin.app.metadataCache.on = (name: string, callback: () => void) => {
    assert.equal(name, 'resolved'); resolved = callback; return {};
  };
  plugin.app.metadataCache.offref = () => { removed = true; };
  const startup = registrations.ready();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(plugin.store.isReady(), false);
  assert.ok(resolved);
  resolved();
  await startup;
  assert.equal(plugin.store.isReady(), true);
  assert.equal(removed, true);
});

test('language setting updates visible settings and rolls back on save failure', async () => {
  const {plugin,registrations} = await loadPlugin();
  registrations.settingsTab.containerEl = {empty:()=>{}};
  registrations.settingsTab.display();
  assert.ok(registrations.settingNames.includes('Language'));
  await registrations.changeLanguage('ja');
  assert.equal(plugin.store.language,'ja');
  assert.ok(registrations.settingNames.includes('言語'));
  plugin.saveData = async () => { throw new Error('save failed'); };
  await registrations.changeLanguage('en');
  assert.equal(plugin.settings.language,'ja');
  assert.equal(plugin.store.language,'ja');
  assert.equal(i18n.getLanguage(),'ja');
});

test('all translated settings persist and update the language selector', async () => {
  for (const [language, label] of [['zh-CN', '语言'], ['ko', '언어'], ['zh-TW', '語言'], ['es', 'Idioma'], ['de', 'Sprache'], ['fr', 'Langue'], ['pt-BR', 'Idioma']] as const) {
    const {plugin, registrations} = await loadPlugin();
    registrations.settingsTab.containerEl = {empty:()=>{}};
    registrations.settingsTab.display();
    await registrations.changeLanguage(language);
    assert.equal(plugin.settings.language, language);
    assert.equal(plugin.store.language, language);
    assert.ok(registrations.settingNames.includes(label));
    const restored = await loadPlugin(registrations.saved);
    assert.equal(restored.plugin.settings.language, language);
    assert.equal(restored.plugin.store.language, language);
  }
});


test('Daylight language selector contains only the registered dictionaries', async () => {
  const {plugin,registrations} = await loadPlugin();
  registrations.settingsTab.containerEl = {empty:()=>{}};
  registrations.settingsTab.display();
  assert.deepEqual(Object.keys(registrations.languageOptions).sort(), [...i18n.LANGUAGES].sort());
  assert.equal(Object.keys(registrations.languageOptions).length, 9);
  assert.equal(registrations.languageOptions['en-GB'], undefined);
  assert.equal(registrations.languageOptions.ar, undefined);
  await registrations.changeLanguage('en-GB');
  assert.equal(plugin.settings.language, 'en');
  assert.equal(registrations.saved, undefined);
  await registrations.changeLanguage('de');
  assert.equal(registrations.saved.language, 'de');
  assert.equal(Object.keys(registrations.languageOptions).length, 9);
});


test('malformed saved settings fall back to valid defaults without preventing startup', async () => {
  for (const saved of [[], 42, 'invalid', { sortOrderGap: '100', language: [] }]) {
    const { plugin, registrations } = await loadPlugin(saved);
    assert.equal(plugin.settings.sortOrderGap, 10000);
    assert.equal(plugin.settings.language, 'en');
    await registrations.ready();
    assert.equal(plugin.store.isReady(), true);
  }
});

test('settings expose searchable definitions and refresh through the modern API when supported', async () => {
  const { registrations } = await loadPlugin(null, [], undefined, true);
  const tab = registrations.settingsTab;
  assert.ok(tab.getSettingDefinitions().some(({ name }: { name: string }) => name === 'Default reminder'));
  assert.ok(tab.getSettingDefinitions().some(({ name }: { name: string }) => name === 'Reminder notifications'));
  assert.ok(tab.getSettingDefinitions().every((row: any) => row.name && typeof row.render === 'function'));
  tab.containerEl = { empty() {} };
  tab.display();
  await registrations.changeLanguage('de');
  assert.equal(registrations.settingsUpdated, 1);
  assert.equal(tab.getSettingDefinitions()[0].name, 'Sprache');
});

test('open-daylight command always opens a new tab even with existing dashboards and creates independent views', async () => {
  const existingLeaf = { id: 'existing' };
  const { registrations } = await loadPlugin(null, [existingLeaf]);
  registrations.command.callback();
  registrations.command.callback();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(registrations.leafArgs, ['tab', 'tab']);
  assert.equal(registrations.openedLeaves.length, 2);
  assert.notEqual(registrations.openedLeaves[0].leaf, registrations.openedLeaves[1].leaf);
  assert.equal(registrations.openedLeaves[0].state.type, 'daylight');
  assert.equal(registrations.openedLeaves[0].state.active, true);
  assert.equal(registrations.openedLeaves[1].state.type, 'daylight');
  assert.equal(registrations.openedLeaves[1].state.active, true);
  assert.equal(registrations.revealedLeaves.length, 2);
  assert.equal(registrations.revealedLeaves[0], registrations.openedLeaves[0].leaf);
  assert.equal(registrations.revealedLeaves[1], registrations.openedLeaves[1].leaf);
  assert.equal(registrations.revealedLeaves.includes(existingLeaf), false);
  const viewA = registrations.view.factory(registrations.openedLeaves[0].leaf);
  const viewB = registrations.view.factory(registrations.openedLeaves[1].leaf);
  assert.notEqual(viewA, viewB);
  assert.equal(viewA.getViewType(), 'daylight');
  assert.equal(viewB.getViewType(), 'daylight');
});

test('ribbon icon reuses dashboard in current window, opens a new tab from another window, and opens a new tab on modifier click', async () => {
  const mainWin = {} as Window;
  const popoutWin = {} as Window;
  const popoutLeaf = { id: 'popout', getContainer: () => ({ win: popoutWin }) };
  const existing = [popoutLeaf];
  const { registrations } = await loadPlugin(null, existing);

  registrations.ribbon({ view: mainWin });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(registrations.leafArgs, ['tab']);
  assert.equal(registrations.openedLeaves.length, 1);
  assert.equal(registrations.revealedLeaves[0], registrations.openedLeaves[0].leaf);

  const mainLeaf = { id: 'main', getContainer: () => ({ win: mainWin }) };
  existing.push(mainLeaf);
  registrations.ribbon({ view: mainWin });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(registrations.openedLeaves.length, 1);
  assert.equal(registrations.revealedLeaves[1], mainLeaf);

  registrations.ribbon({ view: mainWin, metaKey: true });
  registrations.ribbon({ view: mainWin, ctrlKey: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(registrations.leafArgs, ['tab', 'tab', 'tab']);
  assert.equal(registrations.openedLeaves.length, 3);
  assert.equal(registrations.revealedLeaves[2], registrations.openedLeaves[1].leaf);
  assert.equal(registrations.revealedLeaves[3], registrations.openedLeaves[2].leaf);
});

test('theme defaults to default, persists, migrates legacy IDs, and falls back for invalid values', async () => {
  const first = await loadPlugin();
  assert.equal(first.plugin.settings.theme, 'default');
  assert.equal(first.plugin.store.theme, 'default');

  for (const id of [
    'gruvbox',
    'gruvbox-material',
    'solarized',
    'catppuccin',
    'nord',
    'rose-pine',
    'tokyo-night',
    'everforest',
    'kanagawa',
    'github',
    'flexoki',
  ] as const) {
    first.plugin.settings.theme = id;
    await first.plugin.saveSettings();
    assert.equal(first.registrations.saved.theme, id);
    assert.equal(first.plugin.store.theme, id);

    const restored = await loadPlugin(first.registrations.saved);
    assert.equal(restored.plugin.settings.theme, id);
    assert.equal(restored.plugin.store.theme, id);
  }

  for (const [legacy, expected] of [
    ['gruvbox-black', 'gruvbox'],
    ['gruvbox-light', 'gruvbox'],
    ['gruvbox-material-black', 'gruvbox-material'],
    ['gruvbox-material-light', 'gruvbox-material'],
  ] as const) {
    const migrated = await loadPlugin({ theme: legacy });
    assert.equal(migrated.plugin.settings.theme, expected);
    assert.equal(migrated.plugin.store.theme, expected);
  }

  for (const saved of [{ theme: 'unknown' }, { theme: 42 }, { theme: '__proto__' }, []]) {
    const invalid = await loadPlugin(saved);
    assert.equal(invalid.plugin.settings.theme, 'default');
    assert.equal(invalid.plugin.store.theme, 'default');
  }
});

test('theme setting renders swatch preview, persists changes, localizes default label, and rolls back on save failure', async () => {
  const { plugin, registrations } = await loadPlugin();
  const tab = registrations.settingsTab;
  assert.ok(tab.getSettingDefinitions().some(({ name }: { name: string }) => name === 'Theme'));

  tab.containerEl = { empty() {} };
  tab.display();

  assert.deepEqual(registrations.themeOptions, {
    default: 'Default',
    gruvbox: 'GruvBox',
    'gruvbox-material': 'GruvBox Material',
    solarized: 'Solarized',
    catppuccin: 'Catppuccin',
    nord: 'Nord',
    'rose-pine': 'Rosé Pine',
    'tokyo-night': 'Tokyo Night',
    everforest: 'Everforest',
    kanagawa: 'Kanagawa',
    github: 'GitHub',
    flexoki: 'Flexoki',
  });
  assert.equal(registrations.selectedTheme, 'default');
  assert.equal(registrations.themeDropdownAttrs['data-daylight-setting'], 'theme');
  assert.equal(registrations.themePreview.getAttribute('data-daylight-theme'), 'default');
  assert.equal(registrations.themePreview.spans.length, 6);

  await registrations.changeTheme('gruvbox');
  assert.equal(plugin.settings.theme, 'gruvbox');
  assert.equal(plugin.store.theme, 'gruvbox');
  assert.equal(registrations.saved.theme, 'gruvbox');
  assert.equal(registrations.themePreview.getAttribute('data-daylight-theme'), 'gruvbox');

  await registrations.changeLanguage('ja');
  assert.ok(registrations.settingNames.includes('テーマ'));
  assert.equal(registrations.themeOptions.default, 'デフォルト');

  plugin.saveData = async () => { throw new Error('save failed'); };
  await registrations.changeTheme('gruvbox-material');
  assert.equal(plugin.settings.theme, 'gruvbox');
  assert.equal(plugin.store.theme, 'gruvbox');
  assert.equal(registrations.selectedTheme, 'gruvbox');
  assert.equal(registrations.themePreview.getAttribute('data-daylight-theme'), 'gruvbox');
  assert.ok(registrations.notices.length > 0);
});

test('DaylightView binds a Scope rooted at app.scope for Escape, sidebar Command+Enter and Command+F', async () => {
  const { plugin, registrations } = await loadPlugin();
  const view = registrations.view.factory({});
  assert.ok(view.scope);
  assert.equal(view.scope.parent, plugin.app.scope);
  assert.equal(view.scope.handlers.length, 3);

  const escapeHandler = view.scope.handlers[0];
  assert.deepEqual([...escapeHandler.modifiers], []);
  assert.equal(escapeHandler.key, 'Escape');

  assert.equal(escapeHandler.func({ defaultPrevented: false, repeat: false }), false);

  let escapeCalls = 0;
  view.escapeRef.current = () => { escapeCalls++; };
  assert.equal(escapeHandler.func({ defaultPrevented: false, repeat: false }), false);
  assert.equal(escapeCalls, 1);

  assert.equal(escapeHandler.func({ defaultPrevented: false, repeat: true }), false);
  assert.equal(escapeCalls, 1);

  assert.equal(escapeHandler.func({ isComposing: true }), undefined);
  assert.equal(escapeCalls, 1);

  const saveHandler = view.scope.handlers[1];
  assert.deepEqual([...saveHandler.modifiers], ['Meta']);
  assert.equal(saveHandler.key, 'Enter');

  assert.equal(saveHandler.func({ defaultPrevented: false, repeat: false }), undefined);

  let saveCalls = 0;
  view.saveDetailRef.current = () => { saveCalls++; };
  assert.equal(saveHandler.func({ defaultPrevented: false, repeat: false }), false);
  assert.equal(saveCalls, 1);

  assert.equal(saveHandler.func({ defaultPrevented: false, repeat: true }), false);
  assert.equal(saveCalls, 1);

  assert.equal(saveHandler.func({ isComposing: true }), undefined);
  assert.equal(saveCalls, 1);

  const findHandler = view.scope.handlers[2];
  assert.deepEqual([...findHandler.modifiers], ['Meta']);
  assert.equal(findHandler.key, 'f');
  assert.equal(findHandler.func({ defaultPrevented: false }), undefined);
  let findCalls = 0;
  view.focusSearchRef.current = () => { findCalls++; };
  assert.equal(findHandler.func({ defaultPrevented: false }), false);
  assert.equal(findCalls, 1);
  assert.equal(findHandler.func({ isComposing: true }), undefined);
  assert.equal(findCalls, 1);
});

test('CLI commands are registered only on versions that support them and wait for the notes',async()=>{
  assert.equal((await loadPlugin()).registrations.cli,undefined);
  const {registrations}=await loadPlugin(null,[],undefined,true);
  assert.deepEqual(Object.keys(registrations.cli),['daylight:list-tasks','daylight:list-events','daylight:add-task','daylight:add-event','daylight:update-task','daylight:complete-task','daylight:update-event']);
  let settled=false;
  const call=registrations.cli['daylight:add-task'].handler({title:'x',nope:'1'}).catch((e:Error)=>{settled=true;return e.message;});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(settled,false);
  await registrations.ready();
  assert.match(await call,/Unknown parameter: nope/);
});
