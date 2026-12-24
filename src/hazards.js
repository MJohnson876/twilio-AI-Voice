// What must be said word for word about each hazard, and dangers that cannot wait for the model.
// Condensed from ODPEM and the health authorities, linked in data/advice.json.

export const GO_HIGH = 'Go to high ground now, or as far inland as you can, on foot if you can. Keep away from the beach, and from rivers that run to the sea. '
  + 'More waves can come for hours, so stay there until officials say it is safe.';
const GET_OUT = 'Get everyone out of a cracked building, and stay out until a professional has checked it.';

export const SPOKEN_ADVICE = {
  hurricane_before: 'Check your roof and shutters, and board up the windows and doors. Store clean water, and food for 4 to 5 days that needs no cooking. If your area floods, decide now which shelter, relative or friend you will go to.',
  hurricane_during: 'Stay indoors, and keep away from windows. If the house starts to break apart, get under a strong table or into a strong closet. Listen to the radio, and stay where you are until the storm passes.',
  hurricane_after: 'Do not touch loose or hanging wires. Wear closed shoes, and watch for broken glass and leaning trees. Boil your drinking water until you are told that it is safe.',
  kit: 'Pack drinking water, food for 4 to 5 days that needs no cooking, a flashlight, a battery radio, first aid supplies and any medicine you take. Add a raincoat, boots, and plastic bags to keep things dry.',
  earthquake_before: 'Fasten tall furniture and shelves to the wall, and keep heavy things low. Agree where your family will meet, and learn how to turn off the gas, water and electricity. If you live near the sea, plan how to reach high ground on foot.',
  flood_after: 'Go home only when officials say it is safe, and check that the house is not in danger of falling before you go in. Do not touch wires or electrical things that got wet. Throw away food that flood water touched, and boil your drinking water.',
  drought: 'Fix leaks, and do not leave the pipe running while you wash dishes or vegetables. Use rinse water on your plants, and a bucket instead of a hose. If you have no drinking water, I can add a request for some to the practice board.',
  water: 'Boil the water for at least one minute, then cover it and let it cool. Or use household bleach with 3 to 5 percent chlorine. Add 2 drops for each litre, or half a teaspoon for a 20 litre bucket. Mix it well, and wait 30 minutes before you use it.',
  illness: 'Stay out of flood water, and wear closed shoes and gloves to clean up. If you get a cut or a nail stick, wash it with soap and clean water and get medical care right away, because of tetanus. If you get a fever after being in flood water, get medical care.',
  earthquake_now: 'Get under a strong table now, protect your head and neck, and hold on until the shaking stops. If you are outside, stay outside, away from buildings and power lines. If you are near the sea, go to high ground as soon as the shaking stops.',
  earthquake_after: 'Expect more shaking. Put on shoes, and do not light a match or candle, because gas may be leaking. If you smell gas or see more than small cracks, get everyone out, and stay out until a professional has checked the building. If you are near the sea, go to high ground now.',
  tsunami: `I cannot check tsunami warnings. If you are near the sea and felt strong shaking, or the sea pulls back, do not wait for one. ${GO_HIGH}`,
  flood: 'If a flash flood is possible, move to higher ground right away, and do not wait to be told. Never walk or drive through flood water. If you have to leave home, turn off the electricity first, but only if you are dry and not standing in water.',
  landslide: 'If you think the land may slide, leave right away and warn your neighbours. Signs are new cracks in walls or the ground, doors that start to stick, leaning trees or poles, and a rumbling sound. Keep away from the bottom of the slope, and do not go back until officials say it is safe.',
  fire: 'Get everyone out now, and stay out. Then call 1 1 0 for the fire brigade. Keep low if there is smoke, and do not open a door that feels hot.',
};
export const WEAK_OR_STRONG_BLEACH = 'I only have amounts for 3 to 5 percent bleach, so boil the water instead. Boil it for at least one minute, then cover it and let it cool.';

