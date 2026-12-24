// What pictures from the air showed after Hurricane Melissa, by community. The same records draw the map in web/.
import { load, nearSpelling, placeKey } from './data.js';

export const damageData = load('damage.json');

const { event, areas } = damageData;
const PARISHES_SEEN = 'Westmoreland, St. Elizabeth and St. James';
const MIN_AREAS = 5; // a parish with fewer communities checked cannot be ranked
const NAMED = 3;
const WHEN = `after ${event.storm} in October 2025`;
const ESTIMATE = 'That is a computer estimate from the air, not an inspection.';
const count = (n) => n.toLocaleString('en-US');

// web/map.js builds the same link.
const slug = (a) => `${a.parish} ${a.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function findAreas(community, parish) {
  const wanted = placeKey(community);
  const here = areas.filter((a) => !parish || a.parish === parish);
  const exact = here.filter((a) => placeKey(a.name) === wanted);
  return exact.length ? exact : here.filter((a) => nearSpelling(placeKey(a.name), wanted));
}

const listed = (names) => `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;

/** Sentences to say word for word, and the page of the map that shows it. Written here so that no figure is misquoted. */
export function damageReport({ parish, community } = {}) {
  if (community) {
    const found = findAreas(community, parish);
    if (found.length > 1) return { found: false, next_step: 'ask_which_parish', parishes: found.map((a) => a.parish), say: `There is more than one ${found[0].name}. Which parish do you mean?` };
    if (!found.length) return { found: false, say: `The pictures I have do not show ${community}. That does not mean it had no damage. They cover parts of ${PARISHES_SEEN}.` };
    const [area] = found;
    const cloud = area.hidden > area.checked ? ' Cloud hid more than half of it, so there may be much more.' : '';
    return {
      found: true,
      page: slug(area),
      say: `In ${area.name}, ${area.parish}, ${area.severe ? count(area.severe) : 'none'} of the ${count(area.checked)} buildings checked looked badly damaged ${WHEN}.${cloud} ${ESTIMATE}`,
    };
  }
  const here = areas.filter((a) => !parish || a.parish === parish);
  if (here.length < MIN_AREAS) return { found: false, say: `The pictures I have do not cover enough of ${parish} to say. That does not mean it had no damage. They cover parts of ${PARISHES_SEEN}.` };
  const worst = here.slice(0, NAMED); // the records are sorted, most badly damaged buildings first
  const names = worst.map((a, i) => `${a.name}${parish ? '' : ` in ${a.parish}`}, with ${count(a.severe)}${i ? '' : ' buildings that looked badly damaged'}`);
  return {
    found: true,
    page: '',
    say: `Of the places checked${parish ? ` in ${parish}` : ''} ${WHEN}, the worst hit were ${listed(names)}. ${ESTIMATE}`,
  };
}
