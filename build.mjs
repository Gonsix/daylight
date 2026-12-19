import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

let localEnv;
async function fromEnv(name) {
  // CI and shell overrides win, including an explicit empty value.
  const override = process.env[name];
  if (override !== undefined) return override.trim();
  try {
    localEnv ??= parseEnv(await readFile('.env', 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    localEnv = {};
  }
  return localEnv[name]?.trim() ?? '';
}

const notices = await readFile('THIRD_PARTY_NOTICES.md', 'utf8');
const authOrigin = process.env.DAYLIGHT_AUTH_ORIGIN || '';
const desktopId = await fromEnv('DAYLIGHT_GOOGLE_CLIENT_ID');
// The Desktop app client's secret. Google does not treat it as confidential for installed apps,
// so it ships in main.js. Never use a Web application client's secret here.
let desktopSecret = await fromEnv('DAYLIGHT_GOOGLE_CLIENT_SECRET');
if (desktopId && !/^[0-9]+(?:-[a-zA-Z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(desktopId)) {
  throw new Error('DAYLIGHT_GOOGLE_CLIENT_ID must be a Google Desktop OAuth client ID');
}
if (desktopSecret && !desktopId) {
  // A secret is tied to its client ID; without a bundled ID users enter both in settings.
  console.warn('DAYLIGHT_GOOGLE_CLIENT_SECRET ignored: DAYLIGHT_GOOGLE_CLIENT_ID is empty');
  desktopSecret = '';
}
if (desktopSecret && !/^[A-Za-z0-9_-]{16,128}$/.test(desktopSecret)) {
  throw new Error('DAYLIGHT_GOOGLE_CLIENT_SECRET must be a Google Desktop OAuth client secret');
}
if (authOrigin && (new URL(authOrigin).origin !== authOrigin ||
  !/^https:\/\//.test(authOrigin) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(authOrigin))) {
  throw new Error('DAYLIGHT_AUTH_ORIGIN must be an HTTPS origin or a loopback development server');
}
const result = await build({
  entryPoints: ['src/main.tsx'], outfile: 'main.js', bundle: true,
  loader: { '.md': 'text' }, platform: 'browser', format: 'cjs', target: 'es2022', external: ['obsidian','node:http','electron'],
  define: { 'process.env.NODE_ENV': '"production"', DAYLIGHT_AUTH_ORIGIN: JSON.stringify(authOrigin),
    DAYLIGHT_GOOGLE_CLIENT_ID: JSON.stringify(desktopId), DAYLIGHT_GOOGLE_CLIENT_SECRET: JSON.stringify(desktopSecret) }, minify: true, metafile: true,
  banner: { js: `/* Daylight — built from src/main.tsx.\n\n${notices}\n*/` },
});
await mkdir('dist', { recursive: true });
await writeFile('dist/build-meta.json', JSON.stringify(result.metafile, null, 2) + '\n');
