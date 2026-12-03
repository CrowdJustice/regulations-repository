#!/usr/bin/env node
// Builds the tracker's output into site/: the public page (index.html), its data alone (tracker.json),
// a "what's new" feed per country for the monthly email (feed-uk.xml) and the admin page (admin.html).
// The public page gets the live records from data/. The admin page gets no data at all: it reads the repository itself.
//
//   node agent/build-page.mjs [--out DIR] [--root DIR] [--fragment FILE] [--demo-signup yes]
//
// --fragment also writes the public page without the <html> wrapper, for previews that add their own.
// --demo-signup shows the email sign-up in a preview before the HubSpot form exists; it sends nothing.

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createStore } from './lib/store.mjs';
import { feedItems, buildFeed } from './lib/feed.mjs';

const agentDir = import.meta.dirname;
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const root = path.resolve(args.root ?? path.join(agentDir, '..'));
const outDir = path.resolve(args.out ?? path.join(root, 'site'));
const cfg = JSON.parse(await readFile(path.join(agentDir, 'config.json'), 'utf8'));
const store = createStore(root);

// Replaces the block between "/* NAME:START ... NAME:END */" in a page with real content.
function fill(text, name, content) {
  const block = new RegExp(`/\\* ${name}:START[\\s\\S]*?${name}:END \\*/`);
  if (!block.test(text)) throw new Error(`There is no ${name} block to fill.`);
  return text.replace(block, () => `/* ${name}:START */\n${content}\n  /* ${name}:END */`);
}

// ---- The public page ----

const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
const data = { built_at: new Date().toISOString(), countries: {}, records: [] };

// The date of the last run, so the page can say when it was last checked even on a day with nothing new.
const logDir = path.join(root, 'data', 'log');
const runFiles = (await readdir(logDir).catch(() => [])).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
if (runFiles.length) data.checked = runFiles.at(-1).slice(0, 10);

// The email sign-up appears for a country only once its HubSpot form is named in config.json.
const digest = cfg.digest ?? {};
const forms = Object.fromEntries(Object.entries(digest.forms ?? {}).filter(([, id]) => id));
if (args['demo-signup']) data.digest = { demo: true, privacy_url: digest.privacy_url };
else if (digest.portal_id && Object.keys(forms).length) data.digest = { portal_id: digest.portal_id, forms, subscription_id: digest.subscription_id || undefined, privacy_url: digest.privacy_url };
// Where the newest data lives. A copy of the page on another website (legl.com) reads it, so it never goes stale.
// On GitHub the repository names itself. A demo preview stays as built.
if (!args['demo-signup']) data.latest_url = `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY ?? cfg.repo}/published/tracker.json`;

for (const [code, country] of Object.entries(cfg.countries)) {
  // A country marked "public": false in config.json is still checked every day, but is not shown yet.
  if (country.public === false) continue;
  const records = (await store.loadRecords(code)).filter((r) => r.status === 'live');
  if (!records.length) continue;
  const regulators = [...new Set((await store.loadSources(code)).filter((s) => s.enabled).map((s) => s.regulator))];
  data.countries[code] = {
    name: country.name,
    adj: country.adjective,
    sources: list(regulators),
    applies_to: Object.fromEntries(Object.entries(cfg.applies_to[code]).map(([key, v]) => [key, { label: v.label, ...(v.chip ? { chip: v.chip } : {}), ...(v.includes ? { includes: v.includes } : {}) }])),
  };
  for (const r of records) {
    data.records.push({
      id: r.id, country: r.country, status: r.status, regulator: r.regulator, topic: r.topic, stage: r.stage, title: r.title,
      summary: r.summary, what_changes: r.what_changes, applies_to: r.applies_to, who_it_applies_to: r.who_it_applies_to,
      dates: r.dates, source: r.source, last_checked: r.last_checked,
    });
  }
}

// "<" is escaped so no record text can close the script tag.
const json = JSON.stringify(data, null, 1).replace(/</g, '\\u003c');
const fragment = fill(await readFile(path.join(root, 'web', 'index.html'), 'utf8'), 'TRACKER-DATA', `  var DATA = ${json};`);

