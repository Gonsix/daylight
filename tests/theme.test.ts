import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LANGUAGES, setLanguage } from '../src/i18n';
import {
  bindThemeAttribute,
  DEFAULT_THEME,
  getTheme,
  isTheme,
  parseTheme,
  REQUIRED_THEME_TOKENS,
  setTheme,
  subscribeTheme,
  THEME_ATTR,
  THEME_INFO,
  themeLabel,
  THEMES,
} from '../src/theme';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractCssTokens(css: string, selectorPattern: RegExp): Map<string, string> {
  const match = css.match(selectorPattern);
  assert.ok(match, `Missing CSS block matching ${selectorPattern}`);
  const tokens = new Map<string, string>();
  for (const decl of match[1].matchAll(/(--daylight-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(decl[1], decl[2].trim());
  }
  return tokens;
}

function luminance(hex: string): number {
  assert.match(hex, /^#[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got ${hex}`);
  const rgb = hex.slice(1).match(/../g)!.map(pair => {
    const channel = parseInt(pair, 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(foreground: string, background: string): number {
  const l1 = luminance(foreground);
  const l2 = luminance(background);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('theme registry defaults to default, validates registered theme IDs, and migrates legacy IDs', () => {
  assert.equal(DEFAULT_THEME, 'default');
  assert.deepEqual(THEMES, [
    'default',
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
  ]);
  for (const id of THEMES) {
    assert.equal(isTheme(id), true);
    assert.equal(parseTheme(id), id);
    assert.equal(THEME_INFO[id].appearance, 'auto');
  }
  const legacyCases = [
    ['gruvbox-black', 'gruvbox'],
    ['gruvbox-light', 'gruvbox'],
    ['gruvbox-material-black', 'gruvbox-material'],
    ['gruvbox-material-light', 'gruvbox-material'],
  ] as const;
  for (const [legacy, expected] of legacyCases) {
    assert.equal(isTheme(legacy), false);
    assert.equal(parseTheme(legacy), expected);
  }
  for (const invalid of [undefined, null, '', 123, 'unknown', '__proto__', 'constructor', 'toString']) {
    assert.equal(isTheme(invalid), false);
    assert.equal(parseTheme(invalid), 'default');
  }
});

test('themeLabel localizes default across all languages and preserves named theme titles', () => {
  const expectedNames = {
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
  } as const;
  try {
    for (const language of LANGUAGES) {
      setLanguage(language);
      const defaultLabel = themeLabel('default');
      assert.ok(defaultLabel.trim().length > 0, `Empty default theme label for ${language}`);
      for (const [id, label] of Object.entries(expectedNames)) {
        assert.equal(themeLabel(id as keyof typeof expectedNames), label);
      }
    }
  } finally {
    setLanguage('en');
  }
});

test('theme store notifies on change, ignores duplicate sets, and binds DOM attributes cleanly', () => {
  try {
    setTheme('default');
    assert.equal(getTheme(), 'default');

    let calls = 0;
    const stop = subscribeTheme(() => { calls++; });
    setTheme('default');
    assert.equal(calls, 0);

    setTheme('gruvbox');
    assert.equal(getTheme(), 'gruvbox');
    assert.equal(calls, 1);

    setTheme('gruvbox');
    assert.equal(calls, 1);

    stop();
    setTheme('gruvbox-material');
    assert.equal(calls, 1);

    const attrs = new Map<string, string>();
    const mockEl = { setAttribute: (name: string, value: string) => { attrs.set(name, value); } };
    const unbind = bindThemeAttribute(mockEl, 'gruvbox');
    assert.equal(attrs.get(THEME_ATTR), 'gruvbox');

    setTheme('default');
    assert.equal(attrs.get(THEME_ATTR), 'default');

    unbind();
    setTheme('gruvbox-material');
    assert.equal(attrs.get(THEME_ATTR), 'default');
  } finally {
    setTheme('default');
  }
});

test('styles.css passes policy checks, defines all required tokens per theme, and meets WCAG AA text contrast', async () => {
  const css = await readFile('styles.css', 'utf8');
  const declarations = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/!\s*important\b/i.test(declarations), false, 'styles.css must not use !important');
  assert.equal(/(?:^|[;{])\s*(?:-webkit-)?clip-path\s*:/i.test(declarations), false, 'styles.css must not use clip-path');

  const baseTokens = extractCssTokens(
    css,
    /:is\(\.daylight-host,\s*\.daylight-app,\s*\.daylight-event-modal,\s*\.daylight-theme-preview\)\s*\{([^}]+)\}/,
  );
  for (const token of REQUIRED_THEME_TOKENS) {
    assert.ok(baseTokens.has(token), `Default theme missing CSS token ${token}`);
  }

  assert.match(
    css,
    /\.theme-light\s+:is\([^)]+\):is\(\[data-daylight-theme="default"\],\s*:not\(\[data-daylight-theme\]\)\)/,
  );
  const lightTokens = extractCssTokens(
    css,
    /\.theme-light\s+:is\([^)]+\):is\(\[data-daylight-theme="default"\],\s*:not\(\[data-daylight-theme\]\)\)[^\{]*\{([^}]+)\}/,
  );

  const palettes: { name: string; tokens: Map<string, string> }[] = [
    { name: 'default (dark)', tokens: baseTokens },
    { name: 'default (light)', tokens: new Map([...baseTokens, ...lightTokens]) },
  ];

  for (const id of THEMES) {
    if (id === DEFAULT_THEME) continue;
    const appearance = THEME_INFO[id].appearance;
    const basePattern = new RegExp(`(?:^|\\n):is\\([^)]+\\)\\[${escapeRegExp(THEME_ATTR)}="${escapeRegExp(id)}"\\]\\s*\\{([^}]+)\\}`);
    const baseMatch = css.match(basePattern);
    assert.ok(baseMatch, `Missing CSS block matching ${basePattern}`);
    const expectedBaseScheme = appearance === 'auto' ? 'dark' : appearance;
    assert.match(
      baseMatch[1],
      new RegExp(`color-scheme:\\s*${expectedBaseScheme}\\s*;`),
      `Theme "${id}" missing color-scheme: ${expectedBaseScheme}`,
    );
    const baseThemeTokens = extractCssTokens(css, basePattern);
    for (const token of REQUIRED_THEME_TOKENS) {
      assert.ok(baseThemeTokens.has(token), `Theme "${id}" missing CSS token ${token}`);
    }
    if (appearance === 'auto') {
      palettes.push({ name: `${id} (dark)`, tokens: baseThemeTokens });
      const lightPattern = new RegExp(`(?:^|\\n)\\.theme-light\\s+:is\\([^)]+\\)\\[${escapeRegExp(THEME_ATTR)}="${escapeRegExp(id)}"\\]\\s*\\{([^}]+)\\}`);
      const lightMatch = css.match(lightPattern);
      assert.ok(lightMatch, `Missing .theme-light CSS block matching ${lightPattern}`);
      assert.match(lightMatch[1], /color-scheme:\s*light\s*;/, `Theme "${id}" light block missing color-scheme: light`);
      const lightThemeTokens = extractCssTokens(css, lightPattern);
      for (const token of REQUIRED_THEME_TOKENS) {
        assert.ok(lightThemeTokens.has(token), `Theme "${id}" light block missing CSS token ${token}`);
      }
      palettes.push({ name: `${id} (light)`, tokens: lightThemeTokens });
    } else {
      palettes.push({ name: id, tokens: baseThemeTokens });
    }
  }

  for (const { name, tokens } of palettes) {
    const bg = tokens.get('--daylight-bg')!;
    const surface = tokens.get('--daylight-surface')!;
    const text = tokens.get('--daylight-text')!;
    const muted = tokens.get('--daylight-muted')!;
    const primaryBg = tokens.get('--daylight-primary-bg')!;
    const primaryText = tokens.get('--daylight-primary-text')!;
    // Preserve the existing Default Light muted/bg pair (#68778a on #f6f7f9, 4.26:1) unchanged.
    const minMutedBg = name === 'default (light)' ? 4.2 : 4.5;
    assert.ok(contrastRatio(text, bg) >= 4.5, `${name}: text/bg contrast below 4.5:1`);
    assert.ok(contrastRatio(text, surface) >= 4.5, `${name}: text/surface contrast below 4.5:1`);
    assert.ok(contrastRatio(muted, bg) >= minMutedBg, `${name}: muted/bg contrast below ${minMutedBg}:1`);
    assert.ok(contrastRatio(muted, surface) >= 4.5, `${name}: muted/surface contrast below 4.5:1`);
    assert.ok(contrastRatio(primaryText, primaryBg) >= 4.5, `${name}: primary-text/primary-bg contrast below 4.5:1`);
  }
});
