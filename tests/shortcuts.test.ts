import * as i18n from '../src/i18n';
i18n.setLanguage('ja');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TargetedKeyboardEvent } from 'preact';
import { confirmRangeOnEnter, handleAppCommandEnterKeyDown, handleAppCommandFKeyDown, handleScopeCommandF, handleAppEscapeKeyDown, handleScopeCommandEnter, handleScopeEscape, resolveDashboardEscape, submitOnCommandEnter } from '../src/shortcuts';

function fixture(patch:Record<string,unknown>={},disabled=false) {
  let submissions=0,prevented=false,stopped=false;
  const button={disabled,matches:()=>disabled};
  const event={key:'Enter',metaKey:true,ctrlKey:false,altKey:false,shiftKey:false,repeat:false,keyCode:13,defaultPrevented:false,
    nativeEvent:{isComposing:false},currentTarget:{querySelector:()=>button,requestSubmit:(submit:unknown)=>{assert.equal(submit,button);submissions++;}},
    preventDefault:()=>{prevented=true;},stopPropagation:()=>{stopped=true;},...patch} as unknown as TargetedKeyboardEvent<HTMLFormElement>;
  return {event,result:()=>({submissions,prevented,stopped})};
}
test('Command+Enter/Return submit the focused form through requestSubmit',()=>{
  for(const key of ['Enter','Return']){const {event,result}=fixture({key});submitOnCommandEnter(event);assert.deepEqual(result(),{submissions:1,prevented:true,stopped:true});}
});
test('plain Return remains available for textarea newlines',()=>{
  const {event,result}=fixture({metaKey:false});submitOnCommandEnter(event);assert.deepEqual(result(),{submissions:0,prevented:false,stopped:false});
});
test('Japanese IME composition and keycode 229 do not trigger a save',()=>{
  for(const patch of [{isComposing:true},{nativeEvent:{isComposing:true}},{keyCode:229}]){const {event,result}=fixture(patch);submitOnCommandEnter(event);assert.equal(result().submissions,0);assert.equal(result().prevented,false);}
});
test('busy or disabled submit actions do not save or activate other app commands',()=>{
  const busy=fixture();submitOnCommandEnter(busy.event,true);assert.deepEqual(busy.result(),{submissions:0,prevented:true,stopped:true});
  const disabled=fixture({},true);submitOnCommandEnter(disabled.event);assert.equal(disabled.result().submissions,0);
});
test('key repeats and other modifier combinations do not trigger saves',()=>{
  for(const patch of [{repeat:true},{altKey:true},{ctrlKey:true},{shiftKey:true},{key:'Escape'}]){const {event,result}=fixture(patch);submitOnCommandEnter(event);assert.equal(result().submissions,0);}
});
test('plain Enter/Return confirm a selected timeline range without a button click',()=>{
  for(const key of ['Enter','Return']){
    const f=fixture({key,metaKey:false,target:{closest:()=>null}});let confirmed=0;
    confirmRangeOnEnter(f.event as unknown as TargetedKeyboardEvent<HTMLDivElement>,()=>confirmed++);
    assert.equal(confirmed,1);assert.equal(f.result().prevented,true);
  }
});
test('range confirmation ignores typing, cancellation controls, existing events, IME and held keys',()=>{
  for(const patch of [{target:{closest:()=>({})}},{nativeEvent:{isComposing:true}},{keyCode:229},{repeat:true},{metaKey:true}]){
    const f=fixture({metaKey:false,target:{closest:()=>null},...patch});let confirmed=0;
    confirmRangeOnEnter(f.event as unknown as TargetedKeyboardEvent<HTMLDivElement>,()=>confirmed++);
    assert.equal(confirmed,0);assert.equal(f.result().prevented,false);
  }
  const f=fixture({metaKey:false,target:{closest:()=>null}});let confirmed=0;
  confirmRangeOnEnter(f.event as unknown as TargetedKeyboardEvent<HTMLDivElement>,()=>confirmed++,true);assert.equal(confirmed,0);
});

test('resolveDashboardEscape prioritizes closing details before clearing project selection', () => {
  assert.equal(resolveDashboardEscape({ hasDetail: true, hasProject: true }), 'close-detail');
  assert.equal(resolveDashboardEscape({ hasDetail: true, hasProject: false }), 'close-detail');
  assert.equal(resolveDashboardEscape({ hasDetail: false, hasProject: true }), 'clear-project');
  assert.equal(resolveDashboardEscape({ hasDetail: false, hasProject: false }), 'none');
});

