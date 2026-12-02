// The "what's new" feed: one per country, in RSS. HubSpot reads it once a month and emails whatever is new.
//
// An item is a change the daily check added, updated or moved into force in the last weeks.
// Changes loaded by a run of the past are left out: they are history, not news.

const STAGE = { proposed: 'Proposed', decided: 'Decided', in_force: 'In force', guidance: 'Guidance' };
const DAY = 864e5;

const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const cdata = (s) => `<![CDATA[${String(s).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

// What goes in the feed, newest first: one entry per change, dated by the last run that touched it.
//   runs      every run from data/log, each { date, since, published, updated, now_in_force }
//   records   the country's records
//   today     YYYY-MM-DD
//   keepDays  how far back the feed reaches; longer than a month, so a monthly email never misses a day
//   pastDays  a run that looked back further than this was a run of the past
export function feedItems({ runs, records, country, today, keepDays = 45, pastDays = 90 }) {
  const live = new Map(records.filter((r) => r.status === 'live').map((r) => [r.id, r]));
  const latest = new Map();
  for (const run of runs) {
    if (!run.date || days(run.date, today) > keepDays || days(run.date, today) < 0) continue;
    if (run.since && days(run.since, run.date) > pastDays) continue;
    for (const entry of [...(run.published ?? []), ...(run.updated ?? []), ...(run.now_in_force ?? [])]) {
      if (entry.country && entry.country !== country) continue;
      if (!live.has(entry.id)) continue;
      if (!latest.has(entry.id) || latest.get(entry.id) < run.date) latest.set(entry.id, run.date);
    }
  }
  return [...latest].map(([id, date]) => ({ date, record: live.get(id) }))
    .sort((a, b) => (a.date === b.date ? (a.record.id < b.record.id ? -1 : 1) : a.date < b.date ? 1 : -1));
}

// The feed itself. siteUrl is where the tracker lives; until it has an address, items link to the official source.
export function buildFeed({ items, country, name, adjective, labels, siteUrl, today }) {
  const home = siteUrl || 'https://www.legl.com';
  const stamp = (date) => new Date(`${date}T07:00:00Z`).toUTCString();
  const entries = items.map(({ date, record: r }) => {
    const applies = r.applies_to.map((key) => labels[key]?.label ?? key).join(', ');
    const body = `<p><strong>${esc(STAGE[r.stage] ?? r.stage)}</strong> · ${esc(r.regulator)}</p><p>${esc(r.summary)}</p><p>Applies to: ${esc(applies)}</p>`;
    return [
      '  <item>',
      `    <title>${esc(r.title)}</title>`,
      `    <link>${esc(siteUrl ? `${siteUrl}#${r.id}` : r.source.url)}</link>`,
      `    <guid isPermaLink="false">${esc(`${r.id}:${date}`)}</guid>`,
      `    <pubDate>${stamp(date)}</pubDate>`,
      `    <category>${esc(r.topic)}</category>`,
      `    <description>${cdata(body)}</description>`,
      '  </item>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '<channel>',
    `  <title>${esc(`Legl regulation tracker: ${name}`)}</title>`,
    `  <link>${esc(home)}</link>`,
    `  <description>${esc(`Changes to ${adjective} legal regulation that affect law firms.`)}</description>`,
    `  <language>${country === 'au' ? 'en-au' : 'en-gb'}</language>`,
    `  <lastBuildDate>${stamp(today)}</lastBuildDate>`,
    ...entries,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}
