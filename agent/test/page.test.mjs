import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The public page, built from the real data in this repository.
const agent = path.join(import.meta.dirname, '..');
const out = mkdtempSync(path.join(tmpdir(), 'tracker-page-'));
execFileSync('node', [path.join(agent, 'build-page.mjs'), '--out', out], { encoding: 'utf8' });
const page = readFileSync(path.join(out, 'index.html'), 'utf8');
const latest = () => JSON.parse(readFileSync(path.join(out, 'tracker.json'), 'utf8'));

// The page's own check of data it is about to show, lifted out of the page.
const source = /TRACKER-USABLE:START[^\n]*\n([\s\S]*?)\/\* TRACKER-USABLE:END/.exec(page)[1];
const usable = new Function(`var STAGE = { proposed: 1, decided: 1, in_force: 1, guidance: 1 };\n${source}\nreturn usable;`)();
const withFirst = (change) => { const d = latest(); d.records[0] = { ...d.records[0], ...change }; return d; };

test('a copy of the page on another website accepts the data this repository publishes', () => {
  const d = latest();
  assert.ok(d.records.length > 0);
  assert.equal(usable(d), true);
  assert.match(page, /"latest_url": "https:\/\/raw\.githubusercontent\.com\/[^"]+\/published\/tracker\.json"/);
  assert.equal(/"built_at": "([^"]+)"/.exec(page)[1], d.built_at, 'the page and the data carry the same build time');
});

test('it refuses data that could break the page or run code on it', () => {
  assert.equal(usable(withFirst({ id: 'x"><img src=x onerror=alert(1)>' })), false, 'an id that is not plain words');
  assert.equal(usable(withFirst({ source: { name: 'SRA', url: 'javascript:alert(1)' } })), false, 'a link that is not a web address');
  assert.equal(usable(withFirst({ source: { name: 'SRA', url: 'https://x.test/"onmouseover="alert(1)' } })), false, 'a link with quotes in it');
  assert.equal(usable(withFirst({ applies_to: ['nobody'] })), false, 'a firm type the page has no label for');
  assert.equal(usable(withFirst({ stage: 'rumour' })), false, 'a stage the page does not know');
  assert.equal(usable(withFirst({ last_checked: '<b>today</b>' })), false, 'a date that is not a date');
  assert.equal(usable(withFirst({ dates: { published: '2026-13-<i>' } })), false, 'a stage date that is not a date');
  assert.equal(usable(withFirst({ what_changes: 'one line' })), false, 'changes that are not a list');
  assert.equal(usable({ ...latest(), records: [] }), false, 'no changes at all');
  assert.equal(usable({ ...latest(), built_at: undefined }), false, 'no build time');
  assert.equal(usable(null), false);
});

test('nothing from the data reaches the page without escaping', () => {
  const script = page.slice(page.indexOf('TRACKER-DATA:END'));
  assert.doesNotMatch(script, /data-open="' \+ r\.id/);
  assert.match(script, /data-open="' \+ esc\(r\.id\)/);
});