test('handleScopeEscape consumes plain Escape while skipping IME composition and repeat actions', () => {
  let escapes = 0;
  assert.equal(handleScopeEscape({ defaultPrevented: false, repeat: false }, () => escapes++), false);
  assert.equal(escapes, 1);

  assert.equal(handleScopeEscape({ defaultPrevented: false, repeat: true }, () => escapes++), false);
  assert.equal(handleScopeEscape({ defaultPrevented: true, repeat: false }, () => escapes++), false);
  assert.equal(escapes, 1);

  for (const ime of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }]) {
    assert.equal(handleScopeEscape(ime, () => escapes++), undefined);
  }
  assert.equal(escapes, 1);
});

test('handleAppEscapeKeyDown delegates to DaylightView.scope when managed and protects embeds otherwise', () => {
  const makeEscapeEvent = (patch: Record<string, unknown> = {}, overlaySelector = '') => {
    let prevented = false, stopped = false;
    const event = {
      key: 'Escape', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
      repeat: false, defaultPrevented: false, isComposing: false, nativeEvent: { isComposing: false }, keyCode: 27,
      currentTarget: { ownerDocument: { querySelector: (sel: string) => overlaySelector && sel.includes(overlaySelector) ? {} : null } },
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
      ...patch,
    };
    return { event, result: () => ({ prevented, stopped }) };
  };

  let escapes = 0;
  const managed = makeEscapeEvent();
  handleAppEscapeKeyDown(managed.event, { managedByViewScope: true, onEscape: () => escapes++ });
  assert.deepEqual(managed.result(), { prevented: false, stopped: false });
  assert.equal(escapes, 0);

  for (const ime of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }]) {
    const composing = makeEscapeEvent(ime);
    handleAppEscapeKeyDown(composing.event, { managedByViewScope: true, onEscape: () => escapes++ });
    assert.deepEqual(composing.result(), { prevented: false, stopped: true });
  }
  assert.equal(escapes, 0);

  const embed = makeEscapeEvent();
  handleAppEscapeKeyDown(embed.event, { managedByViewScope: false, onEscape: () => escapes++ });
  assert.deepEqual(embed.result(), { prevented: true, stopped: true });
  assert.equal(escapes, 1);

  for (const overlay of ['.modal-container', '.menu', '.suggestion-container', '.popover']) {
    const blocked = makeEscapeEvent({}, overlay);
    handleAppEscapeKeyDown(blocked.event, { managedByViewScope: false, onEscape: () => escapes++ });
    assert.deepEqual(blocked.result(), { prevented: false, stopped: false });
  }
  assert.equal(escapes, 1);

  for (const ignored of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { key: 'Enter' }, { defaultPrevented: true }]) {
    const ev = makeEscapeEvent(ignored);
    handleAppEscapeKeyDown(ev.event, { managedByViewScope: false, onEscape: () => escapes++ });
    assert.deepEqual(ev.result(), { prevented: false, stopped: false });
  }
  assert.equal(escapes, 1);

  const repeated = makeEscapeEvent({ repeat: true });
  handleAppEscapeKeyDown(repeated.event, { managedByViewScope: false, onEscape: () => escapes++ });
  assert.deepEqual(repeated.result(), { prevented: true, stopped: true });
  assert.equal(escapes, 1);
});

test('handleScopeCommandEnter saves open sidebar once and ignores closed sidebars, repeats, and IME', () => {
  let saves = 0;
  let handler: (() => void) | null = null;

  assert.equal(handleScopeCommandEnter({ defaultPrevented: false, repeat: false }, () => handler), undefined);

  handler = () => { saves++; };
  assert.equal(handleScopeCommandEnter({ defaultPrevented: false, repeat: false }, () => handler), false);
  assert.equal(saves, 1);

  assert.equal(handleScopeCommandEnter({ defaultPrevented: false, repeat: true }, () => handler), false);
  assert.equal(saves, 1);

  assert.equal(handleScopeCommandEnter({ defaultPrevented: true, repeat: false }, () => handler), undefined);
  for (const ime of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }]) {
    assert.equal(handleScopeCommandEnter(ime, () => handler), undefined);
  }
  assert.equal(saves, 1);
});