// The design is written as a fragment (title, styles, then the page). A website needs the full document around it.
const stylesEnd = fragment.indexOf('</style>') + '</style>'.length;
const about = 'Changes to legal regulation that affect law firms: what changed, who it applies to and when. Checked against official sources.';
const publicPage = [
  '<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
  `<meta name="description" content="${about}">`,
  // Once the tracker has an address: tell search engines which copy is the real one, and give shared links a title and summary.
  ...(digest.site_url ? [
    `<link rel="canonical" href="${digest.site_url}">`,
    '<meta property="og:type" content="website">', '<meta property="og:site_name" content="Legl">',
    '<meta property="og:title" content="Legl regulation tracker">', `<meta property="og:description" content="${about}">`,
    `<meta property="og:url" content="${digest.site_url}">`, '<meta name="twitter:card" content="summary">',
  ] : []),
  fragment.slice(0, stylesEnd), '</head>', '<body>', fragment.slice(stylesEnd).trim(), '</body>', '</html>', '',
].join('\n');

// ---- The admin page ----

const checks = (await readFile(path.join(agentDir, 'lib', 'checks.mjs'), 'utf8')).replace(/^export /gm, '');
let script = await readFile(path.join(root, 'web', 'admin.js'), 'utf8');
// On GitHub the repository names itself, so moving or renaming it needs no change here.
script = fill(script, 'TRACKER-CONFIG', `  var CONFIG = ${JSON.stringify({ repo: process.env.GITHUB_REPOSITORY ?? cfg.repo, branch: cfg.branch })};`);
script = fill(script, 'TRACKER-CHECKS', checks);
script = `\n${script.replace(/<\/script/gi, '<\\/script')}\n`;

// Only this exact script may run on the admin page, and it may only talk to GitHub.
const policy = [
  "default-src 'none'", `script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`,
  "style-src 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com',
  'connect-src https://api.github.com https://raw.githubusercontent.com', "base-uri 'none'", "form-action 'none'",
].join('; ');
const shell = await readFile(path.join(root, 'web', 'admin.html'), 'utf8');
const slot = /<script>[\s\S]*?TRACKER-ADMIN-SCRIPT[\s\S]*?<\/script>/;
if (!slot.test(shell) || !shell.includes('<!-- TRACKER-CSP -->')) throw new Error('web/admin.html is missing its script or policy placeholder.');
const adminPage = shell
  .replace('<!-- TRACKER-CSP -->', `<meta http-equiv="Content-Security-Policy" content="${policy}">`)
  .replace(slot, () => `<script>${script}</script>`);

await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, 'index.html'), publicPage);
await writeFile(path.join(outDir, 'admin.html'), adminPage);
// The same data on its own, for a website that wants to show the tracker in its own design.
// ---- The "what's new" feeds ----

const today = new Date().toISOString().slice(0, 10);
const runs = [];
for (const file of runFiles.slice(-60)) runs.push(...[].concat(JSON.parse(await readFile(path.join(logDir, file), 'utf8'))));
const feeds = {};
for (const [code, country] of Object.entries(cfg.countries)) {
  if (!data.countries[code]) continue;
  const items = feedItems({ runs, records: await store.loadRecords(code), country: code, today });
  feeds[code] = items.length;
  await writeFile(path.join(outDir, `feed-${code}.xml`), buildFeed({ items, country: code, name: country.name, adjective: country.adjective, labels: cfg.applies_to[code], siteUrl: digest.site_url, today }));
}

await writeFile(path.join(outDir, 'tracker.json'), `${JSON.stringify(data, null, 1)}\n`);
if (args.fragment) await writeFile(path.resolve(args.fragment), fragment);
console.log(`Built ${path.relative(root, outDir) || '.'}: ${data.records.length} changes across ${Object.keys(data.countries).length} ${Object.keys(data.countries).length === 1 ? 'country' : 'countries'}, plus the data, the email feeds (${Object.entries(feeds).map(([c, n]) => `${c}: ${n}`).join(', ')}) and the admin page.`);
