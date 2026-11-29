import { readFileSync } from 'node:fs';

import { decodeRing, polygonsContain } from '../../src/data/adminBoundaries.js';

/**
 * Real country borders for the startup briefing, from the bundled Natural
 * Earth admin-0 pack (src/data/local_data/natural_earth/countries.json, which
 * ships in the Docker image with the rest of src/). Only the countries the
 * briefing covers are decoded, once, on first use.
 */

const COUNTRIES_URL = new URL(
  '../../src/data/local_data/natural_earth/countries.json',
  import.meta.url,
);
const REGIONS_URL = new URL(
  '../../src/data/local_data/natural_earth/states_provinces.json',
  import.meta.url,
);
const WANTED = Object.freeze(['EG', 'SA']);
/** Coast margin for aircraft and satellites: about 22 km. */
export const SKY_MARGIN_DEG = 0.2;

let borders = null;
let regions = null;

function polygonBox(polygons) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [outer] of polygons)
    for (const [x, y] of outer) {
      if (x < west) west = x;
      if (x > east) east = x;
      if (y < south) south = y;
      if (y > north) north = y;
    }
  return [west, south, east, north];
}

export function loadBorders() {
  if (borders) return borders;
  const pack = JSON.parse(readFileSync(COUNTRIES_URL, 'utf8'));
  const decimals = pack.meta?.decimals ?? 3;
  const next = new Map();
  for (const feature of pack.features ?? []) {
    if (!WANTED.includes(feature.iso2)) continue;
    const polygons = feature.polygons.map((poly) =>
      poly.map((ring) => decodeRing(ring, decimals)),
    );
    next.set(feature.iso2, { polygons, box: polygonBox(polygons) });
  }
  borders = next;
  return borders;
}

function segmentDistanceSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len
    ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len))
    : 0;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

function nearOutline(polygons, lat, lon, margin) {
  const limit = margin * margin;
  for (const [outer] of polygons) {
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i, i += 1) {
      const [ax, ay] = outer[j];
      const [bx, by] = outer[i];
      if (
        lon < Math.min(ax, bx) - margin ||
        lon > Math.max(ax, bx) + margin ||
        lat < Math.min(ay, by) - margin ||
        lat > Math.max(ay, by) + margin
      )
        continue;
      if (segmentDistanceSq(lon, lat, ax, ay, bx, by) <= limit) return true;
    }
  }
  return false;
}

/**
 * Whether a point is inside the country's real border. With `margin` (degrees)
 * a point just outside the border, such as over the sea, also counts.
 * Unknown country codes never match.
 */
export function inCountry(code, lat, lon, { margin = 0 } = {}) {
  const entry = loadBorders().get(code);
  if (!entry || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const [west, south, east, north] = entry.box;
  if (
    lat < south - margin ||
    lat > north + margin ||
    lon < west - margin ||
    lon > east + margin
  )
    return false;
  if (polygonsContain(entry.polygons, lat, lon)) return true;
  return margin > 0 && nearOutline(entry.polygons, lat, lon, margin);
}

/**
 * Decode Natural Earth admin-1 governorates/provinces for Egypt and Saudi
 * Arabia, once, on first use.
 */
export function loadRegions() {
  if (regions) return regions;
  const pack = JSON.parse(readFileSync(REGIONS_URL, 'utf8'));
  const defaultDecimals = pack.meta?.decimals ?? 3;
  const next = new Map(WANTED.map((code) => [code, []]));
  for (const feature of pack.features ?? []) {
    if (!WANTED.includes(feature.iso2)) continue;
    const decimals = feature.d ?? defaultDecimals;
    const polygons = feature.polygons.map((poly) =>
      poly.map((ring) => decodeRing(ring, decimals)),
    );
    const rawName = String(feature.nameEn || feature.name || '').trim();
    const name = rawName.replace(/^`+/, '');
    if (!name) continue;
    next.get(feature.iso2).push({
      name,
      polygons,
      box: polygonBox(polygons),
    });
  }
  regions = next;
  return regions;
}

/**
 * Return the governorate/province name containing (lat, lon) inside `code`,
 * or null when outside all admin-1 polygons (e.g. offshore).
 */
export function regionOf(code, lat, lon) {
  const list = loadRegions().get(code);
  if (!list || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  for (const region of list) {
    const [west, south, east, north] = region.box;
    if (lat < south || lat > north || lon < west || lon > east) continue;
    if (polygonsContain(region.polygons, lat, lon)) return region.name;
  }
  return null;
}
