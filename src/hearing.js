// Helps the speech recognition with Jamaican place names.
import { listedAs, PARISHES, placeKey, shelterData } from './data.js';

// Deepgram advises 20 to 50 terms, and refuses more than 500 tokens. Names like these take about one for each 2 letters.
const MAX_TERMS = 50;
const MAX_LETTERS = 800;

const TOWNS = {
  'St. Catherine': ['Portmore', 'Spanish Town', 'Old Harbour', 'Linstead'],
  'St. Andrew': ['Half Way Tree'],
  'St. Thomas': ['Morant Bay', 'Yallahs'],
  Portland: ['Port Antonio', 'Buff Bay'],
  'St. Mary': ['Port Maria', 'Annotto Bay'],
  'St. Ann': ['Ocho Rios', "St. Ann's Bay", "Brown's Town"],
  Trelawny: ['Falmouth'],
  'St. James': ['Montego Bay'],
  Hanover: ['Lucea'],
  Westmoreland: ['Savanna-la-Mar', 'Negril'],
  'St. Elizabeth': ['Black River', 'Santa Cruz'],
  Manchester: ['Mandeville', 'Christiana'],
  Clarendon: ['May Pen', 'Chapelton'],
};

const inOneList = (names) => {
  const chosen = [];
  let letters = 0;
  for (const name of new Set(names)) {
    letters += name.length + 1;
    if (chosen.length === MAX_TERMS || letters > MAX_LETTERS) break;
    chosen.push(name);
  }
  return chosen.join(',');
};

export const HINTS = inOneList([...PARISHES, ...Object.values(TOWNS).flat(), 'ODPEM']);

const byParish = new Map();
/** The parishes and main towns, then the communities that most shelters in this parish serve. */
export function hintsFor(parish) {
  if (byParish.has(parish)) return byParish.get(parish);
  const counts = new Map();
  for (const shelter of shelterData.shelters.filter((s) => s.parish === listedAs(parish))) {
    for (const place of (shelter.serves ?? '').split(/[,/&]| and /).map((p) => p.trim())) {
      if (/^[A-Z][A-Za-z' .-]{3,24}$/.test(place) && !/\b(road|proper|district|surrounding|areas?)\b/i.test(place)) counts.set(place, (counts.get(place) ?? 0) + 1);
    }
  }
  const common = [...counts].sort((a, b) => b[1] - a[1]).map(([place]) => place);
  byParish.set(parish, inOneList([...PARISHES, ...(TOWNS[parish] ?? []), ...common]));
  return byParish.get(parish);
}

/** The parish named in what the caller said, if there is only one. */
export function parishIn(spoken) {
  const said = placeKey(spoken);
  const named = PARISHES.filter((p) => said.includes(placeKey(p)));
  return named.length === 1 ? named[0] : null;
}
