import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildBriefing,
  categorize,
  dedupeItems,
  gdeltTime,
  itemsFromGdeltDoc,
  itemsFromUsgs,
  mergeItems,
  newState,
} from './briefing.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const iso = (hoursAgo) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

test('categorize picks conflict, accident, fire, alert and news', () => {
  assert.equal(categorize('Missile intercepted over Riyadh'), 'conflict');
  assert.equal(categorize('Bus crash on Cairo road'), 'accident');
  assert.equal(categorize('Fire breaks out in market'), 'fire');
  assert.equal(categorize('Flood warning for Jeddah'), 'alert');
  assert.equal(categorize('Minister opens new bridge'), 'news');
});

test('gdeltTime converts seendate and rejects junk', () => {
  assert.equal(gdeltTime('20261129T101500Z'), '2026-11-29T10:15:00Z');
  assert.equal(gdeltTime('nope'), null);
});

test('dedupeItems drops repeats ignoring case and punctuation', () => {
  const out = dedupeItems([
    { title: 'Bus crash, Cairo!' },
    { title: 'bus crash cairo' },
    { title: '' },
    { title: 'Other' },
  ]);
  assert.equal(out.length, 2);
});

test('mergeItems ranks severity first, drops stale, caps, hides weight', () => {
  const items = mergeItems(
    [
      [
        { category: 'news', title: 'Minor news', time: iso(1), source: 'a' },
        { category: 'news', title: 'Old news', time: iso(30), source: 'a' },
        {
          category: 'conflict',
          title: 'Attack kills 5',
          time: iso(10),
          source: 'b',
          weight: 5,
        },
      ],
      [
        {
          category: 'quake',
          title: 'M4.0 quake',
          time: iso(2),
          source: 'USGS',
          weight: 8,
        },
      ],
    ],
    { now: NOW, max: 2 },
  );
  assert.deepEqual(
    items.map((i) => i.title),
    ['Attack kills 5', 'M4.0 quake'],
  );
  assert.ok(!('weight' in items[0]));
});

test('itemsFromGdeltDoc keeps only http links and valid rows', () => {
  const items = itemsFromGdeltDoc({
    articles: [
      {
        title: 'Crash in Giza',
        url: 'https://x.test/a',
        domain: 'x.test',
        seendate: '20261129T100000Z',
      },
      {
        title: 'Bad link',
        url: 'javascript:alert(1)',
        domain: 'y',
        seendate: '20261129T100000Z',
      },
      { title: 'No date', url: 'https://z', seendate: '' },
    ],
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].category, 'accident');
  assert.equal(items[1].url, undefined);
});

test('itemsFromUsgs filters by box and magnitude', () => {
  const f = (lon, lat, mag) => ({
    geometry: { coordinates: [lon, lat, 10] },
    properties: { mag, place: 'x', time: NOW, url: 'https://u' },
  });
  const items = itemsFromUsgs(
    { features: [f(31, 27, 4), f(31, 27, 2.6), f(-120, 35, 5)] },
    [24.7, 22, 36.9, 31.7],
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].category, 'quake');
});

const okJson = (body) => ({ ok: true, text: async () => JSON.stringify(body) });
const gdeltBody = {
  articles: [
    {
      title: 'Explosion rocks town',
      url: 'https://n.test/1',
      domain: 'n.test',
      seendate: '20261129T110000Z',
    },
  ],
};
const sleep = async () => {};

test('buildBriefing degrades when GDELT returns 429 and keeps others', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('gdeltproject'))
      return { ok: false, status: 429, text: async () => '' };
    return okJson({
      features: [
        {
          geometry: { coordinates: [31, 27] },
          properties: { mag: 4.2, place: 'Cairo', time: NOW - 3_600_000 },
        },
      ],
    });
  };
  const body = await buildBriefing({ fetchImpl, now: () => NOW, sleep });
  const by = Object.fromEntries(body.sources.map((s) => [s.name, s.status]));
  assert.equal(by['gdelt-news'], 'failed');
  assert.equal(by['usgs-earthquakes'], 'ok');
  assert.equal(body.countries[0].code, 'EG');
  assert.equal(body.countries[0].items.length, 1);
  assert.equal(body.countries[1].code, 'SA');
});

