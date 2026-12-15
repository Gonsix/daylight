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
