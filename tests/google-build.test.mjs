import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('desktop build reads only the Desktop client ID and secret from .env and honors explicit overrides', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'daylight-build-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'THIRD_PARTY_NOTICES.md'), '');
  writeFileSync(join(cwd, 'src/main.tsx'), 'globalThis.id = DAYLIGHT_GOOGLE_CLIENT_ID; globalThis.secret = DAYLIGHT_GOOGLE_CLIENT_SECRET; globalThis.origin = DAYLIGHT_AUTH_ORIGIN;');
  const env = { ...process.env };
  delete env.DAYLIGHT_AUTH_ORIGIN;
  delete env.DAYLIGHT_GOOGLE_CLIENT_ID;
  delete env.DAYLIGHT_GOOGLE_CLIENT_SECRET;
  const build = () => spawnSync(process.execPath, [resolve('build.mjs')], { cwd, env, encoding: 'utf8' });
  const bundle = () => {
    const result = build();
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(join(cwd, 'main.js'), 'utf8');
  };
  assert.match(bundle(), /\.id=""/);
  writeFileSync(join(cwd, '.env'), [
    'DAYLIGHT_GOOGLE_CLIENT_ID="123-local.apps.googleusercontent.com" # test',
    'DAYLIGHT_GOOGLE_CLIENT_SECRET=GOCSPX-local_desktop-value',
    'GOOGLE_CLIENT_SECRET=never-include-this',
    'DAYLIGHT_AUTH_ORIGIN=https://never-include-this.example',
  ].join('\n'));
  const local = bundle();
  assert.ok(local.includes('123-local.apps.googleusercontent.com'));
  assert.ok(!local.includes('never-include-this'));
  assert.ok(local.includes('GOCSPX-local_desktop-value'));
  env.DAYLIGHT_GOOGLE_CLIENT_SECRET = '';
  assert.match(bundle(), /\.secret=""/);
  delete env.DAYLIGHT_GOOGLE_CLIENT_SECRET;
  env.DAYLIGHT_GOOGLE_CLIENT_ID = '456-ci.apps.googleusercontent.com';
  assert.ok(bundle().includes('456-ci.apps.googleusercontent.com'));
  env.DAYLIGHT_GOOGLE_CLIENT_ID = '';
  const blank = bundle();
  assert.match(blank, /\.id=""/);
  assert.match(blank, /\.secret=""/);
  delete env.DAYLIGHT_GOOGLE_CLIENT_ID;
  writeFileSync(join(cwd, '.env'), 'DAYLIGHT_GOOGLE_CLIENT_ID=invalid');
  const invalid = build();
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /must be a Google Desktop OAuth client ID/);
  writeFileSync(join(cwd, '.env'), 'DAYLIGHT_GOOGLE_CLIENT_SECRET=GOCSPX-without-an-id-value');
  const orphan = build();
  assert.equal(orphan.status, 0, orphan.stderr);
  assert.match(orphan.stderr, /ignored: DAYLIGHT_GOOGLE_CLIENT_ID is empty/);
  assert.ok(!readFileSync(join(cwd, 'main.js'), 'utf8').includes('GOCSPX-without-an-id-value'));
});
