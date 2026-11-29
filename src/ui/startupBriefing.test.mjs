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
    flat(node).some((n) => n.textContent === 'Nothing major in the last 24 h'),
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
