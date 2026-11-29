import * as satellite from 'satellite.js';
import { WATCHER_USER_AGENT } from './common/userAgent.js';
import { SKY_MARGIN_DEG, inCountry, regionOf } from './briefingBorders.js';
import { matchNearbyPlant } from './briefingPlants.js';

/**
 * "Latest that matters" startup briefing for Egypt and Saudi Arabia, served at
 * GET /api/briefing. Free, keyless sources only:
 *
 *   - GDELT DOC 2.0 headlines (accidents, attacks, alerts, ...), per country.
 *   - USGS 2.5+ weekly earthquake feed, filtered to each country's box.
 *   - The app's own /api/conflicts route (ACLED or GDELT events), via loopback.
 *
 * Results are cached for 10 minutes. A failing source never fails the route:
 * the other sources still answer, and the last good value of the failing one
 * is kept (GDELT answers 429 on shared hosts). `sources` reports each status.
 *
 *   -> {generatedAt, countries:[{code,name,items}], sources:[{name,status}]}
 *
 * @returns {import('vite').Plugin}
 */

export const BRIEFING_TTL_MS = 10 * 60_000;
export const SOURCE_TIMEOUT_MS = 6_000;
export const MAX_ITEMS_PER_COUNTRY = 8;
export const MAX_SKY_ITEMS = 6;
export const GDELT_DEADLINE_MS = 8_000;
/** The app's own routes (military, conflicts) can take ~10 s on a cold start. */
export const LOCAL_TIMEOUT_MS = 20_000;
/** A briefing with a failed source is rebuilt sooner. */
export const PARTIAL_TTL_MS = 60_000;
export const ALLOWED_HOURS = Object.freeze([6, 24, 48]);
export const DEFAULT_HOURS = 24;
const WEEK_MS = 7 * 24 * 3_600_000;
const WINDOW_MS = 24 * 3_600_000;
const GDELT_GAP_MS = 5_300;
const GDELT_DOC_URL = 'https://api.gdeltproject.org/api/v2/doc/doc';
const USGS_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
const RSS_FEEDS = Object.freeze([
  Object.freeze({
    name: 'BBC World',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
  }),
  Object.freeze({
    name: 'BBC Middle East',
    url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml',
  }),
  Object.freeze({
    name: 'Al Jazeera',
    url: 'https://www.aljazeera.com/xml/rss/all.xml',
  }),
]);
const TERMS =
  '(accident OR crash OR attack OR explosion OR missile OR drone OR alert OR warning OR fire OR flood OR protest OR killed)';

export function normalizeHours(raw) {
  if (raw === null || raw === undefined || raw === '') return DEFAULT_HOURS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_HOURS;
  if (n <= 6) return 6;
  if (n <= 24) return 24;
  return 48;
}

export const COUNTRIES = Object.freeze([
  Object.freeze({
    code: 'EG',
    name: 'Egypt',
    query: `Egypt ${TERMS} sourcelang:english`,
    bbox: Object.freeze([24.7, 22, 36.9, 31.7]),
    view: Object.freeze({ lat: 26.8, lon: 30.8, height: 1_700_000 }),
  }),
  Object.freeze({
    code: 'SA',
    name: 'Saudi Arabia',
    query: `("Saudi Arabia" OR Saudi) ${TERMS} sourcelang:english`,
    bbox: Object.freeze([34.5, 16.3, 55.7, 32.2]),
    view: Object.freeze({ lat: 24.0, lon: 45.0, height: 2_300_000 }),
  }),
]);

const CATEGORY_WEIGHT = Object.freeze({
  conflict: 60,
  accident: 50,
  alert: 45,
  fire: 40,
  quake: 35,
  news: 20,
  unusual: 55,
  military: 30,
  space: 25,
});
const SEVERE_WORDS =
  /\b(killed|dead|death|deaths|dies|died|missile|attack|explosion|blast|drone|crash|collapse|flood|wildfire|casualt\w*|injur\w*)\b/i;

/** Pick a category from a headline. */
export function categorize(title) {
  const t = String(title || '').toLowerCase();
  if (
    /\b(missile|drone|attack|airstrike|strike|shelling|militants?|war)\b/.test(
      t,
    )
  )
    return 'conflict';
  if (/\b(crash|accident|collision|collapse|derail\w*|killed in)\b/.test(t))
    return 'accident';
  if (/\b(fire|blaze|wildfire)\b/.test(t)) return 'fire';
  if (/\b(earthquake|quake)\b/.test(t)) return 'quake';
  if (/\b(alert|warning|flood|storm|sandstorm|heatwave|evacuat\w*)\b/.test(t))
    return 'alert';
  return 'news';
}

const toMs = (time) => {
  const ms = Date.parse(time);
  return Number.isFinite(ms) ? ms : 0;
};

