import { readFileSync } from 'node:fs';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

export const shelterData = load('shelters.json');
export const advice = load('advice.json');

export const PARISHES = [
  'Kingston', 'St. Andrew', 'St. Thomas', 'Portland', 'St. Mary', 'St. Ann', 'Trelawny',
  'St. James', 'Hanover', 'Westmoreland', 'St. Elizabeth', 'Manchester', 'Clarendon', 'St. Catherine',
];

const key = (s) => String(s ?? '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/[^a-z0-9]/g, '');

export const matchParish = (spoken) => PARISHES.find((p) => key(p) === key(spoken).replace(/parish$/, '')) ?? null;

export function findShelters(parish, community, data = shelterData) {
  const name = matchParish(parish);
  if (!name) return { error: 'unknown_parish', parishes: PARISHES };
  const inParish = data.shelters.filter((s) => s.parish === name);
  const near = community ? inParish.filter((s) => key(s.community).includes(key(community))) : [];
  return {
    parish: name,
    community_match: near.length > 0,
    is_sample_data: data.sample,
    verified_at: data.verified_at,
    shelters: (near.length ? near : inParish).slice(0, 3),
    total_in_parish: inParish.length,
  };
}