export const NO_SHELTER_YET = 'Please do not go to a shelter yet, because I cannot tell which ones are on high ground. '
  + `${GO_HIGH} When you hear the all clear, tell me, and I will help you find a shelter.`;

/** Said once in a call with the first shelter, because the list was made for hurricanes. */
export const SHELTER_CAUTIONS = {
  earthquake: 'I cannot tell whether a shelter building was checked after an earthquake, so stay out if you see more than small cracks. If the shaking was strong and you are near the sea, go to high ground first.',
  tsunami: 'I cannot tell how high a shelter is, so if a tsunami is possible, go to high ground first.',
  landslide: 'I cannot tell whether a shelter is clear of a slope that may slide, so keep away from the bottom of any slope.',
};

// A question about the future or the past, or someone hurt or trapped, needs the model.
const NOT_NOW = /\b(if|when|whenever|was|were|did|felt|stopped|ago|earlier|yesterday|last|this morning|prepare|ready|would|could|what happens)\b|n't\b|\bnot\b/;
const SOMEONE_HURT = /\b(trap|trapped|hurt|bleeding|injured|burned|stuck|dead|unconscious|collapsed?|fell)\b/;
const QUAKE = /\b(earthquakes?|earth quakes?|quakes?|tremors?|aftershocks?)\b/;
const SHAKING = /\b(shaking|trembling|a shake|a tremble)\b/;
const GROUND = /\b(ground|earth|land|floor)\b/;
const HAPPENING = /\b(right now|happening|going on|having an earthquake)\b/;
const BUILDING_ON_FIRE = /\b(house|home|kitchen|stove|roof|room|shop|school|church|building)\b( \w+){0,2} (on fire|a burn|burning)\b|\bfire (in|at|inside) (\w+ ){0,2}(house|home|kitchen|stove|roof|room|shop|school|church|building|yard)\b/;
// "The sea water a pull back", but not "I am near the sea and need to move out".
const SEA_PULLED_BACK = new RegExp(
  String.raw`\b(sea|ocean|tide|water (at|on|by|from) the (beach|shore|harbour))`
  + String.raw`( (water|level|at|the|beach|is|a|has|have|just|all|it|was|been|really|suddenly|start|started|starting|to))*`
  + String.raw` ((pull|pulls|pulling|pulled|draw|drawing|drew|drawn|go|goes|going|gone|went|move|moving|moved) (\w+ ){0,2}(back|out|away)|reced(e|es|ed|ing))\b`,
);
const TSUNAMI = /\b(tsunami|tidal wave)s?\b/;
const COMING = /\b(coming|a come|on (its|the) way|heading|approaching|warning|alert)\b/;
const ASKS = /^\W*(is|are|will|can|do|does|any|have|has|what|how|where|which)\b/;

const LANDSLIDE = /\b(land|mud|rock) ?slid(e|es|ing)\b|\bland ?slips?\b|\bcracks? in (the|di) (ground|land|hill|hillside)\b/;
const HURRICANE = /\b(hurricanes?|storms?)\b/;

