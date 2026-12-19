import type { TargetedKeyboardEvent } from 'preact';

// Keep the legacy WebKit composition fallback behind a narrow compatibility contract.
export function isImeComposition(event: { isComposing?: boolean; nativeEvent?: { isComposing?: boolean }; keyCode?: number }): boolean {
  return event.isComposing === true || event.nativeEvent?.isComposing === true || event.keyCode === 229;
}

export type DashboardEscapeAction = 'close-detail' | 'clear-project' | 'none';

export function isPlainEscape(event: {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): boolean {
  return event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

export function resolveDashboardEscape(state: { hasDetail: boolean; hasProject: boolean }): DashboardEscapeAction {
  if (state.hasDetail) return 'close-detail';
  if (state.hasProject) return 'clear-project';
  return 'none';
}

export function hasOpenObsidianOverlay(doc: Pick<Document, 'querySelector'> | null | undefined): boolean {
  return Boolean(doc?.querySelector('.modal-container, .menu, .suggestion-container, .popover'));
}

/**
 * Obsidian View.scope handler for plain Escape.
 * Returning `false` tells Obsidian's Keymap to preventDefault and stop propagation to `app.scope`
 * while still allowing Modal/Menu/Popover scopes pushed above the view scope to run first.
 */
export function handleScopeEscape(
  event: {
    defaultPrevented?: boolean;
    repeat?: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
    keyCode?: number;
  },
  onEscape: () => void,
): false | undefined {
  if (isImeComposition(event)) return undefined;
  if (!event.defaultPrevented && !event.repeat) onEscape();
  return false;
}

/**
 * DOM onKeyDown handler on `.daylight-app`.
 * - Always stops propagation (without preventDefault) during IME composition so IME cancels cleanly
 *   without triggering Obsidian's Escape handlers.
 * - When hosted inside DaylightView (`managedByViewScope: true`), lets non-composing Escape bubble to
 *   Obsidian's Keymap so pushed Menu/Modal/Popover scopes take precedence over DaylightView.scope.
 * - When embedded/standalone (`managedByViewScope: false`), handles Escape directly unless an Obsidian
 *   overlay is currently open in the document.
 */
export function handleAppEscapeKeyDown(
  event: {
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    repeat: boolean;
    defaultPrevented: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
    keyCode?: number;
    currentTarget: { ownerDocument?: Pick<Document, 'querySelector'> | null } | null;
    preventDefault: () => void;
    stopPropagation: () => void;
  },
  options: { managedByViewScope: boolean; onEscape: () => void },
): void {
  if (!isPlainEscape(event) || event.defaultPrevented) return;
  if (isImeComposition(event)) {
    event.stopPropagation();
    return;
  }
  if (options.managedByViewScope) return;
  if (hasOpenObsidianOverlay(event.currentTarget?.ownerDocument)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) options.onEscape();
}

export function isCommandEnter(event: {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): boolean {
  return Boolean(event.metaKey) && !event.ctrlKey && !event.altKey && !event.shiftKey && ['Enter', 'Return'].includes(event.key ?? '');
}

/**
 * Obsidian View.scope handler for Command+Enter while the detail sidebar is open.
 * Returns `undefined` when no sidebar is open so Obsidian handles the shortcut normally;
 * returns `false` when a sidebar is open to save (once per press) and block `app.scope`.
 */
export function handleScopeCommandEnter(
  event: {
    defaultPrevented?: boolean;
    repeat?: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
    keyCode?: number;
  },
  getSaveHandler: () => (() => void) | null | undefined,
): false | undefined {
  if (event.defaultPrevented || isImeComposition(event)) return undefined;
  const save = getSaveHandler();
  if (!save) return undefined;
  if (!event.repeat) save();
  return false;
}

/**
 * DOM onKeyDown handler on `.daylight-app` for Command+Enter.
 * - Stops propagation (without preventDefault) during IME composition when a sidebar is open.
 * - In DaylightView (`managedByViewScope: true`), lets non-composing Command+Enter bubble to
 *   Obsidian's Keymap so pushed Modal/Menu/Popover scopes win before DaylightView.scope.
 * - In embeds/standalone (`managedByViewScope: false`), invokes the sidebar save handler directly
 *   when no Obsidian overlay is open.
 */
export function handleAppCommandEnterKeyDown(
  event: {
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    repeat: boolean;
    defaultPrevented: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
    keyCode?: number;
    currentTarget: { ownerDocument?: Pick<Document, 'querySelector'> | null } | null;
    preventDefault: () => void;
    stopPropagation: () => void;
  },
  options: { managedByViewScope: boolean; getSaveHandler: () => (() => void) | null | undefined },
): void {
  if (!isCommandEnter(event) || event.defaultPrevented) return;
  const save = options.getSaveHandler();
  if (!save) return;
  if (isImeComposition(event)) {
    event.stopPropagation();
    return;
  }
  if (options.managedByViewScope) return;
  if (hasOpenObsidianOverlay(event.currentTarget?.ownerDocument)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) save();
}

export function isCommandF(event: {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): boolean {
  return Boolean(event.metaKey) && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key ?? '').toLowerCase() === 'f';
}

/**
 * Obsidian View.scope handler for Command+F: focuses the dashboard search bar.
 * Returns `undefined` when no search handler is mounted so Obsidian handles the shortcut normally;
 * returns `false` after focusing to block `app.scope`.
 */
export function handleScopeCommandF(
  event: {
    defaultPrevented?: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
    keyCode?: number;
  },
  getFocusHandler: () => (() => void) | null | undefined,
): false | undefined {
  if (event.defaultPrevented || isImeComposition(event)) return undefined;
  const focus = getFocusHandler();
  if (!focus) return undefined;
  focus();
  return false;
}

/**
 * DOM onKeyDown handler on `.daylight-app` for Command+F.
 * - In DaylightView (`managedByViewScope: true`), lets Command+F bubble to Obsidian's Keymap so
 *   pushed Modal/Menu/Popover scopes win before DaylightView.scope.
 * - In embeds/standalone (`managedByViewScope: false`), focuses the search bar directly
 *   when no Obsidian overlay is open.
 */
export function handleAppCommandFKeyDown(
  event: {
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    defaultPrevented: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
    keyCode?: number;
    currentTarget: { ownerDocument?: Pick<Document, 'querySelector'> | null } | null;
    preventDefault: () => void;
    stopPropagation: () => void;
  },
  options: { managedByViewScope: boolean; focusSearch: () => void },
): void {
  if (!isCommandF(event) || event.defaultPrevented || isImeComposition(event)) return;
  if (options.managedByViewScope) return;
  if (hasOpenObsidianOverlay(event.currentTarget?.ownerDocument)) return;
  event.preventDefault();
  event.stopPropagation();
  options.focusSearch();
}

/** Submit through the normal form path so validation and save guards still apply. */
export function submitOnCommandEnter(event:TargetedKeyboardEvent<HTMLFormElement>,blocked=false):void {
  if(!event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||!['Enter','Return'].includes(event.key)
    ||isImeComposition(event)||event.repeat||event.defaultPrevented)return;
  event.preventDefault();event.stopPropagation();
  if(blocked)return;
  const submit=event.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(!submit||submit.disabled||submit.matches(':disabled'))return;
  event.currentTarget.requestSubmit(submit);
}

export function confirmRangeOnEnter(event:TargetedKeyboardEvent<HTMLDivElement>,confirm:()=>void,blocked=false):void {
  if(blocked||!['Enter','Return'].includes(event.key)||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey
    ||isImeComposition(event)||event.repeat||event.defaultPrevented)return;
  const target=event.target as Element;
  if(target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .daylight-range-cancel, .daylight-slot'))return;
  event.preventDefault();event.stopPropagation();confirm();
}