const normTitle = (title) =>
  String(title || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Score an item: severity first, with recency (hours old) as the tie-break. */
export function scoreItem(item, now) {
  const ageH = Math.max(0, (now - toMs(item.time)) / 3_600_000);
  const recency = Math.max(0, 24 - ageH); // 0..24
  const severity =
    (CATEGORY_WEIGHT[item.category] ?? 10) +
    (SEVERE_WORDS.test(item.title) ? 15 : 0) +
    Math.min(20, Number(item.weight) || 0);
  return severity + recency;
}

/** Drop items without a title and duplicates by normalised title. */
export function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = normTitle(item?.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Merge item lists: drop items older than 24 h, rank by severity then
 * recency, dedupe, cap to `max`. The internal `weight` field is not returned.
 */
export function mergeItems(
  lists,
  { now = Date.now(), max = MAX_ITEMS_PER_COUNTRY, windowMs = WINDOW_MS } = {},
) {
  const fresh = lists
    .flat()
    .filter((item) => item && toMs(item.time) >= now - windowMs);
  return dedupeItems(
    fresh
      .map((item) => ({ item, score: scoreItem(item, now) }))
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => item),
  )
    .slice(0, max)
    .map(({ weight: _weight, ...item }) => item);
}

/** GDELT "20261129T101500Z" to ISO, or null. */
export function gdeltTime(seendate) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(
    String(seendate || ''),
  );
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

export function itemsFromGdeltDoc(json) {
  const articles = Array.isArray(json?.articles) ? json.articles : [];
  const items = [];
  for (const a of articles) {
    const time = gdeltTime(a?.seendate);
    const title = String(a?.title ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!time || !title) continue;
    const url = /^https?:\/\//i.test(a.url ?? '') ? a.url : undefined;
    const domain = String(a.domain || 'GDELT').slice(0, 60);
    items.push({
      category: categorize(title),
      title: title.slice(0, 200),
      time,
      source: domain,
      ...(url
        ? {
            url,
            urlLabel:
              domain && domain !== 'GDELT'
                ? `Read on ${domain}`
                : 'Read article',
          }
        : {}),
    });
  }
  return items;
}

export function inBox(lat, lon, [west, south, east, north]) {
  return lat >= south && lat <= north && lon >= west && lon <= east;
}

const always = () => true;
const googleNewsSearchUrl = (query) =>
  `https://news.google.com/search?q=${encodeURIComponent(query)}`;
const firmsMapUrl = (lat, lon) =>
  `https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${lon.toFixed(3)},${lat.toFixed(3)},10z`;
const adsbExchangeUrl = ({ hex, lat, lon }) => {
  const cleanHex = String(hex ?? '')
    .trim()
    .replace(/[^0-9a-f]/gi, '');
  if (cleanHex) return `https://globe.adsbexchange.com/?icao=${cleanHex}`;
  return `https://globe.adsbexchange.com/?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&zoom=6`;
};
const gpsJamUrl = (lat, lon) =>
  `https://gpsjam.org/?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&z=6`;
const noradFromTle = (line1) => {
  const m = /^1\s+(\d{1,6})/.exec(String(line1 ?? ''));
  return m ? m[1] : null;
};

const hostLabel = (href) => {
  try {
    return new URL(href).hostname.replace(/^www\./i, '');
  } catch {
    return 'news';
  }
};

/**
 * Extract a readable headline from a news article URL slug when the event feed
 * only supplies a generic category + URL (e.g. GDELT Event Database).
 */
export function headlineFromUrl(href) {
  try {
    const parsed = new URL(String(href ?? ''));
    const segments = parsed.pathname
      .split('/')
      .map((s) => decodeURIComponent(s).trim())
      .filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      let seg = segments[i]
        .replace(/\.(html?|php|aspx?|jsp)$/i, '')
        .replace(/^\d+[-_]+/, '')
        .replace(/[-_]+\d+$/, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const words = seg.split(' ').filter((w) => /[a-zA-Z\p{L}]{2,}/u.test(w));
      if (words.length >= 4 && seg.length >= 20 && seg.length <= 180) {
        return seg.charAt(0).toUpperCase() + seg.slice(1);
      }
    }
    return null;
  } catch {
    return null;
  }
}

const titleCaseActor = (actor) =>
  String(actor ?? '')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

const COUNTRY_MENTION = Object.freeze({
  EG: /\b(egypt\w*|cairo|sinai|suez|giza|luxor|aswan|rafah|port said|ismailia|sharm el[- ]sheikh|hurghada)\b/i,
  SA: /\b(saudi\w*|riyadh|jeddah|makkah|mecca|madinah|medina|dammam|khobar|dhahran|jubail|yanbu|jazan|jizan|najran|abha|aramco|houthi\w*|hawiyah|abqaiq)\b/i,
});
const FOREIGN_POLITICS_NOISE =
  /\b(senate|congress|democrat\w*|republican\w*|schumer|pelosi|mcconnell|white house|capitol hill|gop|nfl|nba|mlb|oscar|grammy|box office)\b/i;
const INCIDENT_WORDS =
  /\b(attack\w*|clash\w*|strike\w*|airstrike\w*|missile\w*|drone\w*|bomb\w*|blast\w*|explos\w*|kill\w*|dead|death\w*|fire\w*|inferno|blaze|tanker|crash\w*|shelling|raid\w*|militant\w*|terror\w*|hostage\w*|shoot\w*|gunfire|war|troops|military|soldier\w*|police|arrest\w*|protest\w*|riot\w*|intercept\w*|artillery|weapon\w*|border|vessel|ship|hijack\w*|quake|earthquake|flood\w*|collapse\w*|security|defence|defense|crisis|emergency|evacuat\w*)\b/i;

function isRelevantGdeltConflict({ code, headline, actors }) {
  const actorText = actors.join(' ');
  const combined = `${headline || ''} ${actorText}`;
  const countryRe = code ? COUNTRY_MENTION[code] : null;
  if (
    FOREIGN_POLITICS_NOISE.test(combined) &&
    (!countryRe || !countryRe.test(combined))
  ) {
    return false;
  }
  if (
    /\b(united states|u\.s\.|senate|congress)\b/i.test(actorText) &&
    countryRe &&
    !countryRe.test(combined)
  ) {
    return false;
  }
  if (headline && !INCIDENT_WORDS.test(headline)) {
    return false;
  }
  return true;
}

const decodeXmlEntities = (text) =>
  String(text ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();

/** Parse RSS 2.0 XML into briefing items. Pure, zero external dependencies. */
export function itemsFromRss(xml, sourceName) {
  const items = [];
  const raw = String(xml ?? '');
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRe.exec(raw)) !== null) {
    const block = match[1];
    const tag = (name) => {
      const m = new RegExp(
        `<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`,
        'i',
      ).exec(block);
      return m ? decodeXmlEntities(m[1]) : '';
    };
    const title = tag('title');
    const link = tag('link');
    const desc = tag('description');
    const pubDate = tag('pubDate');
    const ms = Date.parse(pubDate);
    if (!title || !Number.isFinite(ms)) continue;
    const url = /^https?:\/\//i.test(link) ? link : undefined;
    items.push({
      category: categorize(title),
      title: title.slice(0, 200),
      ...(desc ? { summary: desc.slice(0, 240) } : {}),
      time: new Date(ms).toISOString(),
      source: sourceName,
      ...(url ? { url, urlLabel: `Read on ${hostLabel(url)}` } : {}),
    });
  }
  return items;
}

