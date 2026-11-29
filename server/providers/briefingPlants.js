/**
 * Major industrial, refinery, petrochemical, power, steel, cement and oil/gas
 * complexes in Egypt and Saudi Arabia, used by the startup briefing to
 * distinguish satellite heat detections (NASA FIRMS) near known plants and
 * gas flares from other fire hotspots.
 *
 * Coordinates are approximate complex centres; `radiusKm` covers the facility
 * footprint and nearby flare stacks.
 */

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;

export const INDUSTRIAL_PLANTS = Object.freeze({
  EG: Object.freeze([
    {
      name: 'Suez & Ain Sokhna Industrial / Refinery Zone',
      kind: 'refinery & industrial',
      lat: 29.92,
      lon: 32.51,
      radiusKm: 28,
    },
    {
      name: 'Alexandria / El-Dekheila Steel & Amreya Refineries',
      kind: 'steel & refinery',
      lat: 31.11,
      lon: 29.82,
      radiusKm: 20,
    },
    {
      name: 'Helwan & El-Tebbin Steel / Cement Zone',
      kind: 'steel & cement',
      lat: 29.81,
      lon: 31.31,
      radiusKm: 18,
    },
    {
      name: 'Mostorod Refinery & Shubra Industrial Zone',
      kind: 'refinery',
      lat: 30.14,
      lon: 31.29,
      radiusKm: 12,
    },
    {
      name: '10th of Ramadan Industrial City',
      kind: 'industrial',
      lat: 30.3,
      lon: 31.74,
      radiusKm: 15,
    },
    {
      name: 'Sadat City Industrial Zone',
      kind: 'industrial',
      lat: 30.37,
      lon: 30.52,
      radiusKm: 15,
    },
    {
      name: 'Abu Qir Fertilizers & Idku LNG',
      kind: 'petrochemical & LNG',
      lat: 31.31,
      lon: 30.22,
      radiusKm: 18,
    },
    {
      name: 'Damietta LNG & Port Industrial Zone',
      kind: 'LNG & petrochemical',
      lat: 31.46,
      lon: 31.76,
      radiusKm: 14,
    },
    {
      name: 'Beni Suef Cement & Power Plant',
      kind: 'cement & power',
      lat: 28.92,
      lon: 31.15,
      radiusKm: 18,
    },
    {
      name: 'Assiut Oil Refinery & Cement Plants',
      kind: 'refinery & cement',
      lat: 27.18,
      lon: 31.07,
      radiusKm: 18,
    },
    {
      name: 'Gulf of Suez / Ras Shukheir Oil & Gas Fields',
      kind: 'oil & gas',
      lat: 28.14,
      lon: 33.27,
      radiusKm: 35,
    },
    {
      name: 'Western Desert Oil & Gas Fields (Matrouh)',
      kind: 'oil & gas',
      lat: 30.72,
      lon: 27.18,
      radiusKm: 55,
    },
    {
      name: 'Qena & Nagaa Hammadi Aluminum / Industrial Zone',
      kind: 'industrial',
      lat: 26.01,
      lon: 32.33,
      radiusKm: 18,
    },
    {
      name: 'Borg El Arab Industrial City',
      kind: 'industrial',
      lat: 30.87,
      lon: 29.58,
      radiusKm: 15,
    },
  ]),
  SA: Object.freeze([
    {
      name: 'Jubail Industrial & Petrochemical City',
      kind: 'petrochemical',
      lat: 27.01,
      lon: 49.62,
      radiusKm: 30,
    },
    {
      name: 'Ras Tanura & Juaymah Refinery / Terminal',
      kind: 'refinery',
      lat: 26.68,
      lon: 50.11,
      radiusKm: 22,
    },
    {
      name: 'Abqaiq & Shedgum Oil / Gas Processing',
      kind: 'oil & gas',
      lat: 25.92,
      lon: 49.68,
      radiusKm: 30,
    },
    {
      name: 'Ghawar / Uthmaniyah & Hawiyah Gas Plants',
      kind: 'oil & gas',
      lat: 25.18,
      lon: 49.35,
      radiusKm: 45,
    },
    {
      name: 'Khurais Oil Field & Processing',
      kind: 'oil & gas',
      lat: 25.07,
      lon: 48.05,
      radiusKm: 35,
    },
    {
      name: 'Safaniya & Tanajib Offshore / Coastal Oil Complex',
      kind: 'oil & gas',
      lat: 27.95,
      lon: 48.77,
      radiusKm: 35,
    },
    {
      name: 'Ras Al-Khair Industrial & Mining City',
      kind: 'industrial & mining',
      lat: 27.55,
      lon: 49.22,
      radiusKm: 22,
    },
    {
      name: 'Shaybah Oil & Gas Field',
      kind: 'oil & gas',
      lat: 22.52,
      lon: 53.98,
      radiusKm: 35,
    },
    {
      name: 'Yanbu Industrial & Refinery City',
      kind: 'refinery & petrochemical',
      lat: 24.02,
      lon: 38.22,
      radiusKm: 25,
    },
    {
      name: 'Rabigh Refinery & Petrochemical Complex',
      kind: 'refinery & petrochemical',
      lat: 22.79,
      lon: 39.03,
      radiusKm: 20,
    },
    {
      name: 'Riyadh Refinery & Industrial Cities',
      kind: 'refinery & industrial',
      lat: 24.53,
      lon: 46.88,
      radiusKm: 25,
    },
    {
      name: 'Jazan Refinery & Economic City',
      kind: 'refinery & industrial',
      lat: 17.32,
      lon: 42.38,
      radiusKm: 22,
    },
    {
      name: 'Jeddah Industrial & Shoaiba Power Complex',
      kind: 'industrial & power',
      lat: 21.39,
      lon: 39.24,
      radiusKm: 22,
    },
    {
      name: 'Qurayyah & Dammam Industrial / Power Zone',
      kind: 'power & industrial',
      lat: 26.25,
      lon: 50.02,
      radiusKm: 25,
    },
  ]),
});

export function distanceKm(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Return the nearest known industrial/energy plant within its footprint radius,
 * or null if the point is outside all listed complexes.
 */
export function matchNearbyPlant(code, lat, lon) {
  const sites = INDUSTRIAL_PLANTS[code];
  if (!sites || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  let best = null;
  let bestDist = Infinity;
  for (const site of sites) {
    const d = distanceKm(lat, lon, site.lat, site.lon);
    if (d <= site.radiusKm && d < bestDist) {
      best = site;
      bestDist = d;
    }
  }
  return best
    ? { name: best.name, kind: best.kind, distanceKm: bestDist }
    : null;
}
