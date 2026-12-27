import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { choose, clean, parseFeed, sameStory, tidyUrl, toHtml, toMarkdown } from './brief.mjs';

const now = new Date('2026-03-10T08:00:00Z');
const topics = [
  { name: 'AI in sales', words: ['AI agent'] },
  { name: 'Funding', words: ['raises'] },
];
const story = (title, hoursAgo, source = 'One', url = `https://example.com/${encodeURIComponent(title)}`) =>
  ({ title, url, source, hint: '', date: new Date(now - hoursAgo * 3_600_000) });

test('reads RSS, including CDATA, entities and tracking links', () => {
  const [item] = parseFeed(`<rss><item><title><![CDATA[Acme raises &#36;5M &amp; grows]]></title>
    <link>https://example.com/a?utm_source=rss&amp;id=2#top</link><pubDate>Tue, 10 Mar 2026 06:00:00 GMT</pubDate>
    <category>Funding</category></item></rss>`, 'One');
  assert.equal(item.title, 'Acme raises $5M & grows');
  assert.equal(item.url, 'https://example.com/a?id=2');
  assert.match(item.hint, /Funding/);
});

test('reads Atom and prefers the alternate link', () => {
  const [item] = parseFeed(`<feed><entry><title type="html">Hello &lt;b&gt;there&lt;/b&gt;</title>
    <link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/post"/>
    <updated>2026-03-10T06:00:00Z</updated></entry></feed>`, 'Two');
  assert.equal(item.url, 'https://example.com/post');
  assert.equal(item.title, 'Hello there');
});

test('drops items with no date and unsafe links', () => {
  assert.equal(tidyUrl('javascript:alert(1)'), null);
  assert.deepEqual(parseFeed('<item><title>No date</title><link>https://example.com</link></item>', 'One'), []);
});

test('spots the same story from two sources', () => {
  assert.ok(sameStory(story('Acme raises $5M to build an AI agent', 1), story('Acme raises $5M to build AI agent tools', 2)));
  assert.ok(!sameStory(story('Acme raises $5M to build an AI agent', 1), story('Globex raises $90M for warehouse robots', 2)));
});

test('merges twins, sorts into topics and leaves the rest out', () => {
  const { picked } = choose([
    story('Acme raises $5M for sales software', 5, 'One'),
    story('Acme raises $5M for sales software', 3, 'Two', 'https://two.example/x'),
    story('Why every AI agent needs a manager', 2),
    story('A recipe for soup', 1),
  ], { topics }, now);
  assert.equal(picked.length, 2);
  assert.deepEqual(picked.find((item) => item.topic === 'Funding').alsoIn, ['Two']);
});

test('looks further back on quiet days but not past the limit', () => {
  const old = story('Acme raises $5M for sales software', 24 * 6);
  assert.equal(choose([old], { topics, days: 3 }, now).picked.length, 1);
  assert.equal(choose([old], { topics, days: 3, widest: 4 }, now).picked.length, 0);
});

test('one passing mention in a summary does not place a story', () => {
  const passing = { ...story('Fix your traffic reports', 1), hint: 'A company raises an issue' };
  assert.equal(choose([passing], { topics }, now).picked.length, 0);
});

test('caps how many stories one source can have', () => {
  const many = Array.from({ length: 6 }, (_, i) => story(`Company${i} raises money for idea${i} number${i}`, i));
  assert.equal(choose(many, { topics, perSource: 2 }, now).picked.length, 2);
});

test('escapes feed text on the page and never prints summaries', async () => {
  const template = await readFile(new URL('./template.html', import.meta.url), 'utf8');
  const nasty = { ...story('Acme raises <script>alert(1)</script>', 1), hint: 'SECRET SUMMARY' };
  const settings = { title: 'Brief', topics, feeds: [{}] };
  const { picked, window } = choose([nasty], settings, now);
  const details = { settings, picked, window, now, editions: ['2026-03-09'], problems: [], home: true };
  const page = toHtml(template, details);
  assert.ok(!page.includes('<script>'));
  assert.ok(!page.includes('SECRET SUMMARY'));
  assert.ok(!page.includes('{{'));
  assert.match(page, /editions\/2026-03-09\.html/);
  assert.match(toMarkdown(details), /## Funding/);
});

test('clean handles double-encoded text', () => assert.equal(clean('Tom &amp;amp; Jerry'), 'Tom & Jerry'));
