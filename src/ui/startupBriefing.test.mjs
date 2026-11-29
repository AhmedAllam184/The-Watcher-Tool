import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  categoryLabel,
  relativeTime,
  renderCountry,
  safeUrl,
} from './startupBriefing.js';

const source = readFileSync(
  new URL('./startupBriefing.js', import.meta.url),
  'utf8',
);
const css = readFileSync(
  new URL('./styles/startup-briefing.css', import.meta.url),
  'utf8',
);

// Minimal DOM stand-in: enough for renderCountry.
class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.textContent = '';
    this.className = '';
    this.attrs = {};
    this.handlers = {};
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  addEventListener(type, fn) {
    this.handlers[type] = fn;
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
}
const doc = { createElement: (tag) => new FakeNode(tag) };
const flat = (n) => [
  n,
  ...n.children.flatMap((c) => (typeof c === 'string' ? [] : flat(c))),
];

test('relativeTime formats minutes, hours and days', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  assert.equal(relativeTime('2026-11-29T11:55:00Z', now), '5 min ago');
  assert.equal(relativeTime('2026-11-29T09:00:00Z', now), '3 h ago');
  assert.equal(relativeTime('2026-11-25T12:00:00Z', now), '4 d ago');
  assert.equal(relativeTime('bad', now), '');
});

test('safeUrl allows only http(s)', () => {
  assert.equal(safeUrl('https://a.test'), 'https://a.test');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl(undefined), null);
});

test('categoryLabel falls back to NEWS', () => {
  assert.equal(categoryLabel('quake'), 'QUAKE');
  assert.equal(categoryLabel('???'), 'NEWS');
});

test('renderCountry shows the empty state', () => {
  const node = renderCountry(doc, { code: 'EG', name: 'Egypt', items: [] });
  assert.ok(
    flat(node).some((n) => n.textContent === 'No major news reported in the last 24 h'),
  );
});

test('renderCountry renders safe links that open in a new tab', () => {
  const node = renderCountry(
    doc,
    {
      code: 'SA',
      name: 'Saudi Arabia',
      items: [
        {
          category: 'alert',
          title: 'Flood alert',
          time: '2026-11-29T11:00:00Z',
          source: 'x',
          url: 'https://x.test',
        },
        {
          category: 'news',
          title: 'No link',
          time: '2026-11-29T11:00:00Z',
          source: 'y',
          url: 'javascript:1',
        },
      ],
    },
    Date.parse('2026-11-29T12:00:00Z'),
  );
  const links = flat(node).filter((n) => n.tag === 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].target, '_blank');
  assert.match(links[0].rel, /noopener/);
});

test('modal source is an accessible dialog with Escape, backdrop, X and focus trap', () => {
  assert.match(source, /setAttribute\('role', 'dialog'\)/);
  assert.match(source, /aria-labelledby/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /event\.target === backdrop/);
  assert.match(source, /event\.key !== 'Tab'/);
  assert.match(source, /by Ahmed Allam/);
  assert.match(source, /Latest that matters/);
  assert.doesNotMatch(source, /innerHTML/);
});

test('mobile layout has a 48px close target and bottom card', () => {
  assert.match(css, /max-width: 768px/);
  assert.match(css, /width: 48px/);
  assert.match(css, /align-items: flex-end/);
});

test('items are tappable buttons with detail, source link and Show on map', () => {
  const shown = [];
  const node = renderCountry(
    doc,
    {
      code: 'EG',
      name: 'Egypt',
      items: [
        {
          category: 'quake',
          title: 'M4.0 earthquake - near Asyut',
          summary: 'Depth 10 km',
          time: '2026-11-29T11:00:00Z',
          source: 'USGS',
          url: 'https://u.test',
          lat: 27.1,
          lon: 31.2,
        },
        { category: 'news', title: 'No point', time: '2026-11-29T11:00:00Z' },
      ],
      sky: [
        {
          category: 'space',
          title: '2 Starlink satellites over Egypt right now',
          time: '2026-11-29T11:00:00Z',
          source: 'CelesTrak orbital data',
          lat: 26,
          lon: 30,
        },
      ],
    },
    Date.parse('2026-11-29T12:00:00Z'),
    { onShowOnMap: (item) => shown.push(item.title) },
  );
  const nodes = flat(node);
  const toggles = nodes.filter((n) => n.className === 'sb-toggle');
  assert.equal(toggles.length, 3);
  assert.equal(toggles[0].tag, 'button');
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'false');
  toggles[0].handlers.click();
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'true');
  const maps = nodes.filter((n) => n.textContent === 'Show on map');
  assert.equal(maps.length, 2); // the news item without a point has none
  maps[0].handlers.click();
  assert.deepEqual(shown, ['M4.0 earthquake - near Asyut']);
  const links = nodes.filter((n) => n.tag === 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].textContent, 'Open source');
  assert.ok(nodes.some((n) => n.textContent === 'Depth 10 km'));
});

test('Sky & space still renders when there are no news items', () => {
  const node = renderCountry(doc, {
    code: 'EG',
    name: 'Egypt',
    items: [],
    sky: [{ category: 'space', title: 'Sat', time: '2026-11-29T11:00:00Z' }],
  });
  const nodes = flat(node);
  assert.ok(nodes.some((n) => n.textContent === 'Sky & space'));
  assert.ok(nodes.some((n) => n.className === 'sb-empty'));
});

test('Show on map closes the popup and dispatches watcher:fly-to', () => {
  assert.match(source, /watcher:fly-to/);
  assert.match(source, /dispatchEvent/);
  assert.match(source, /onEnableLayer/);
  assert.match(source, /installBriefingTriggers/);
});

test('renderCountry renders multiple informative links and ignores unsafe URLs', () => {
  const node = renderCountry(
    doc,
    {
      code: 'EG',
      name: 'Egypt',
      items: [
        {
          category: 'fire',
          title: '5 active fires in Egypt — Cairo',
          time: '2026-11-29T11:00:00Z',
          source: 'NASA FIRMS',
          links: [
            { label: 'NASA FIRMS map', url: 'https://firms.modaps.eosdis.nasa.gov/map/' },
            { label: 'Search fire news', url: 'https://news.google.com/search?q=Egypt+fire' },
            { label: 'Bad', url: 'javascript:alert(1)' },
          ],
          lat: 30.04,
          lon: 31.24,
        },
      ],
      sky: [],
    },
    Date.parse('2026-11-29T12:00:00Z'),
  );
  const links = flat(node).filter((n) => n.tag === 'a');
  assert.deepEqual(
    links.map((a) => a.textContent),
    ['NASA FIRMS map', 'Search fire news'],
  );
});
