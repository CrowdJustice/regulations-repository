import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedItems, buildFeed } from '../lib/feed.mjs';

const record = (id, extra = {}) => ({
  id, country: 'uk', status: 'live', regulator: 'SRA', topic: 'Sanctions', stage: 'in_force', title: `Title of ${id}`,
  summary: 'A <summary> & more.', applies_to: ['all'], source: { name: 'SRA', url: `https://example.org/${id}` }, ...extra,
});
const entry = (id, country = 'uk') => ({ id, country });
const run = (date, since, parts) => ({ date, since, published: [], updated: [], now_in_force: [], ...parts });

test('the feed holds what recent daily runs added, updated or moved into force', () => {
  const items = feedItems({
    country: 'uk', today: '2026-12-02',
    records: [record('uk-a'), record('uk-b'), record('uk-c'), record('uk-old')],
    runs: [
      run('2026-11-27', '2026-09-28', { published: [entry('uk-a')] }),
      run('2026-11-30', '2026-10-01', { updated: [entry('uk-b')] }),
      run('2026-12-01', '2026-10-02', { now_in_force: [entry('uk-c')] }),
      run('2026-10-01', '2026-08-02', { published: [entry('uk-old')] }), // more than 45 days ago
    ],
  });
  assert.deepEqual(items.map((i) => [i.record.id, i.date]), [['uk-c', '2026-12-01'], ['uk-b', '2026-11-30'], ['uk-a', '2026-11-27']]);
});

test('a run of the past, another country, and archived changes stay out', () => {
  const items = feedItems({
    country: 'uk', today: '2026-12-02',
    records: [record('uk-history'), record('uk-gone', { status: 'archived' }), record('uk-new')],
    runs: [
      run('2026-11-20', '2025-01-01', { published: [entry('uk-history')] }), // looked back two years: history
      run('2026-11-28', '2026-09-29', { published: [entry('uk-gone'), entry('au-x', 'au'), entry('uk-deleted'), entry('uk-new')] }),
    ],
  });
  assert.deepEqual(items.map((i) => i.record.id), ['uk-new']);
});

test('a change touched twice appears once, with its latest date', () => {
  const items = feedItems({
    country: 'uk', today: '2026-12-02', records: [record('uk-a')],
    runs: [run('2026-11-10', '2026-09-11', { published: [entry('uk-a')] }), run('2026-11-29', '2026-09-30', { updated: [entry('uk-a')] })],
  });
  assert.deepEqual(items.map((i) => [i.record.id, i.date]), [['uk-a', '2026-11-29']]);
});

test('the feed is valid RSS, escapes text, and links to the tracker once it has an address', () => {
  const items = [{ date: '2026-11-27', record: record('uk-a', { title: 'Fees & <costs>' }) }];
  const base = { items, country: 'uk', name: 'United Kingdom', adjective: 'UK', labels: { all: { label: 'All firms' } }, today: '2026-12-02' };
  const bare = buildFeed({ ...base, siteUrl: '' });
  assert.match(bare, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0">/);
  assert.match(bare, /<title>Fees &amp; &lt;costs&gt;<\/title>/);
  assert.match(bare, /<link>https:\/\/example.org\/uk-a<\/link>/);
  assert.match(bare, /<guid isPermaLink="false">uk-a:2026-11-27<\/guid>/);
  assert.match(bare, /<pubDate>Fri, 27 Nov 2026 07:00:00 GMT<\/pubDate>/);
  assert.match(bare, /A &lt;summary&gt; &amp; more\./);
  assert.match(bare, /Applies to <span[^>]*>All firms<\/span>/);
  assert.match(bare, /<a href="https:\/\/example.org\/uk-a"[^>]*>Fees &amp; &lt;costs&gt;<\/a>/, 'the item carries its own linked title');
  const placed = buildFeed({ ...base, siteUrl: 'https://www.legl.com/regulation-tracker' });
  assert.match(placed, /<link>https:\/\/www.legl.com\/regulation-tracker#uk-a<\/link>/);
  // Every tag that opens also closes.
  for (const tag of ['rss', 'channel', 'item', 'title', 'link', 'guid', 'pubDate', 'description']) {
    assert.equal((bare.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length, (bare.match(new RegExp(`</${tag}>`, 'g')) ?? []).length, tag);
  }
});

test('an empty month gives an empty but valid feed', () => {
  const feed = buildFeed({ items: [], country: 'au', name: 'Australia', adjective: 'Australian', labels: {}, siteUrl: '', today: '2026-12-02' });
  assert.match(feed, /<language>en-au<\/language>/);
  assert.doesNotMatch(feed, /<item>/);
});
