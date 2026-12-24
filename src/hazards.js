// What must be said word for word about each hazard, and dangers that cannot wait for the model.
// Condensed from ODPEM and the health authorities, linked in data/advice.json.

export const SPOKEN_ADVICE = {
  water: 'Boil the water for at least one minute, then cover it and let it cool. Or use household bleach with 3 to 5 percent chlorine. Add 2 drops for each litre, or half a teaspoon for a 20 litre bucket. Mix it well, and wait 30 minutes before you use it.',
  illness: 'Stay out of flood water, and wear closed shoes and gloves to clean up. If you get a cut or a nail stick, wash it with soap and clean water and get medical care right away, because of tetanus. If you get a fever after being in flood water, get medical care.',
  earthquake_now: 'Get under a strong table now, protect your head and neck, and hold on until the shaking stops. If you are outside, stay outside, away from buildings and power lines. If you are near the sea, go to high ground as soon as the shaking stops.',
  earthquake_after: 'Expect more shaking. Put on shoes, and do not light a match or candle, because gas may be leaking. If you smell gas or see more than small cracks, get everyone out, and stay out until a professional has checked the building. If you are near the sea, go to high ground now.',
  tsunami: 'Go to high ground now, or as far inland as you can, on foot if you can. Keep away from the beach, and from rivers that run to the sea. More waves can come for hours, so stay there until officials say it is safe.',
  flood: 'If a flash flood is possible, move to higher ground right away, and do not wait to be told. Never walk or drive through flood water. If you have to leave home, turn off the electricity first, but only if you are dry and not standing in water.',
  landslide: 'If you think the land may slide, leave right away and warn your neighbours. Signs are new cracks in walls or the ground, doors that start to stick, leaning trees or poles, and a rumbling sound. Keep away from the bottom of the slope, and do not go back until officials say it is safe.',
  fire: 'Get everyone out now, and stay out. Then call 1 1 0 for the fire brigade. Keep low if there is smoke, and do not open a door that feels hot.',
};
export const WEAK_OR_STRONG_BLEACH = 'I only have amounts for 3 to 5 percent bleach, so boil the water instead. Boil it for at least one minute, then cover it and let it cool.';

export const NO_SHELTER_YET = 'Please do not go to a shelter yet, because I cannot tell which ones are on high ground. '
  + `${SPOKEN_ADVICE.tsunami} Then call back, and I will help you find a shelter.`;

/** Said once in a call with the first shelter, because the list was made for hurricanes. */
export const SHELTER_CAUTIONS = {
  earthquake: 'I cannot tell whether a shelter building was checked after an earthquake, so stay out if you see more than small cracks.',
  tsunami: 'I cannot tell how high a shelter is, so if a tsunami is possible, go to high ground first.',
};

// A question about the future, or someone hurt or trapped, needs the model.
const NOT_NOW = /\b(if|when|whenever|was|were|did|stopped|prepare|ready|would|could|what happens)\b|n't\b|\bnot\b/;
const SOMEONE_HURT = /\b(trap|trapped|hurt|bleeding|injured|stuck|dead|unconscious|collapsed?|fell)\b/;
const QUAKE = /\b(earthquakes?|earth quakes?|quakes?|tremors?|aftershocks?)\b/;
const SHAKING = /\b(shaking|trembling|a shake|a tremble)\b/;
const GROUND = /\b(ground|earth|land|floor)\b/;
const HAPPENING = /\b(right now|happening|going on|having an earthquake)\b/;
// "The sea water a pull back", but not "I am near the sea and need to move out".
const SEA_PULLED_BACK = new RegExp(
  String.raw`\b(sea|ocean|tide|water (at|on|by|from) the (beach|shore|harbour))`
  + String.raw`( (water|level|at|the|beach|is|a|has|have|just|all|it|was|been|really|suddenly|start|started|starting|to))*`
  + String.raw` ((pull|pulls|pulling|pulled|draw|drawing|drew|drawn|go|goes|going|gone|went|move|moving|moved) (\w+ ){0,2}(back|out|away)|reced(e|es|ed|ing))\b`,
);
const TSUNAMI = /\b(tsunami|tidal wave)s?\b/;
const COMING = /\b(coming|a come|on (its|the) way|heading|approaching|warning|alert)\b/;
const ASKS = /^\W*(is|are|will|can|do|does|any|have|has|what|how|where|which)\b/;

/** 'earthquake_now' or 'tsunami' if the caller describes one happening as they speak. The shaking seldom lasts a minute. */
export function dangerNow(words) {
  if (SOMEONE_HURT.test(words)) return null;
  if (SEA_PULLED_BACK.test(words) && !/\b(if|when)\b|n't\b/.test(words)) return 'tsunami';
  if (NOT_NOW.test(words)) return null;
  if (TSUNAMI.test(words) && COMING.test(words) && !ASKS.test(words)) return 'tsunami';
  if ((GROUND.test(words) && SHAKING.test(words)) || (QUAKE.test(words) && (SHAKING.test(words) || HAPPENING.test(words)) && !ASKS.test(words))) return 'earthquake_now';
  return null;
}

/** The hazard a caller brings up that makes a shelter doubtful, or null. */
export const doubtIn = (words) => (TSUNAMI.test(words) ? 'tsunami' : QUAKE.test(words) ? 'earthquake' : null);

/** The caller says that a tsunami is over. */
export const allClear = (words) => /\b(all clear|false alarm|is over|has passed|safe now)\b/.test(words) && !NOT_NOW.test(words) && !ASKS.test(words);
