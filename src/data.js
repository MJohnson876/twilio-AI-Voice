import { readFileSync } from 'node:fs';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

export const shelterData = load('shelters.json');
export const advice = load('advice.json');
export const demoStatus = load('demo_status.json');

export const PARISHES = [
  'Kingston', 'St. Andrew', 'St. Thomas', 'Portland', 'St. Mary', 'St. Ann', 'Trelawny',
  'St. James', 'Hanover', 'Westmoreland', 'St. Elizabeth', 'Manchester', 'Clarendon', 'St. Catherine',
];

const MAX_RESULTS = 3;
const key = (s) => String(s ?? '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/\bmount(ain)?\b|\bmtn\b/g, 'mt').replace(/[^a-z0-9]/g, '');

export const matchParish = (spoken) => PARISHES.find((p) => key(p) === key(spoken).replace(/parish$/, '')) ?? null;

// ODPEM lists Kingston and St. Andrew together.
const listedAs = (parish) => (['Kingston', 'St. Andrew'].includes(parish) ? 'Kingston & St. Andrew' : parish);

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

const places = (s) => [...(s.serves ?? '').split(/[,/&]| and /), ...(s.location ?? '').split(','), s.name]
  .map((p) => key(p.replace(/\bP\.? ?[OA]\b\.?|\b(proper|district)\b/gi, '')))
  .filter(Boolean);

// 0 is the best match. Speech recognition and the list both misspell place names, so allow near misses.
function score(shelter, wanted) {
  const names = places(shelter);
  if (names.includes(wanted)) return 0;
  if (wanted.length >= 4 && names.some((n) => n.includes(wanted))) return 1;
  const slack = wanted.length >= 9 ? 2 : 1;
  if (wanted.length >= 5 && names.some((n) => Math.abs(n.length - wanted.length) <= slack && editDistance(n, wanted) <= slack)) return 2;
  return null;
}

function search(shelters, community) {
  const wanted = key(community);
  if (!wanted) return [];
  const scored = shelters.map((s) => ({ s, rank: score(s, wanted) })).filter((m) => m.rank !== null);
  const best = Math.min(...scored.map((m) => m.rank));
  return scored
    .filter((m) => m.rank === best)
    .sort((a, b) => Boolean(a.s.alternative) - Boolean(b.s.alternative))
    .map((m) => ({ ...m.s, ...(best === 2 && { spelling_differs: true }) }));
}

// We have no map positions, so "nearby" means that both shelters serve one of the same communities.
function sharesPlace(shelter, others) {
  const served = (s) => (s.serves ?? '').split(',').map(key).filter(Boolean);
  const wanted = new Set(others.flatMap(served));
  return served(shelter).some((p) => wanted.has(p));
}

/** Shelters near a community. Without a match we return none, because a shelter across the parish is no help. */
export function findShelters(parish, community, { anyMatch = false, statusOf, data = shelterData } = {}) {
  const name = matchParish(parish);
  if (!name) return { error: 'unknown_parish', parishes: PARISHES };
  const inParish = data.shelters.filter((s) => s.parish === listedAs(name));
  const base = { parish: name, season: data.season, is_sample_data: data.sample, total_in_parish: inParish.length };
  if (!community) return { ...base, shelters: [], next_step: 'ask_for_community' };
  const near = search(inParish, community);
  if (near.length > MAX_RESULTS && !anyMatch) {
    const areas = near.map((s) => (s.serves ?? '').split(',')[0].trim()).filter((a) => a && key(a) !== key(community));
    return { ...base, shelters: [], total_matches: near.length, next_step: 'ask_for_neighbourhood', neighbourhoods: [...new Set(areas)].slice(0, 4) };
  }
  if (near.length) {
    if (!statusOf) return { ...base, shelters: near.slice(0, MAX_RESULTS), total_matches: near.length };
    // The written number is for texts. Here the agent only gets the one to say aloud.
    const withStatus = (list) => list.map((s) => {
      const { coordinator_phone: _, ...status } = statusOf(s);
      return { ...s, ...status };
    });
    // Shelters with room come first, so a full one is never the only answer when another has space.
    const checked = withStatus(near).sort((a, b) => (b.status === 'open') - (a.status === 'open'));
    const result = { ...base, shelters: checked.slice(0, MAX_RESULTS), total_matches: near.length };
    if (['open', 'standby', 'unknown'].includes(checked[0].status)) return result;
    const others = withStatus(inParish.filter((s) => !near.some((n) => n.id === s.id))).filter((s) => s.status === 'open');
    const linked = others.filter((s) => sharesPlace(s, near)).map((s) => ({ ...s, where: 'serves_some_of_the_same_communities' }));
    const further = others
      .filter((s) => !linked.some((l) => l.id === s.id))
      .map((s) => ({ ...s, where: 'elsewhere_in_the_parish_distance_unknown' }));
    const [best, another] = [...linked, ...further];
    return { ...result, next_step: 'none_has_room', alternative: best, only_if_they_want_another: another };
  }
  const elsewhere = [...new Set(search(data.shelters, community).filter((s) => !s.spelling_differs).map((s) => s.parish))];
  return { ...base, shelters: [], next_step: 'ask_for_nearest_town_or_check_parish', same_name_in_other_parishes: elsewhere };
}