export function itemsFromUsgs(
  json,
  bbox,
  within = always,
  { minMag = 3, countryView = null } = {},
) {
  const features = Array.isArray(json?.features) ? json.features : [];
  const items = [];
  for (const f of features) {
    const [lon, lat] = f?.geometry?.coordinates ?? [];
    const p = f?.properties ?? {};
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !p.time) continue;
    if (bbox && !inBox(lat, lon, bbox)) continue;
    if (!(p.mag >= minMag) || !within(lat, lon)) continue;
    const url = /^https?:\/\//i.test(p.url ?? '')
      ? p.url
      : googleNewsSearchUrl(`earthquake ${p.place || ''}`.trim());
    items.push({
      category: 'quake',
      title: `M${Number(p.mag).toFixed(1)} earthquake${p.place ? ` - ${p.place}` : ''}`,
      time: new Date(p.time).toISOString(),
      source: 'USGS',
      url,
      urlLabel: /^https?:\/\/earthquake\.usgs\.gov/i.test(url)
        ? 'USGS report'
        : 'Search news',
      lat: countryView?.lat ?? lat,
      lon: countryView?.lon ?? lon,
      layer: 'earthquakes',
      flyHeight: countryView?.height ?? 400_000,
      mapLabel: 'Show earthquakes on map',
      weight: (Number(p.mag) - minMag) * 8,
    });
  }
  return items;
}

