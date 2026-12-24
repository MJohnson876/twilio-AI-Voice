// Active storms from the US National Hurricane Center (NHC), measured from the caller's parish.

export const LIVE_FEED = 'https://www.nhc.noaa.gov/CurrentStorms.json';
// Hurricane Melissa the night before it reached Jamaica, from the NHC archive.
export const MELISSA_FEED = 'https://www.nhc.noaa.gov/archive/activeJson/2025/CurrentStorms_2025-10-27-2356.json';
const CACHE_MS = 5 * 60 * 1000; // the feed itself is cached for five minutes
const TIMEOUT_MS = 4000; // a caller is waiting on the line

// Approximate position of each parish's main town.
export const TOWNS = {
  Kingston: [17.97, -76.79], 'St. Andrew': [18.01, -76.8], 'St. Thomas': [17.88, -76.41], Portland: [18.18, -76.45],
  'St. Mary': [18.37, -76.89], 'St. Ann': [18.44, -77.2], Trelawny: [18.49, -77.66], 'St. James': [18.47, -77.92],
  Hanover: [18.45, -78.17], Westmoreland: [18.22, -78.13], 'St. Elizabeth': [18.03, -77.85], Manchester: [18.04, -77.51],
  Clarendon: [17.97, -77.24], 'St. Catherine': [17.99, -76.95],
};

const KINDS = {
  TD: 'tropical depression', STD: 'subtropical depression', TS: 'tropical storm', STS: 'subtropical storm',
  HU: 'hurricane', PTC: 'post-tropical cyclone', PC: 'potential tropical cyclone',
};
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

export function miles([lat1, lon1], [lat2, lon2]) {
  const rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * 3959 * Math.asin(Math.sqrt(a));
}

const category = (knots) => 1 + [83, 96, 113, 137].filter((k) => knots >= k).length;

export function describeStorms(feed, parish) {
  const from = TOWNS[parish] ? [[parish, TOWNS[parish]]] : Object.entries(TOWNS);
  return feed.activeStorms
    .filter((s) => /^al/i.test(s.id)) // Atlantic basin, which includes the Caribbean
    .map((s) => {
      const knots = Number(s.intensity);
      const at = [s.latitudeNumeric, s.longitudeNumeric];
      const [nearest, distance] = from.map(([name, town]) => [name, miles(at, town)]).sort((a, b) => a[1] - b[1])[0];
      return {
        name: s.name,
        kind: KINDS[s.classification] ?? 'storm',
        ...(s.classification === 'HU' && { category: category(knots) }),
        wind_mph: Math.round((knots * 1.15078) / 5) * 5,
        distance_miles: Math.round(distance / 10) * 10,
        distance_from: nearest,
        moving: s.movementSpeed ? `${COMPASS[Math.round(s.movementDir / 45) % 8]} at ${s.movementSpeed} miles per hour` : 'hardly moving',
        updated_at: s.lastUpdate,
      };
    })
    .sort((a, b) => a.distance_miles - b.distance_miles);
}

function createReader(url, fetch, now) {
  let cached;
  return async (parish) => {
    try {
      if (!cached || now() - cached.at > CACHE_MS) {
        const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const feed = await res.json();
        if (!Array.isArray(feed.activeStorms)) throw new Error('unexpected format');
        cached = { at: now(), feed };
      }
      return { storms: describeStorms(cached.feed, parish) };
    } catch (err) {
      console.error('Storm feed failed:', err.message);
      return { error: 'storm_information_unavailable' };
    }
  };
}

/**
 * Any feed other than the live one is a drill, so an old storm is never reported as real.
 * A drill also carries the real storms, so a caller in a real one is not misled.
 */
export function createStormWatch({ url = LIVE_FEED, fetch = globalThis.fetch, now = Date.now } = {}) {
  const live = createReader(LIVE_FEED, fetch, now);
  if (url === LIVE_FEED) return async (parish) => ({ is_drill: false, ...(await live(parish)) });
  const drill = createReader(url, fetch, now);
  return async (parish) => {
    const [pretend, real] = await Promise.all([drill(parish), live(parish)]);
    return { is_drill: true, ...pretend, real_storms_now: real.error ?? real.storms };
  };
}