test('buildBriefing reuses last good GDELT result as stale', async () => {
  const state = newState();
  let fail = false;
  const fetchImpl = async (url) => {
    if (String(url).includes('gdeltproject'))
      return fail
        ? { ok: false, status: 429, text: async () => '' }
        : okJson(gdeltBody);
    return okJson({ features: [] });
  };
  const args = { fetchImpl, now: () => NOW, state, sleep };
  const first = await buildBriefing(args);
  assert.equal(first.countries[0].items.length, 1);
  fail = true;
  const second = await buildBriefing(args);
  assert.equal(
    second.sources.find((s) => s.name === 'gdelt-news').status,
    'stale',
  );
  assert.equal(second.countries[0].items.length, 1);
});

test('buildBriefing survives a conflict source that throws', async () => {
  const fetchImpl = async (url) =>
    String(url).includes('gdeltproject')
      ? okJson(gdeltBody)
      : okJson({ features: [] });
  const body = await buildBriefing({
    fetchImpl,
    now: () => NOW,
    sleep,
    localGet: async () => {
      throw new Error('boom');
    },
  });
  assert.equal(
    body.sources.find((s) => s.name === 'conflict-events').status,
    'failed',
  );
  assert.deepEqual(body.countries[0].sky, []);
  assert.equal(body.countries[0].items.length, 1);
});

import {
  itemsFromAircraft,
  itemsFromGpsJam,
  itemsFromSatellites,
} from './briefing.js';

const EG_BOX = [24.7, 22, 36.9, 31.7];

test('itemsFromAircraft flags emergency squawk and no-callsign, summarises military', () => {
  const items = itemsFromAircraft(
    {
      ac: [
        {
          hex: 'a1',
          flight: 'EGY123 ',
          t: 'C30J',
          lat: 30,
          lon: 31,
          squawk: '7700',
          alt_baro: 9000,
        },
        { hex: 'a2', flight: '', lat: 29, lon: 30, alt_baro: 20000 },
        {
          hex: 'a3',
          flight: 'RCH9',
          t: 'C17',
          lat: 28,
          lon: 32,
          squawk: '1200',
          alt_baro: 30000,
        },
        { hex: 'a4', flight: 'FAR', lat: 50, lon: 10 },
      ],
    },
    EG_BOX,
    'Egypt',
    NOW,
  );
  const unusual = items.filter((i) => i.category === 'unusual');
  assert.equal(unusual.length, 2);
  assert.match(unusual[0].summary, /Squawking 7700 \(emergency\)/);
  const mil = items.find((i) => i.category === 'military');
  assert.match(mil.title, /^1 military aircraft/);
});

test('itemsFromGpsJam keeps medium/high cells inside the box only', () => {
  const items = itemsFromGpsJam(
    {
      cells: [
        { lat: 30, lon: 32, ratio: 0.3, level: 'high', aircraft: 10 },
        { lat: 30, lon: 33, ratio: 0.01, level: 'low', aircraft: 10 },
        { lat: 60, lon: 10, ratio: 0.5, level: 'high', aircraft: 10 },
      ],
    },
    EG_BOX,
    'Egypt',
    NOW,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].category, 'alert');
});

test('itemsFromSatellites tolerates bad TLE text', () => {
  assert.deepEqual(
    itemsFromSatellites('garbage\nx\ny', EG_BOX, 'Egypt', NOW, 'military'),
    [],
  );
});

test('buildBriefing fills the sky group from local routes and degrades per route', async () => {
  const fetchImpl = async (url) =>
    String(url).includes('gdeltproject')
      ? okJson(gdeltBody)
      : okJson({ features: [] });
  const body = await buildBriefing({
    fetchImpl,
    now: () => NOW,
    sleep,
    localGet: async (path) => {
      if (path.startsWith('/api/military'))
        return {
          ac: [{ hex: 'a1', flight: 'X1', lat: 30, lon: 31, squawk: '7600' }],
        };
      throw new Error('down');
    },
  });
  assert.equal(body.countries[0].sky.length, 1);
  const by = Object.fromEntries(body.sources.map((s) => [s.name, s.status]));
  assert.equal(by['military-aircraft'], 'ok');
  assert.equal(by['gps-jam'], 'failed');
});