export function itemsFromConflicts(
  json,
  within = always,
  { code = '', country = '', regionLookup = null } = {},
) {
  const events = Array.isArray(json?.events) ? json.events : [];
  const items = [];
  for (const e of events) {
    if (!Number.isFinite(e?.lat) || !Number.isFinite(e?.lon)) continue;
    if (!within(e.lat, e.lon)) continue;
    const ms = Date.parse(e.date) || Date.parse(json.fetchedAt) || 0;
    if (!ms) continue;
    const fat = Number(e.fatalities) || 0;
    const base = String(e.title || e.type || 'Conflict event').slice(0, 160);
    const region = regionLookup ? regionLookup(e.lat, e.lon) : null;

    const rawUrls = [];
    if (Array.isArray(e.urls)) {
      for (const entry of e.urls) {
        const href = typeof entry === 'string' ? entry : entry?.url;
        if (/^https?:\/\//i.test(href ?? '')) rawUrls.push(href);
      }
    }
    if (/^https?:\/\//i.test(e.url ?? '') && !rawUrls.includes(e.url))
      rawUrls.unshift(e.url);

    const headline =
      rawUrls.map(headlineFromUrl).find(Boolean) ||
      (e.notes ? String(e.notes).trim().slice(0, 220) : null);
    const actors = Array.isArray(e.actors)
      ? e.actors.map(titleCaseActor).filter(Boolean)
      : [];

    // Drop obvious machine-coded GDELT false positives (e.g. US Senate votes
    // geocoded to Alexandria, Egypt because of Alexandria, Virginia).
    if (
      !json.verified &&
      !isRelevantGdeltConflict({ code, headline, actors })
    ) {
      continue;
    }

    const details = [];
    if (headline) details.push(`What happened: ${headline}.`);
    if (actors.length) details.push(`Involving: ${actors.join(', ')}.`);
    const rawLocation =
      e.location && !/\?/.test(e.location) ? e.location : null;
    const area =
      rawLocation || [region, country].filter(Boolean).join(', ') || null;
    if (area) details.push(`Location: ${area}.`);
    const articleCount = Number(e.articles) || 0;
    if (articleCount > 0)
      details.push(
        `Cited in ${articleCount} news article${articleCount === 1 ? '' : 's'}.`,
      );
    if (!details.length)
      details.push(
        'Machine-coded from news reports; open the linked articles below for full details.',
      );

    const links = rawUrls.slice(0, 3).map((href) => ({
      label: `Read on ${hostLabel(href)}`,
      url: href,
    }));
    const searchQuery = headline
      ? headline.split(' ').slice(0, 8).join(' ')
      : [base, region, country].filter(Boolean).join(' ');
    links.push({
      label: rawUrls.length ? 'More news articles' : 'Search news articles',
      url: googleNewsSearchUrl(searchQuery),
    });

    items.push({
      category: 'conflict',
      title: fat > 0 ? `${base} (${fat} reported killed)` : base,
      summary: details.join(' '),
      time: new Date(ms).toISOString(),
      source: json.verified ? 'ACLED' : 'GDELT events (unverified)',
      url: links[0].url,
      urlLabel: links[0].label,
      links,
      weight: fat + articleCount / 2,
    });
  }
  return items;
}

const SKY_WEIGHT = Object.freeze({ unusual: 55, military: 30, space: 25 });
const EMERGENCY_SQUAWK = Object.freeze({
  7500: 'hijack',
  7600: 'radio failure',
  7700: 'emergency',
});

/**
 * Military and unusual aircraft from a readsb document ({ac:[...]}), inside a
 * box. Unusual: emergency squawk, no callsign, or an oddly low/high altitude.
 * Plain military traffic is summarised in one item plus up to two samples.
 */
export function itemsFromAircraft(
  json,
  bbox,
  country,
  nowMs,
  within = always,
  { regionLookup = null, countryView = null } = {},
) {
  const ac = Array.isArray(json?.ac) ? json.ac : [];
  const time = new Date(nowMs).toISOString();
  const inside = ac.filter(
    (a) =>
      Number.isFinite(a?.lat) &&
      Number.isFinite(a?.lon) &&
      inBox(a.lat, a.lon, bbox) &&
      within(a.lat, a.lon),
  );
  const items = [];
  const label = (a) =>
    [String(a.flight ?? '').trim() || a.hex, a.t, a.r && `(${a.r})`]
      .filter(Boolean)
      .join(' ');
  const plain = [];
  for (const a of inside) {
    const squawk = String(a.squawk ?? '');
    const alt = Number(a.alt_baro);
    let reason = null;
    if (EMERGENCY_SQUAWK[squawk])
      reason = `Squawking ${squawk} (${EMERGENCY_SQUAWK[squawk]})`;
    else if (!String(a.flight ?? '').trim()) reason = 'Flying with no callsign';
    else if (Number.isFinite(alt) && alt > 0 && alt < 1000)
      reason = `Very low altitude (${Math.round(alt)} ft)`;
    else if (Number.isFinite(alt) && alt > 50000)
      reason = `Very high altitude (${Math.round(alt)} ft)`;
    if (reason) {
      const region = regionLookup ? regionLookup(a.lat, a.lon) : null;
      items.push({
        category: 'unusual',
        title: `${label(a)} over ${region || country}`,
        summary: region ? `${reason} · Near ${region}` : reason,
        time,
        source: 'ADS-B (adsb.lol / adsb.fi)',
        url: adsbExchangeUrl({ hex: a.hex, lat: a.lat, lon: a.lon }),
        urlLabel: 'Live radar (ADS-B)',
        lat: a.lat,
        lon: a.lon,
        layer: 'military',
        flyHeight: 450_000,
        mapLabel: 'Show aircraft on map',
        weight: EMERGENCY_SQUAWK[squawk] ? 30 : 5,
      });
    } else plain.push(a);
  }
  if (plain.length) {
    const lead = plain[0];
    const region = regionLookup ? regionLookup(lead.lat, lead.lon) : null;
    const names = plain.slice(0, 3).map(label).join(', ');
    items.push({
      category: 'military',
      title: `${plain.length} military aircraft airborne over ${country}`,
      summary: region ? `${names} · Near ${region}` : names,
      time,
      source: 'ADS-B (adsb.lol / adsb.fi)',
      url: adsbExchangeUrl({ lat: lead.lat, lon: lead.lon }),
      urlLabel: 'Live radar (ADS-B)',
      lat: countryView?.lat ?? lead.lat,
      lon: countryView?.lon ?? lead.lon,
      layer: 'military',
      flyHeight: countryView?.height ?? 1_700_000,
      mapLabel: 'Show all military aircraft on map',
    });
  }
  return items;
}

/** Medium or high GPS-interference cells inside the box, worst first. */
export function itemsFromGpsJam(
  json,
  bbox,
  country,
  nowMs,
  within = always,
  { regionLookup = null, countryView = null } = {},
) {
  const cells = Array.isArray(json?.cells) ? json.cells : [];
  return cells
    .filter(
      (c) =>
        (c.level === 'high' || c.level === 'medium') &&
        Number.isFinite(c.lat) &&
        Number.isFinite(c.lon) &&
        inBox(c.lat + 0.5, c.lon + 0.5, bbox) &&
        within(c.lat + 0.5, c.lon + 0.5),
    )
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 2)
    .map((c) => {
      const lat = c.lat + 0.5;
      const lon = c.lon + 0.5;
      const region = regionLookup ? regionLookup(lat, lon) : null;
      return {
        category: 'alert',
        title: `Possible GPS interference over ${region || country}`,
        summary: `${Math.round(c.ratio * 100)}% of ${c.aircraft} aircraft report degraded GPS in this area`,
        time: new Date(nowMs).toISOString(),
        source: 'GPS-quality inference',
        url: gpsJamUrl(lat, lon),
        urlLabel: 'Open GPSJAM map',
        lat: countryView?.lat ?? lat,
        lon: countryView?.lon ?? lon,
        layer: 'gps-interference',
        flyHeight: countryView?.height ?? 1_200_000,
        mapLabel: 'Show GPS layer on map',
        weight: c.level === 'high' ? 15 : 5,
      };
    });
}

/**
 * Satellites from a TLE text group whose sub-satellite point is inside the
 * box right now. One summary item (count, up to 3 names, informative links).
 */
export function itemsFromSatellites(
  tleText,
  bbox,
  country,
  nowMs,
  label,
  within = always,
  maxSats = 800,
  { regionLookup = null, countryView = null } = {},
) {
  const lines = String(tleText ?? '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const date = new Date(nowMs);
  const gmst = satellite.gstime(date);
  const over = [];
  for (let i = 0; i + 2 < lines.length && i < 3 * maxSats; i += 3) {
    try {
      const rec = satellite.twoline2satrec(lines[i + 1], lines[i + 2]);
      const pv = satellite.propagate(rec, date);
      if (!pv?.position) continue;
      const geo = satellite.eciToGeodetic(pv.position, gmst);
      const lat = satellite.degreesLat(geo.latitude);
      const lon = satellite.degreesLong(geo.longitude);
      if (inBox(lat, lon, bbox) && within(lat, lon))
        over.push({
          name: lines[i].trim(),
          norad: noradFromTle(lines[i + 1]),
          lat,
          lon,
        });
    } catch {
      /* one bad element set is skipped */
    }
  }
  if (!over.length) return [];
  const lead = over[0];
  const region = regionLookup ? regionLookup(lead.lat, lead.lon) : null;
  const isStarlink = String(label).toLowerCase() === 'starlink';
  const links = [];
  if (isStarlink) {
    links.push({
      label: 'Starlink live map',
      url: 'https://satellitemap.space/',
    });
  }
  if (lead.norad) {
    links.push({
      label: `Track ${lead.name} on N2YO`,
      url: `https://www.n2yo.com/satellite/?s=${lead.norad}`,
    });
    if (!isStarlink) {
      links.push({
        label: 'Orbit info (Heavens-Above)',
        url: `https://www.heavens-above.com/satinfo.aspx?satid=${lead.norad}`,
      });
    }
  }
  const primary = links[0] ?? {
    label: 'CelesTrak live',
    url: 'https://celestrak.org/cesium/orbit-viz.php',
  };
  const names = over
    .slice(0, 3)
    .map((s) => s.name)
    .join(', ');
  return [
    {
      category: 'space',
      title: `${over.length} ${label} satellite${over.length === 1 ? '' : 's'} over ${country} right now`,
      summary: region ? `${names} · Passing over ${region}` : names,
      time: date.toISOString(),
      source: 'CelesTrak orbital data',
      url: primary.url,
      urlLabel: primary.label,
      ...(links.length > 1 ? { links } : {}),
      lat: countryView?.lat ?? lead.lat,
      lon: countryView?.lon ?? lead.lon,
      layer: label === 'military' ? 'military-satellites' : 'satellites',
      flyHeight: Math.max(countryView?.height ?? 2_400_000, 2_400_000),
      mapLabel: 'Show satellites on map',
    },
  ];
}

async function getJson(fetchImpl, url, init = {}) {
  const res = await fetchImpl(url, {
    ...init,
    headers: { 'User-Agent': WATCHER_USER_AGENT, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return JSON.parse(await res.text());
}

const topCounts = (counts, limit = 4) =>
  [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);

const strongestFire = (list) =>
  list.reduce((a, f) => ((f.frp ?? 0) > (a.frp ?? 0) ? f : a));

const fireAcqMs = (f) => {
  const d = String(f?.acqDate ?? '').trim();
  const t = String(f?.acqTime ?? '')
    .trim()
    .padStart(4, '0');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{4}$/.test(t)) return null;
  const ms = Date.parse(`${d}T${t.slice(0, 2)}:${t.slice(2, 4)}:00Z`);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * High-confidence or high-intensity fires (>= 10 MW FRP or high confidence),
 * filtering out routine low-intensity agricultural smoke and background noise.
 */
const isIncidentFire = (f) => {
  if (Number(f?.frp) >= 10) return true;
  const raw = String(f?.confidence ?? '')
    .trim()
    .toLowerCase();
  if (raw === 'h' || raw === 'high') return true;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 75;
};

/**
 * New incident-worthy active fires (NASA FIRMS) inside a country:
 * excludes routine industrial/refinery/oil-gas plant flares and low-intensity
 * background heat, keeping only high-confidence or >= 10 MW detections within
 * the requested time window.
 */
export function itemsFromFires(
  json,
  bbox,
  country,
  nowMs,
  within = always,
  {
    regionLookup = null,
    plantLookup = null,
    countryView = null,
    windowMs = WINDOW_MS,
  } = {},
) {
  const cutoff = nowMs - windowMs;
  const fires = (Array.isArray(json?.fires) ? json.fires : []).filter((f) => {
    if (!Number.isFinite(f?.lat) || !Number.isFinite(f?.lon)) return false;
    if (!inBox(f.lat, f.lon, bbox) || !within(f.lat, f.lon)) return false;
    if (plantLookup && plantLookup(f.lat, f.lon)) return false;
    if (!isIncidentFire(f)) return false;
    const acq = fireAcqMs(f);
    if (acq !== null && acq < cutoff) return false;
    return true;
  });
  if (!fires.length) return [];

  const regions = new Map();
  let newestMs = 0;
  const enriched = fires.map((f) => {
    const region = regionLookup ? regionLookup(f.lat, f.lon) : null;
    if (region) regions.set(region, (regions.get(region) ?? 0) + 1);
    const acq = fireAcqMs(f);
    if (acq && acq > newestMs) newestMs = acq;
    return { ...f, region };
  });

  const sorted = [...enriched].sort((a, b) => (b.frp ?? 0) - (a.frp ?? 0));
  const points = sorted.slice(0, 60).map((f) => {
    const frpStr =
      Number.isFinite(f.frp) && f.frp > 0 ? `${f.frp.toFixed(1)} MW` : '';
    const label = [f.region || country, frpStr].filter(Boolean).join(' · ');
    const timeStr = f.acqDate
      ? `${f.acqDate}${f.acqTime ? ` ${String(f.acqTime).padStart(4, '0')} UTC` : ''}`
      : '';
    return {
      lat: f.lat,
      lon: f.lon,
      label,
      detail: [
        f.region ? `Area: ${f.region}` : null,
        frpStr ? `Intensity: ${frpStr}` : null,
        timeStr ? `Detected: ${timeStr}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });

  const lead = sorted[0];
  const topAreas = topCounts(regions, 4);
  const headlineAreas = topAreas
    .slice(0, 2)
    .map(([name]) => name)
    .join(', ');
  const areaBreakdown = topAreas.length
    ? `Areas: ${topAreas.map(([name, n]) => `${name} (${n})`).join(', ')}`
    : 'High-intensity satellite fire detections';
  const peakNote =
    Number.isFinite(lead.frp) && lead.frp > 0
      ? ` · Peak: ${lead.frp.toFixed(1)} MW${lead.region ? ` (${lead.region})` : ''}`
      : '';
  const mapUrl = firmsMapUrl(lead.lat, lead.lon);
  const newsUrl = googleNewsSearchUrl(
    [country, 'fire', topAreas[0]?.[0]].filter(Boolean).join(' '),
  );
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const midLon = (Math.min(...lons) + Math.max(...lons)) / 2;
  const spanDeg = Math.max(
    Math.max(...lats) - Math.min(...lats),
    Math.max(...lons) - Math.min(...lons),
  );
  const fitHeight = Math.max(
    180_000,
    Math.min(
      countryView?.height ?? 1_700_000,
      Math.round(spanDeg * 180_000) + 250_000,
    ),
  );
  return [
    {
      category: 'fire',
      title: `${enriched.length} significant new fire${enriched.length === 1 ? '' : 's'} in ${country}${headlineAreas ? ` — ${headlineAreas}` : ''}`,
      summary: `${areaBreakdown}${peakNote} · Excludes routine industrial/oil-gas flares`,
      time: new Date(newestMs || nowMs).toISOString(),
      source: 'NASA FIRMS',
      url: mapUrl,
      urlLabel: 'NASA FIRMS map',
      links: [
        { label: 'NASA FIRMS map', url: mapUrl },
        { label: 'Search fire news', url: newsUrl },
      ],
      lat: midLat,
      lon: midLon,
      flyHeight: fitHeight,
      points,
      mapLabel:
        enriched.length === 1
          ? 'Show this fire on map'
          : `Show these ${enriched.length} fires on map`,
      weight: 6,
    },
  ];
}

export const newState = () => ({
  gdelt: new Map(),
  rss: [],
  usgs: null,
  conflicts: new Map(),
  sky: new Map(),
  skyItems: new Map(),
  fires: null,
  lastGdeltAt: 0,
});

/** Settles with `promise`, or with `fallback` once `ms` has passed. */
function withDeadline(promise, ms, fallback) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

const strictIn = (code) => (lat, lon) => inCountry(code, lat, lon);
const skyIn = (code) => (lat, lon) =>
  inCountry(code, lat, lon, { margin: SKY_MARGIN_DEG });
const regionIn = (code) => (lat, lon) => regionOf(code, lat, lon);
const plantIn = (code) => (lat, lon) => matchNearbyPlant(code, lat, lon);

/**
 * Build the briefing. `state` keeps last-good values between calls so a failed
 * source reuses its previous result. Sources run side by side; the slow GDELT
 * pair is cut off after GDELT_DEADLINE_MS and whatever finished is returned.
 */
export async function buildBriefing({
  fetchImpl = fetch,
  now = Date.now,
  state = newState(),
  localGet = null,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  hours = DEFAULT_HOURS,
} = {}) {
  const safeHours = normalizeHours(hours);
  const windowMs = safeHours * 3_600_000;
  const gdeltSpan = `${safeHours}h`;
  const conflictDays = safeHours > 24 ? 7 : 1;

  // GDELT DOC allows about one request per 5 s: run the countries in order.
  const gdeltStatus = [];
  const gdeltTask = async () => {
    for (const c of COUNTRIES) {
      const wait = state.lastGdeltAt + GDELT_GAP_MS - now();
      if (state.lastGdeltAt && wait > 0) await sleep(wait);
      state.lastGdeltAt = now();
      const url = `${GDELT_DOC_URL}?${new URLSearchParams({
        query: c.query,
        mode: 'artlist',
        format: 'json',
        timespan: gdeltSpan,
        maxrecords: '40',
        sort: 'datedesc',
      })}`;
      try {
        state.gdelt.set(
          c.code,
          itemsFromGdeltDoc(await getJson(fetchImpl, url)),
        );
        gdeltStatus.push('ok');
      } catch {
        gdeltStatus.push(state.gdelt.has(c.code) ? 'stale' : 'failed');
      }
    }
  };
  const gdeltSource = async () => {
    await withDeadline(gdeltTask(), GDELT_DEADLINE_MS, null);
    // Countries that did not answer in time count as failed or stale.
    const done = [...gdeltStatus];
    for (const c of COUNTRIES.slice(done.length))
      done.push(state.gdelt.has(c.code) ? 'stale' : 'failed');
    return {
      name: 'gdelt-news',
      status: done.every((st) => st === 'ok')
        ? 'ok'
        : done.every((st) => st === 'failed')
          ? 'failed'
          : done.includes('ok')
            ? 'partial'
            : 'stale',
    };
  };

  const rssSource = async () => {
    const settled = await Promise.all(
      RSS_FEEDS.map(async (feed) => {
        try {
          const res = await fetchImpl(feed.url, {
            headers: { 'User-Agent': WATCHER_USER_AGENT },
            signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return itemsFromRss(await res.text(), feed.name);
        } catch {
          return null;
        }
      }),
    );
    const fresh = settled.filter(Array.isArray).flat();
    if (fresh.length) {
      state.rss = fresh;
      return {
        name: 'world-rss',
        status: settled.every(Array.isArray) ? 'ok' : 'partial',
      };
    }
    return {
      name: 'world-rss',
      status: state.rss.length ? 'stale' : 'failed',
    };
  };

  const usgsSource = async () => {
    try {
      state.usgs = await getJson(fetchImpl, USGS_URL);
      return { name: 'usgs-earthquakes', status: 'ok' };
    } catch {
      return {
        name: 'usgs-earthquakes',
        status: state.usgs ? 'stale' : 'failed',
      };
    }
  };

  const conflictSource = async () => {
    const results = await Promise.all(
      COUNTRIES.map(async (c) => {
        try {
          state.conflicts.set(
            c.code,
            itemsFromConflicts(
              await localGet(
                `/api/conflicts?days=${conflictDays}&bbox=${c.bbox.join(',')}`,
              ),
              strictIn(c.code),
              { code: c.code, country: c.name, regionLookup: regionIn(c.code) },
            ),
          );
          return true;
        } catch {
          return false; // last good kept
        }
      }),
    );
    const okCount = results.filter(Boolean).length;
    return {
      name: 'conflict-events',
      status:
        okCount === COUNTRIES.length
          ? 'ok'
          : okCount
            ? 'partial'
            : state.conflicts.size
              ? 'stale'
              : 'failed',
    };
  };

  const skySources = async () => {
    const statuses = [];
    const t0 = now();
    const read = async (name, path, text) => {
      try {
        const body = await localGet(path, { text });
        statuses.push({ name, status: 'ok' });
        if (body) state.sky.set(name, body);
        return body;
      } catch {
        statuses.push({
          name,
          status: state.sky.has(name) ? 'stale' : 'failed',
        });
        return state.sky.get(name) ?? null;
      }
    };
    const [mil, gps, tle, stations, starlink] = await Promise.all([
      read('military-aircraft', '/api/military', false),
      read('gps-jam', '/api/gps-jam?window=6', false),
      read('military-satellites', '/api/celestrak/military', true),
      read('space-stations', '/api/celestrak/stations', true),
      read('starlink-satellites', '/api/celestrak/starlink', true),
    ]);
    for (const c of COUNTRIES) {
      const within = skyIn(c.code);
      const regionLookup = regionIn(c.code);
      const countryView = c.view;
      const sats = (text, label, max) =>
        text
          ? itemsFromSatellites(text, c.bbox, c.name, t0, label, within, max, {
              regionLookup,
              countryView,
            })
          : [];
      state.skyItems.set(c.code, [
        ...(mil
          ? itemsFromAircraft(mil, c.bbox, c.name, t0, within, {
              regionLookup,
              countryView,
            })
          : []),
        ...(gps
          ? itemsFromGpsJam(gps, c.bbox, c.name, t0, within, {
              regionLookup,
              countryView,
            })
          : []),
        ...sats(tle, 'military'),
        ...sats(stations, 'space station'),
        ...sats(starlink, 'Starlink', 12_000),
      ]);
    }
    return statuses;
  };

  // FIRMS needs a key: without one the route answers 503 and is left out.
  const firesSource = async () => {
    try {
      state.fires = await localGet('/api/firms');
      return { name: 'nasa-firms', status: 'ok' };
    } catch {
      return state.fires ? { name: 'nasa-firms', status: 'stale' } : null;
    }
  };

  const [gdelt, rss, usgs, conflicts, sky, fires] = await Promise.all([
    gdeltSource(),
    rssSource(),
    usgsSource(),
    localGet ? conflictSource() : null,
    localGet ? skySources() : [],
    localGet ? firesSource() : null,
  ]);
  const sources = [gdelt, rss, usgs, ...(conflicts ? [conflicts] : []), ...sky];
  if (fires) sources.push(fires);

  const t = now();
  const countries = COUNTRIES.map((c) => {
    const quakes = state.usgs
      ? itemsFromUsgs(state.usgs, c.bbox, strictIn(c.code))
      : [];
    const countryRss = state.rss.filter((item) =>
      COUNTRY_MENTION[c.code]?.test(`${item.title} ${item.summary ?? ''}`),
    );
    const countryFires = state.fires
      ? itemsFromFires(state.fires, c.bbox, c.name, t, strictIn(c.code), {
          regionLookup: regionIn(c.code),
          plantLookup: plantIn(c.code),
          countryView: c.view,
          windowMs,
        })
      : [];
    let items = mergeItems(
      [
        state.gdelt.get(c.code) ?? [],
        countryRss,
        quakes,
        state.conflicts.get(c.code) ?? [],
        countryFires,
      ],
      { now: t, windowMs },
    );
    if (!items.length)
      items = mergeItems([quakes], {
        now: t,
        max: 2,
        windowMs: WEEK_MS,
      }).map((item) => ({ ...item, title: `Past week: ${item.title}` }));
    return {
      code: c.code,
      name: c.name,
      items,
      sky: mergeItems([state.skyItems.get(c.code) ?? []], {
        now: t,
        max: MAX_SKY_ITEMS,
        windowMs,
      }),
    };
  });

  const worldQuakes = state.usgs
    ? itemsFromUsgs(state.usgs, null, always, { minMag: 5.5 })
    : [];
  const worldItems = mergeItems([state.rss, worldQuakes], {
    now: t,
    max: MAX_ITEMS_PER_COUNTRY,
    windowMs,
  });
  countries.push({
    code: 'WORLD',
    name: 'World News',
    items: worldItems,
    sky: [],
  });

  return {
    generatedAt: new Date(t).toISOString(),
    hours: safeHours,
    countries,
    sources,
  };
}

/** Plugin factory. `fetchImpl`/`now` are injectable for tests. */
export function briefingProxy({ fetchImpl = fetch, now = Date.now } = {}) {
  const state = newState();
  const cacheByHours = new Map();
  const inFlightByHours = new Map();

  const install = (server) => {
    server.middlewares.use('/api/briefing', async (req, res) => {
      const send = (status, obj) => {
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(obj));
      };
      try {
        if (req.method && req.method !== 'GET' && req.method !== 'HEAD')
          return send(405, { error: 'method not allowed' });
        const parsed = new URL(String(req.url || '/'), 'http://localhost');
        const hours = normalizeHours(parsed.searchParams.get('hours'));
        const cached = cacheByHours.get(hours);
        if (cached && now() - cached.at < cached.ttl)
          return send(200, cached.body);
        const port = req.socket?.localPort;
        const forward = {};
        if (req.headers.cookie) forward.cookie = req.headers.cookie;
        if (req.headers.authorization)
          forward.authorization = req.headers.authorization;
        const localGet = port
          ? async (path, { text } = {}) => {
              const r = await fetchImpl(`http://127.0.0.1:${port}${path}`, {
                headers: forward,
                signal: AbortSignal.timeout(LOCAL_TIMEOUT_MS),
              });
              if (!r.ok) throw new Error(`HTTP ${r.status}`);
              const body = await r.text();
              return text ? body : JSON.parse(body);
            }
          : null;
        let pending = inFlightByHours.get(hours);
        if (!pending) {
          pending = buildBriefing({ fetchImpl, now, state, localGet, hours })
            .then((body) => {
              // Never replace a good briefing with an entirely failed one.
              const allFailed = body.sources.every(
                (s) => s.status === 'failed',
              );
              const anyFailed = body.sources.some((s) => s.status === 'failed');
              const ttl = anyFailed ? PARTIAL_TTL_MS : BRIEFING_TTL_MS;
              const prev = cacheByHours.get(hours);
              if (!(allFailed && prev))
                cacheByHours.set(hours, { at: now(), body, ttl });
              return cacheByHours.get(hours).body;
            })
            .finally(() => {
              inFlightByHours.delete(hours);
            });
          inFlightByHours.set(hours, pending);
        }
        return send(200, await pending);
      } catch (err) {
        console.error('[briefing] request failed:', err?.name || 'error');
        const fallback = cacheByHours.get(DEFAULT_HOURS);
        if (fallback) return send(200, fallback.body);
        return send(502, { error: 'briefing unavailable', transient: true });
      }
    });
  };
  return {
    name: 'briefing-proxy',
    configureServer: install,
    configurePreviewServer: install,
  };
}
