// Reads the feeds in feeds.json and writes one short news page. No packages needed.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOUR = 3_600_000;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };

const decode = (text) =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] !== '#') return NAMED[code.toLowerCase()] ?? whole;
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  });

const unwrap = (text) => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

// Feeds often encode twice, so decode, drop any tags that appear, then decode again.
export const clean = (text = '') =>
  decode(decode(unwrap(text)).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

const field = (block, name) =>
  block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? '';

function findLink(block) {
  const plain = clean(field(block, 'link'));
  if (plain) return plain;
  const links = [...block.matchAll(/<link\s([^>]*?)\/?>/gi)].map(([, attributes]) => ({
    rel: attributes.match(/rel=["']([^"']*)/i)?.[1] ?? 'alternate',
    href: attributes.match(/href=["']([^"']*)/i)?.[1] ?? '',
  }));
  return decode(links.find((link) => link.rel === 'alternate')?.href ?? '');
}

export function tidyUrl(value) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return null;
    for (const name of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(name)) url.searchParams.delete(name);
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

export function parseFeed(xml, source) {
  const blocks = xml.match(/<(item|entry)(?=[\s>])[\s\S]*?<\/\1>/gi) ?? [];
  return blocks.flatMap((block) => {
    const title = clean(field(block, 'title'));
    const url = tidyUrl(findLink(block));
    const stamp = ['pubDate', 'published', 'updated', 'dc:date'].map((name) => clean(field(block, name))).find(Boolean);
    const date = new Date(stamp ?? NaN);
    if (!title || !url || Number.isNaN(date.getTime())) return [];
    const labels = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)].map((match) => clean(match[1]));
    // The summary is only used to sort stories into topics. It is never republished.
    const hint = clean(field(block, 'description') || field(block, 'summary')).slice(0, 600);
    return [{ title, url, date, source, hint: `${labels.join(' ')} ${hint}` }];
  });
}

const STOP = new Set('a an and are as at be by for from how in is it its of on or that the this to with your you'.split(' '));
const words = (text) => new Set(text.toLowerCase().match(/[\p{L}\d]+/gu)?.filter((word) => !STOP.has(word)) ?? []);

export function sameStory(a, b) {
  if (a.url === b.url) return true;
  const one = words(a.title);
  const two = words(b.title);
  if (Math.min(one.size, two.size) < 4) return a.title.toLowerCase() === b.title.toLowerCase();
  const shared = [...one].filter((word) => two.has(word)).length;
  return shared / (one.size + two.size - shared) >= 0.6;
}

const mentions = (text, phrase) =>
  new RegExp(`(^|[^\\p{L}\\d])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\d]|$)`, 'iu').test(text);

export function rate(story, topics, now) {
  let best = { topic: null, points: 0 };
  for (const topic of topics) {
    const points = topic.words.reduce(
      (sum, word) => sum + (mentions(story.title, word) ? 3 : mentions(story.hint, word) ? 1 : 0), 0);
    if (points > best.points) best = { topic: topic.name, points };
  }
  // One passing mention in a summary is not enough to put a story under a topic.
  if (best.points < 2) best = { topic: null, points: 0 };
  const days = (now - story.date) / (24 * HOUR);
  const score = best.points && best.points + Math.max(0, 7 - days) + 2 * (story.alsoIn?.length ?? 0);
  return { ...story, topic: best.topic, score };
}

export function choose(stories, settings, now) {
  const { topics, stories: limit = 14, perSource = 3, days = 3, widest = 10, enough = 8 } = settings;
  let picked = [];
  let window = days;
  // Quiet weeks happen. Look further back until there is enough to read.
  for (; window <= widest; window += 1) {
    const recent = stories.filter((s) => s.date <= now && now - s.date <= window * 24 * HOUR).sort((a, b) => a.date - b.date);
    const merged = [];
    for (const story of recent) {
      const twin = merged.find((other) => sameStory(other, story));
      if (!twin) merged.push({ ...story, alsoIn: [] });
      else if (twin.source !== story.source && !twin.alsoIn.includes(story.source)) twin.alsoIn.push(story.source);
    }
    const count = {};
    picked = merged
      .map((story) => rate(story, topics, now))
      .filter((story) => story.topic)
      .sort((a, b) => b.score - a.score || b.date - a.date)
      .filter((story) => (count[story.source] = (count[story.source] ?? 0) + 1) <= perSource)
      .slice(0, limit);
    if (picked.length >= enough) break;
  }
  return { picked, window: Math.min(window, widest) };
}

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isoDay = (date) => date.toISOString().slice(0, 10);
const day = (date, options = { day: 'numeric', month: 'short' }) => date.toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
const fullDay = (date) => day(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const credit = (story) => {
  const others = story.alsoIn.length ? `, also in ${story.alsoIn.join(' and ')}` : '';
  return `${story.source}, ${day(story.date)}${others}`;
};

const storyHtml = (story, tag) =>
  `<article><${tag}><a href="${escape(story.url)}" rel="noopener">${escape(story.title)}</a></${tag}><p>${escape(credit(story))}</p></article>`;

export function toHtml(template, { settings, picked, window, now, editions, problems, home }) {
  const [lead, ...rest] = picked;
  const groups = settings.topics
    .map((topic) => ({ name: topic.name, items: rest.filter((story) => story.topic === topic.name) }))
    .filter((group) => group.items.length);
  const values = {
    title: escape(settings.title),
    date: escape(fullDay(now)),
    isoDate: isoDay(now),
    about: escape(`${picked.length} ${picked.length === 1 ? 'story' : 'stories'} from the last ${window} days, picked from ${settings.feeds.length} sources.`),
    lead: lead
      ? `<section class="lead" aria-label="Top story">${storyHtml(lead, 'h2')}</section>`
      : '<p class="empty">Nothing matched your topics this time. Add more words or feeds in feeds.json.</p>',
    topics: groups.map((group) => `<section><h2>${escape(group.name)}</h2>${group.items.map((s) => storyHtml(s, 'h3')).join('')}</section>`).join(''),
    editions: editions.length
      ? `<nav aria-label="Earlier editions"><h2>Earlier editions</h2><ul>${editions
          .map((name) => `<li><a href="${home ? 'editions/' : ''}${name}.html">${escape(day(new Date(name), { day: 'numeric', month: 'short', year: 'numeric' }))}</a></li>`).join('')}</ul></nav>`
      : '',
    problems: problems.length ? `<p class="problems">Could not read ${escape(problems.join(', '))} today.</p>` : '',
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]);
}

export function toMarkdown({ settings, picked, now }) {
  const lines = [`# ${settings.title}`, '', fullDay(now), ''];
  for (const topic of settings.topics) {
    const items = picked.filter((story) => story.topic === topic.name);
    if (!items.length) continue;
    lines.push(`## ${topic.name}`, '');
    for (const story of items) lines.push(`- [${story.title.replace(/[[\]]/g, '\\$&')}](<${story.url}>) (${credit(story)})`);
    lines.push('');
  }
  return lines.join('\n');
}

async function download(feed) {
  const response = await fetch(feed.url, {
    headers: { 'user-agent': 'industry-news-brief/1.0 (RSS reader)' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`error ${response.status}`);
  return parseFeed(await response.text(), feed.name);
}

async function main() {
  const root = dirname(fileURLToPath(import.meta.url));
  const settings = JSON.parse(await readFile(join(root, 'feeds.json'), 'utf8'));
  const template = await readFile(join(root, 'template.html'), 'utf8');
  const now = new Date();

  const results = await Promise.allSettled(settings.feeds.map(download));
  const problems = [];
  results.forEach((result, index) => {
    const { name } = settings.feeds[index];
    if (result.status === 'rejected') problems.push(name);
    console.log(`${name}: ${result.status === 'fulfilled' ? `${result.value.length} items` : result.reason.message}`);
  });
  if (problems.length === settings.feeds.length) throw new Error('No feed could be read, so the last edition was left alone.');

  const { picked, window } = choose(results.flatMap((result) => result.value ?? []), settings, now);
  const folder = join(root, 'site', 'editions');
  await mkdir(folder, { recursive: true });
  const today = isoDay(now);
  const editions = (await readdir(folder)).filter((name) => /^\d{4}-\d\d-\d\d\.html$/.test(name)).map((name) => name.slice(0, 10))
    .filter((name) => name !== today).sort().reverse().slice(0, 20);
  const details = { settings, picked, window, now, editions, problems };
  await writeFile(join(root, 'site', 'index.html'), toHtml(template, { ...details, home: true }));
  await writeFile(join(folder, `${today}.html`), toHtml(template, { ...details, home: false }));
  await writeFile(join(folder, `${today}.md`), toMarkdown(details));
  console.log(`Wrote ${picked.length} stories for ${today}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
