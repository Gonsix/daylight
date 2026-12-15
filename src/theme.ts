import { useSyncExternalStore } from 'preact/compat';
import { t, type MessageKey } from './i18n';

export type ThemeAppearance = 'auto' | 'dark' | 'light';

export interface ThemeDefinition {
  readonly labelKey?: MessageKey;
  readonly label?: string;
  readonly appearance: ThemeAppearance;
}

/**
 * Registered Daylight themes.
 *
 * To add a new theme:
 * 1. Register an entry in `THEME_INFO` below.
 * 2. In `styles.css`, define all `REQUIRED_THEME_TOKENS`:
 *    - For `appearance: 'auto'`, add both `[data-daylight-theme="<id>"]` (`color-scheme: dark;`)
 *      and `.theme-light ...[data-daylight-theme="<id>"]` (`color-scheme: light;`).
 *    - For fixed `'dark'` or `'light'`, add `[data-daylight-theme="<id>"]` with matching `color-scheme`.
 * 3. Run `npm run validate` to verify token completeness and contrast ratios.
 */
export const THEME_INFO = {
  default: { labelKey: 'デフォルト', appearance: 'auto' },
  gruvbox: { label: 'GruvBox', appearance: 'auto' },
  'gruvbox-material': { label: 'GruvBox Material', appearance: 'auto' },
  solarized: { label: 'Solarized', appearance: 'auto' },
  catppuccin: { label: 'Catppuccin', appearance: 'auto' },
  nord: { label: 'Nord', appearance: 'auto' },
  'rose-pine': { label: 'Rosé Pine', appearance: 'auto' },
  'tokyo-night': { label: 'Tokyo Night', appearance: 'auto' },
  everforest: { label: 'Everforest', appearance: 'auto' },
  kanagawa: { label: 'Kanagawa', appearance: 'auto' },
  github: { label: 'GitHub', appearance: 'auto' },
  flexoki: { label: 'Flexoki', appearance: 'auto' },
} as const satisfies Record<string, ThemeDefinition>;

export type ThemeId = keyof typeof THEME_INFO;
export const THEMES = Object.keys(THEME_INFO) as ThemeId[];
export const DEFAULT_THEME: ThemeId = 'default';
export const THEME_ATTR = 'data-daylight-theme';

export const REQUIRED_THEME_TOKENS = [
  '--daylight-bg',
  '--daylight-surface',
  '--daylight-raised',
  '--daylight-border',
  '--daylight-text',
  '--daylight-muted',
  '--daylight-accent',
  '--daylight-status-todo',
  '--daylight-status-on-going',
  '--daylight-status-done',
  '--daylight-status-on-hold',
  '--daylight-status-cancelled',
  '--daylight-status-unknown',
  '--daylight-status-ink-mix',
  '--daylight-status-ink-base',
  '--daylight-kanban-todo',
  '--daylight-kanban-on-going',
  '--daylight-kanban-done',
  '--daylight-kanban-on-hold',
  '--daylight-kanban-cancelled',
  '--daylight-parent-target',
  '--daylight-today',
  '--daylight-now',
  '--daylight-warning',
  '--daylight-selection',
  '--daylight-selection-bg',
  '--daylight-selection-handle-border',
  '--daylight-selection-button-bg',
  '--daylight-selection-text',
  '--daylight-primary-bg',
  '--daylight-primary-border',
  '--daylight-primary-text',
  '--daylight-danger',
  '--daylight-danger-strong',
  '--daylight-danger-subtle',
  '--daylight-switch-track',
  '--daylight-switch-active',
  '--daylight-switch-knob-active',
  '--daylight-focus-ring',
  '--daylight-embed-border',
  '--daylight-hover-subtle',
  '--daylight-shadow-lg',
  '--daylight-shadow-sm',
  '--daylight-shadow-drawer',
] as const;

let currentTheme: ThemeId = DEFAULT_THEME;
const listeners = new Set<() => void>();

const LEGACY_THEME_ALIASES: Record<string, ThemeId> = {
  'gruvbox-black': 'gruvbox',
  'gruvbox-light': 'gruvbox',
  'gruvbox-material-black': 'gruvbox-material',
  'gruvbox-material-light': 'gruvbox-material',
};

export function isTheme(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.hasOwn(THEME_INFO, value);
}

export function parseTheme(value: unknown): ThemeId {
  if (isTheme(value)) return value;
  if (typeof value === 'string' && Object.hasOwn(LEGACY_THEME_ALIASES, value)) {
    return LEGACY_THEME_ALIASES[value];
  }
  return DEFAULT_THEME;
}

export function themeLabel(id: ThemeId): string {
  const info: ThemeDefinition = THEME_INFO[id];
  return info.labelKey ? t(info.labelKey) : (info.label ?? id);
}

export const getTheme = (): ThemeId => currentTheme;

export function setTheme(theme: ThemeId): void {
  if (theme === currentTheme) return;
  currentTheme = theme;
  for (const listener of listeners) listener();
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribeTheme, getTheme);
}

export function applyThemeAttribute(el: Pick<Element, 'setAttribute'>, theme: ThemeId = currentTheme): void {
  el.setAttribute(THEME_ATTR, theme);
}

export function bindThemeAttribute(el: Pick<Element, 'setAttribute'>, initial: ThemeId = currentTheme): () => void {
  applyThemeAttribute(el, initial);
  return subscribeTheme(() => applyThemeAttribute(el, currentTheme));
}