test('handleAppCommandEnterKeyDown delegates to DaylightView.scope when managed and saves embeds directly', () => {
  const makeCommandEnter = (patch: Record<string, unknown> = {}, overlaySelector = '') => {
    let prevented = false, stopped = false;
    const event = {
      key: 'Enter', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false,
      repeat: false, defaultPrevented: false, isComposing: false, nativeEvent: { isComposing: false }, keyCode: 13,
      currentTarget: { ownerDocument: { querySelector: (sel: string) => overlaySelector && sel.includes(overlaySelector) ? {} : null } },
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
      ...patch,
    };
    return { event, result: () => ({ prevented, stopped }) };
  };

  let saves = 0;
  let handler: (() => void) | null = null;

  const closed = makeCommandEnter();
  handleAppCommandEnterKeyDown(closed.event, { managedByViewScope: false, getSaveHandler: () => handler });
  assert.deepEqual(closed.result(), { prevented: false, stopped: false });
  assert.equal(saves, 0);

  handler = () => { saves++; };
  const managed = makeCommandEnter();
  handleAppCommandEnterKeyDown(managed.event, { managedByViewScope: true, getSaveHandler: () => handler });
  assert.deepEqual(managed.result(), { prevented: false, stopped: false });
  assert.equal(saves, 0);

  for (const ime of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }]) {
    const composing = makeCommandEnter(ime);
    handleAppCommandEnterKeyDown(composing.event, { managedByViewScope: true, getSaveHandler: () => handler });
    assert.deepEqual(composing.result(), { prevented: false, stopped: true });
  }
  assert.equal(saves, 0);

  for (const key of ['Enter', 'Return']) {
    const embed = makeCommandEnter({ key });
    handleAppCommandEnterKeyDown(embed.event, { managedByViewScope: false, getSaveHandler: () => handler });
    assert.deepEqual(embed.result(), { prevented: true, stopped: true });
  }
  assert.equal(saves, 2);

  for (const overlay of ['.modal-container', '.menu', '.suggestion-container', '.popover']) {
    const blocked = makeCommandEnter({}, overlay);
    handleAppCommandEnterKeyDown(blocked.event, { managedByViewScope: false, getSaveHandler: () => handler });
    assert.deepEqual(blocked.result(), { prevented: false, stopped: false });
  }
  assert.equal(saves, 2);

  for (const ignored of [{ metaKey: false }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { key: 'Escape' }, { defaultPrevented: true }]) {
    const ev = makeCommandEnter(ignored);
    handleAppCommandEnterKeyDown(ev.event, { managedByViewScope: false, getSaveHandler: () => handler });
    assert.deepEqual(ev.result(), { prevented: false, stopped: false });
  }
  assert.equal(saves, 2);

  const repeated = makeCommandEnter({ repeat: true });
  handleAppCommandEnterKeyDown(repeated.event, { managedByViewScope: false, getSaveHandler: () => handler });
  assert.deepEqual(repeated.result(), { prevented: true, stopped: true });
  assert.equal(saves, 2);
});

function findEvent(patch:Record<string,unknown>={}) {
  let prevented=false,stopped=false;
  const event={key:'f',metaKey:true,ctrlKey:false,altKey:false,shiftKey:false,defaultPrevented:false,keyCode:70,
    currentTarget:{ownerDocument:{querySelector:()=>null}},preventDefault:()=>{prevented=true;},stopPropagation:()=>{stopped=true;},...patch};
  return {event,result:()=>({prevented,stopped})};
}
test('Command+F focuses the dashboard search through the view scope',()=>{
  let focused=0;
  assert.equal(handleScopeCommandF({},()=>()=>{focused++;}),false);
  assert.equal(focused,1);
  assert.equal(handleScopeCommandF({},()=>null),undefined);
  assert.equal(handleScopeCommandF({keyCode:229},()=>()=>{focused++;}),undefined);
  assert.equal(focused,1);
});
test('embedded Command+F focuses search directly unless an overlay is open or modifiers differ',()=>{
  let focused=0;const focusSearch=()=>{focused++;};
  const ok=findEvent();handleAppCommandFKeyDown(ok.event,{managedByViewScope:false,focusSearch});
  assert.equal(focused,1);assert.deepEqual(ok.result(),{prevented:true,stopped:true});
  const managed=findEvent();handleAppCommandFKeyDown(managed.event,{managedByViewScope:true,focusSearch});
  const overlay=findEvent({currentTarget:{ownerDocument:{querySelector:()=>({})}}});handleAppCommandFKeyDown(overlay.event,{managedByViewScope:false,focusSearch});
  for(const patch of [{metaKey:false},{ctrlKey:true},{altKey:true},{shiftKey:true},{key:'g'},{keyCode:229}]){
    handleAppCommandFKeyDown(findEvent(patch).event,{managedByViewScope:false,focusSearch});
  }
  assert.equal(focused,1);
});
