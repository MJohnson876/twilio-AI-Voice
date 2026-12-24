// Recent earthquakes near Jamaica from the US Geological Survey (USGS). These are always real, never part of the drill.
import { miles, TOWNS } from './storms.js';

const DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 60 * 1000;
const TIMEOUT_MS = 4000; // a caller is waiting on the line
const FEED = 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=18.1&longitude=-77.3&maxradiuskm=400&minmagnitude=3&orderby=time';
// Strong and close enough that shelter buildings may be damaged.
const STRONG = 5.5;
const CLOSE_MILES = 100;

// We have no feed of tsunami warnings, so say so every time.
const TSUNAMI = 'I cannot check tsunami warnings. If you are near the sea and felt strong shaking, go to high ground now, and listen to the radio.';

const inJamaica = (options) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Jamaica', ...options });
const dayOf = (at) => inJamaica({ month: 'long', day: 'numeric' }).format(at);
function timeOf(at, now) {
  const time = inJamaica({ hour: 'numeric', minute: '2-digit' }).format(at).replace(/\s/g, ' ');
  const day = dayOf(at) === dayOf(now) ? 'today' : dayOf(at) === dayOf(now - DAY_MS) ? 'yesterday' : `on ${dayOf(at)}`;
  return `at ${time} ${day}`;
}

function sayQuakes(quakes, now) {
  if (!quakes.length) {
    return `The U S Geological Survey lists no earthquake of magnitude 3 or more near Jamaica in the last three days. A new one takes some minutes to appear, and small ones can be missing. ${TSUNAMI}`;
  }
  const tell = (q) => `magnitude ${q.magnitude.toFixed(1)}, about ${q.distance_miles} miles from ${q.distance_from}, ${timeOf(q.at, now)}`;
  const [latest] = quakes;
  const strongest = quakes.reduce((a, b) => (b.magnitude > a.magnitude ? b : a));
  return `This is live news, not simulated. The latest earthquake near Jamaica listed by the U S Geological Survey was ${tell(latest)}. `
    + `${strongest === latest ? '' : `The strongest in the last three days was ${tell(strongest)}. `}${TSUNAMI}`;
}

/** Resolves to the quakes of the last three days, newest first, measured from the parish or from the nearest one. */
export function createQuakeWatch({ fetch = globalThis.fetch, now = Date.now } = {}) {
  let cached;
  async function read() {
    if (cached && now() - cached.at <= CACHE_MS) return cached.features;
    const res = await fetch(`${FEED}&starttime=${new Date(now() - DAYS * DAY_MS).toISOString().slice(0, 19)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { features } = await res.json();
    if (!Array.isArray(features)) throw new Error('unexpected format');
    cached = { at: now(), features };
    return features;
  }
  return async (parish) => {
    try {
      const from = TOWNS[parish] ? [[parish, TOWNS[parish]]] : Object.entries(TOWNS);
      const quakes = (await read())
        .filter((f) => f.properties.type === 'earthquake' && Number.isFinite(f.properties.mag))
        .map(({ properties: p, geometry: { coordinates: [lon, lat] } }) => {
          const [nearest, distance] = from.map(([name, town]) => [name, miles([lat, lon], town)]).sort((a, b) => a[1] - b[1])[0];
          return { magnitude: p.mag, at: p.time, distance_miles: Math.max(5, Math.round(distance / 5) * 5), distance_from: nearest };
        })
        .sort((a, b) => b.at - a.at);
      return { quakes, strong_and_close: quakes.some((q) => q.magnitude >= STRONG && q.distance_miles <= CLOSE_MILES), say: sayQuakes(quakes, now()) };
    } catch (err) {
      console.error('Earthquake feed failed:', err.message);
      return { error: 'earthquake_information_unavailable', say: `I cannot check earthquake news right now. ${TSUNAMI}` };
    }
  };
}