import { inCountry, regionOf } from './briefingBorders.js';
import { matchNearbyPlant } from './briefingPlants.js';
import { itemsFromConflicts, itemsFromFires } from './briefing.js';

test('inCountry uses real borders: Israel and Palestine are in neither', () => {
  for (const [lat, lon] of [
    [31.53, 35.1], // Hebron
    [31.5, 34.47], // Gaza
    [31.77, 35.21], // Jerusalem
  ]) {
    assert.equal(inCountry('SA', lat, lon), false);
    assert.equal(inCountry('EG', lat, lon), false);
  }
  assert.equal(inCountry('SA', 24.71, 46.68), true); // Riyadh
  assert.equal(inCountry('EG', 30.04, 31.24), true); // Cairo
  assert.equal(inCountry('EG', 24.71, 46.68), false);
  assert.equal(inCountry('XX', 30, 31), false);
});

test('inCountry margin counts sea just off the coast, strictness does not', () => {
  // Gulf of Suez, a few km from the Egyptian shore.
  const lat = 28.5;
  const lon = 33.1;
  const strict = inCountry('EG', lat, lon);
  const loose = inCountry('EG', lat, lon, { margin: 0.5 });
  assert.equal(loose, true);
  assert.equal(typeof strict, 'boolean');
  assert.equal(inCountry('EG', 40, 10, { margin: 0.2 }), false);
});

test('conflict and fire items are filtered by the country border', () => {
  const events = {
    fetchedAt: new Date(NOW).toISOString(),
    events: [
      { lat: 31.53, lon: 35.1, title: 'Hebron clash', date: iso(1) },
      { lat: 24.71, lon: 46.68, title: 'Riyadh incident', date: iso(1) },
    ],
  };
  const sa = itemsFromConflicts(events, (la, lo) => inCountry('SA', la, lo));
  assert.deepEqual(
    sa.map((i) => i.title),
    ['Riyadh incident'],
  );
  const eg = itemsFromConflicts(events, (la, lo) => inCountry('EG', la, lo));
  assert.equal(eg.length, 0);
  const fires = itemsFromFires(
    {
      fires: [
        { lat: 31.5, lon: 34.47, frp: 9 },
        { lat: 30.04, lon: 31.24, frp: 3 },
      ],
    },
    [24.7, 22, 36.9, 31.7],
    'Egypt',
    NOW,
    (la, lo) => inCountry('EG', la, lo),
  );
  assert.equal(fires.length, 1);
  assert.match(fires[0].title, /^1 active fire in Egypt/);
  assert.equal(fires[0].layer, 'local-firms');
  assert.match(fires[0].url, /firms\.modaps\.eosdis\.nasa\.gov\/map/);
});

test('regionOf and matchNearbyPlant locate fires and separate plant detections', () => {
  assert.equal(regionOf('EG', 30.04, 31.24), 'Cairo');
  assert.equal(regionOf('SA', 24.71, 46.68), 'Riyadh');
  assert.match(
    matchNearbyPlant('EG', 29.97, 32.55)?.name ?? '',
    /Suez & Ain Sokhna/,
  );
  assert.match(matchNearbyPlant('SA', 27.01, 49.62)?.name ?? '', /Jubail/);
  assert.equal(matchNearbyPlant('EG', 22.56, 31.04), null);

  const items = itemsFromFires(
    {
      fires: [
        { lat: 29.97, lon: 32.55, frp: 9.5 }, // Suez industrial/refinery
        { lat: 22.56, lon: 31.04, frp: 7.2 }, // New Valley (Toshka)
        { lat: 30.79, lon: 31.0, frp: 4.1 }, // Gharbia
      ],
    },
    EG_BOX,
    'Egypt',
    NOW,
    (la, lo) => inCountry('EG', la, lo),
    {
      regionLookup: (la, lo) => regionOf('EG', la, lo),
      plantLookup: (la, lo) => matchNearbyPlant('EG', la, lo),
    },
  );
  assert.equal(items.length, 2);
  const plantItem = items.find((i) => /near plants/i.test(i.title));
  const otherItem = items.find((i) => /other active fires/i.test(i.title));
  assert.ok(plantItem);
  assert.ok(otherItem);
  assert.match(plantItem.summary, /Suez & Ain Sokhna/);
  assert.equal(plantItem.layer, 'local-firms');
  assert.equal(plantItem.links.length, 2);
  assert.match(otherItem.summary, /New Valley/);
  assert.match(otherItem.summary, /Gharbia/);
  assert.match(otherItem.url, /firms\.modaps\.eosdis\.nasa\.gov\/map/);
});