/** What to say at once if the caller describes a danger as it happens. The shaking seldom lasts a minute, and a wave may be minutes away. */
function dangerNow(words) {
  if (SOMEONE_HURT.test(words)) return null;
  if (SEA_PULLED_BACK.test(words) && !/\b(if|when|last|yesterday|ago)\b|n't\b/.test(words)) return 'tsunami';
  if (NOT_NOW.test(words)) return null;
  if (TSUNAMI.test(words) && COMING.test(words) && !ASKS.test(words)) return 'tsunami';
  if ((GROUND.test(words) && SHAKING.test(words)) || (QUAKE.test(words) && (SHAKING.test(words) || HAPPENING.test(words)) && !ASKS.test(words))) return 'earthquake_now';
  if (BUILDING_ON_FIRE.test(words) && !ASKS.test(words) && !/\b(inside|in there|get out)\b/.test(words)) return 'fire'; // someone may be in it
  return null;
}

const STOPPED = /^(ok |okay |yes |alright )*(it|the shaking|shaking|everything)?( \w+){0,2} ?(stop|stopped|over|finished|done)( now)?$/;
const HIGH_GROUND = /\b(high|higher) (ground|enough|place|land)\b|\bhow high\b/;
const THROUGH_WATER = /\b(drive|driving|walk|walking|wade|ride|pass|go|get)\b( \w+){0,3} (through|across|over|in)( \w+){0,3} (water|flood|river|gully|ford)\b|\bcross(ing)?( \w+){0,2} (water|flood|river|gully|ford)\b/;
const MAY_I = /\b(can|could|should|may|safe|okay|ok|alright|not deep|shallow)\b/;

/** What the caller must hear without waiting for the model, or null. now names the danger, if one is happening. */
export function answerNow(words, { now, doubt }) {
  const danger = dangerNow(words);
  if (danger) return { now: danger, topic: danger, say: danger === 'tsunami' ? GO_HIGH : SPOKEN_ADVICE[danger] };
  if (now === 'earthquake_now' && STOPPED.test(words)) return { topic: 'earthquake_after', say: SPOKEN_ADVICE.earthquake_after };
  // The model made up its own advice here.
  if (doubt && doubt !== 'landslide' && HIGH_GROUND.test(words) && !SOMEONE_HURT.test(words) && !allClear(words)) return { topic: 'tsunami', say: `I cannot tell you how high any place or shelter is. ${GO_HIGH}` };
  if (THROUGH_WATER.test(words) && MAY_I.test(words) && !SOMEONE_HURT.test(words)) {
    return { topic: 'flood', say: 'No. Never walk or drive through flood water, even if it does not look deep. The road under it may be washed away, and water can rise fast and carry off a car.' };
  }
  return null;
}

/** What to say before the model answers, because the model left it out. */
export function sayFirst(words, doubt) {
  if (!/\bcrack(s|ed|ing)?\b/.test(words) || !/\b(house|home|building|walls?|roof|school|church)\b/.test(words) || SOMEONE_HURT.test(words)) return '';
  if (doubt !== 'earthquake' && doubt !== 'tsunami') return '';
  return GET_OUT;
}

/** The hazard a caller brings up that makes a shelter doubtful, or null. */
export const doubtIn = (words) => (TSUNAMI.test(words) ? 'tsunami' : QUAKE.test(words) ? 'earthquake' : LANDSLIDE.test(words) ? 'landslide' : null);

/** The advice a caller most likely means, or null. */
export function topicIn(words) {
  if (TSUNAMI.test(words)) return 'tsunami';
  const time = /\b(prepare|ready|before|plan)\b/.test(words) ? 'before' : null;
  if (QUAKE.test(words)) return `earthquake_${time ?? 'after'}`;
  if (LANDSLIDE.test(words)) return 'landslide';
  if (/\bflood(s|ed|ing)?\b/.test(words)) return /\b(after|clean)\b/.test(words) ? 'flood_after' : 'flood';
  if (/\bfires?\b/.test(words)) return 'fire';
  if (/\bdroughts?\b/.test(words)) return 'drought';
  if (/\b(pack|kit)\b/.test(words)) return 'kit';
  if (HURRICANE.test(words)) return /\bduring\b/.test(words) ? 'hurricane_during' : /\bafter\b/.test(words) ? 'hurricane_after' : 'hurricane_before';
  return null;
}

/** The caller says that a tsunami is over. */
export const allClear = (words) => /\b(all clear|false alarm|is over|has passed|safe now)\b/.test(words) && !NOT_NOW.test(words) && !ASKS.test(words);

/** The caller has tried the emergency numbers. */
export const cannotGetThrough = (words) => /(\b(not|nobody|no one|cannot|cyaan|nah|no)|n't)\b( \w+){0,3} (answer|answering|pick|picking|through|reach)\b|\bno answer\b|\b(line|lines|phone) (is |are )?(busy|down)\b/.test(words);