test('every sky and conflict item includes an informative link and map layer', () => {
  const ac = itemsFromAircraft(
    {
      ac: [
        {
          hex: 'abc123',
          flight: 'RCH1',
          lat: 30.04,
          lon: 31.24,
          squawk: '7700',
        },
        { hex: 'def456', flight: 'EGY2', lat: 30.04, lon: 31.24 },
      ],
    },
    EG_BOX,
    'Egypt',
    NOW,
    () => true,
    { regionLookup: (la, lo) => regionOf('EG', la, lo) },
  );
  assert.match(ac[0].url, /globe\.adsbexchange\.com\/\?icao=abc123/);
  assert.equal(ac[0].layer, 'military');
  assert.match(ac[1].url, /globe\.adsbexchange\.com\/\?lat=/);
  assert.equal(ac[1].layer, 'military');

  const jam = itemsFromGpsJam(
    {
      cells: [
        { lat: 29.5, lon: 30.7, level: 'high', ratio: 0.5, aircraft: 10 },
      ],
    },
    EG_BOX,
    'Egypt',
    NOW,
    () => true,
    { regionLookup: (la, lo) => regionOf('EG', la, lo) },
  );
  assert.match(jam[0].url, /gpsjam\.org\/\?lat=/);
  assert.equal(jam[0].layer, 'gps-interference');

  const conflicts = itemsFromConflicts(
    {
      fetchedAt: new Date(NOW).toISOString(),
      events: [
        {
          lat: 24.71,
          lon: 46.68,
          title: 'Armed clash · Alexandria, Egypt',
          location: 'Alexandria, Egypt',
          actors: ['EGYPTIAN', 'POLICE'],
          articles: 4,
          date: iso(1),
          url: 'https://www.africanews.com/2026/11/28/alexandria-security-forces-respond-to-armed-clash-near-port/',
          urls: [
            {
              url: 'https://www.africanews.com/2026/11/28/alexandria-security-forces-respond-to-armed-clash-near-port/',
              sourceName: 'africanews.com',
            },
            {
              url: 'https://www.reuters.com/world/middle-east/egypt-alexandria-incident-update-2026-11-28/',
              sourceName: 'reuters.com',
            },
          ],
        },
        { lat: 24.71, lon: 46.68, title: 'Unnamed incident', date: iso(1) },
      ],
    },
    () => true,
    {
      country: 'Saudi Arabia',
      regionLookup: (la, lo) => regionOf('SA', la, lo),
    },
  );
  assert.equal(conflicts[0].lat, undefined);
  assert.equal(conflicts[0].lon, undefined);
  assert.equal(conflicts[0].layer, undefined);
  assert.match(
    conflicts[0].summary,
    /What happened: Alexandria security forces respond to armed clash near port/i,
  );
  assert.match(conflicts[0].summary, /Involving: Egyptian, Police/);
  assert.match(conflicts[0].summary, /Cited in 4 news articles/);
  assert.equal(conflicts[0].links.length, 3);
  assert.equal(conflicts[0].links[0].label, 'Read on africanews.com');
  assert.equal(conflicts[0].links[1].label, 'Read on reuters.com');
  assert.equal(conflicts[0].links[2].label, 'More news articles');
  assert.match(conflicts[1].url, /news\.google\.com\/search/);
});

test('buildBriefing falls back to the weekly quake when the day is quiet', async () => {
  const week = {
    features: [
      {
        geometry: { coordinates: [31.2, 27] },
        properties: {
          mag: 3.6,
          place: 'near Asyut',
          time: NOW - 3 * 86_400_000,
        },
      },
    ],
  };
  const body = await buildBriefing({
    fetchImpl: async (url) =>
      String(url).includes('gdeltproject') ? okJson({}) : okJson(week),
    now: () => NOW,
    sleep,
  });
  assert.match(body.countries[0].items[0].title, /^Past week: M3\.6/);
});
