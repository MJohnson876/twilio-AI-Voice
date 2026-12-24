// What must be said word for word about each hazard, and dangers that cannot wait for the model.
// Condensed from ODPEM and the health authorities, linked in data/advice.json.

const KEEP_AWAY = 'Keep away from the beach, and from rivers that run to the sea. '
  + 'More waves can come for hours, so stay there until officials say it is safe.';
export const GO_HIGH = `Go to high ground now, or as far inland as you can, on foot if you can. ${KEEP_AWAY}`;
export const WHERE_ARE_YOU = 'If you can stay on the line, tell me your parish and community, and I will tell you which way to go.';
export const CANNOT_WARN = 'I cannot check tsunami warnings, so do not wait for one.';

const CANNOT_WALK = /(\b(cannot|cyaan|cant|unable to)|n't) (even )?(walk|run|climb|move)\b|\bwheel ?chair\b|\bbed ?ridden\b/;
const CARRIED = 'Get away from the sea any way you can, by car if you have one, and ask the people near you to help. Do not drive through water. If you cannot leave, call 1 1 9, or 1 1 0 for fire or ambulance, now.';
const BY_CAR = 'Go on foot if you can. If you cannot walk that far, get away from the sea any way you can, and do not drive through water. Go now, and do not wait.';
export const STAY_THERE = 'Stay there until officials say it is safe.';
const NOW_ON_FOOT = 'Go to high ground now, on foot if you can.';
/** What to do first, once we know the way. It leads with the action, for a caller who hangs up early. */
export const leadTo = (way, safe) => (safe ? `${way} If you are nearer the sea, go to high ground now, on foot if you can.` : `${NOW_ON_FOOT} ${way}`);
export const goHighFrom = (way, safe) => `${leadTo(way, safe)} ${KEEP_AWAY}`;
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
  flood: 'Never walk or drive through flood water, even if it does not look deep. If a flash flood is possible, move to higher ground right away, and do not wait to be told. If you have to leave home, turn off the electricity first, but only if you are dry and not standing in water.',
  landslide: 'If you think the land may slide, leave right away and warn your neighbours. Signs are new cracks in walls or the ground, doors that start to stick, leaning trees or poles, and a rumbling sound. Keep away from the bottom of the slope, and do not go back until officials say it is safe.',
  fire_before: 'Do not leave irons, hot plates or other appliances plugged in, and keep matches and candles away from children. Put a smoke detector near where people sleep. Know two ways out of every room, and practise getting out.',
  fire: 'Get everyone out now, and stay out. Then call 1 1 0 for the fire brigade. Keep low if there is smoke, and do not open a door that feels hot.',
};
export const WEAK_OR_STRONG_BLEACH = 'I only have amounts for 3 to 5 percent bleach, so boil the water instead. Boil it for at least one minute, then cover it and let it cool.';

export const NO_SHELTER_YET = 'Get to high ground and stay there. When officials say it is safe, tell me, and I will help you find a shelter.';
export const HIGH_GROUND_FIRST = 'Get to high ground first, and keep away from the sea all the way.';
/** Asks for a shelter on high ground, though not in a flood, where our heights mean nothing. */
export const wantsHighShelter = (words) => /\bshelters?\b/.test(words) && /\b(high|higher) (ground|place|land)\b/.test(words) && !/\b(flood\w*|river|rain|rising|storm|hurricane|live|lives)\b/.test(words);

export const AWAY_FROM_THE_SEA = 'Go only if you can stay away from the sea all the way.';
export const HIGH_GROUND_CAN_FLOOD = 'This is only for a tsunami. High ground can still flood or slide in heavy rain.';

/** Said once in a call with the first shelter, because the list was made for hurricanes. */
export const SHELTER_CAUTIONS = {
  earthquake: 'I cannot tell whether a shelter building was checked after an earthquake, so stay out if you see more than small cracks. If the shaking was strong and you are near the sea, go to high ground first.',
  tsunami: 'If a tsunami is still possible, go to high ground first.',
  landslide: 'I cannot tell whether a shelter is clear of a slope that may slide, so keep away from the bottom of any slope.',
};

// A question about the future or the past, or someone hurt or trapped, needs the model.
const NOT_NOW = /\b(if|when|whenever|was|were|did|felt|stopped|ago|earlier|yesterday|last|this morning|prepare|ready|would|could|what happens)\b|n't\b|\bnot\b/;
export const SOMEONE_HURT = /\b(trap|trapped|hurt|bleeding|injured|burned|stuck|dead|unconscious|collapsed?|fell)\b/;
const QUAKE = /\b(earthquakes?|earth quakes?|quakes?|tremors?|aftershocks?)\b/;
const SHAKING = /\b(shaking|trembling|a shake|a tremble)\b/;
const GROUND_SHAKING = /\b(ground|earth|land|floor|everything|place)( (is|a|just|really|start|starting|started|keep|keeps|still|to|the|whole)){0,3} (shaking|trembling|a shake|a tremble)\b/; // "the place shake up" is over
const SHOOK = /\b(ground|earth|land|floor|everything|place)( \w+){0,3} (shook|shake|shaking)\b|\b(big|strong|hard|bad) (shake|shaking|shock)\b/;
const FLEEING_THE_SEA = /\brunning (away )?(from|off|leave|lef) (the |di )?(beach|sea|shore|water)\b/;
const WIND = /\b(wind|breeze|storm|hurricane)\b/;
const HAPPENING = /\b(right now|happening|gwaan|going on|having an earthquake)\b/;
const BUILDING_ON_FIRE = /\bfire (ketch|catch|caught) (\w+ ){0,2}(house|home|kitchen|stove|roof|room|shop|school|church|building)\b|\b(house|home|kitchen|stove|roof|room|shop|school|church|building) (just )?(ketch|catch|caught) (a )?fire\b|\b(house|home|kitchen|stove|roof|room|shop|school|church|building)\b( \w+){0,2} (on fire|a burn|burning)\b|\bfire (in|at|inside) (\w+ ){0,2}(house|home|kitchen|stove|roof|room|shop|school|church|building|yard)\b/;
const SMOKE_INSIDE = /\bsmoke (is |a |just |still )*(coming |come |pouring |filling )?(from |out of |in |inside |inna |up )+(\w+ ){0,2}(house|home|kitchen|stove|roof|room|building)\b|\b(house|home|kitchen|room|building) (is |a )?(full of|filling with|filled with) smoke\b/;
// "The sea water a pull back", but not "I am near the sea and need to move out".
const SEA_PULLED_BACK = new RegExp(
  String.raw`\b(sea|ocean|tide|water (at|on|by|from) the (beach|shore|harbour))`
  + String.raw`( (water|level|at|the|beach|is|a|has|have|just|all|it|was|been|really|suddenly|start|started|starting|to))*`
  + String.raw` ((pull|pulls|pulling|pulled|draw|drawing|drew|drawn|go|goes|going|gone|went|move|moving|moved|run|running|ran) (\w+ ){0,2}(back|out|away)|reced(e|es|ed|ing))\b`,
);
const SEA_STRANGE = /\b(sea|ocean|water (at|on|by|near|from) (the|di) (beach|shore|sea|coast|harbour))\b.*\b(strange|funny|weird|(very|so|real|too) low|drain(ed|ing)?|disappear(ed|ing)?|(gone|go|went) (way |far )?(back|out))\b/;
const TSUNAMI = /\b(tsunami|tidal wave)s?\b/;
// "I want to report a tsunami", "there is a tsunami", "a tsunami just hit".
const TSUNAMI_HERE = /\b(report|reporting|there is|there's|theres|i see|we see|mi see|seeing|having|it is|it's|have) (a |an |di |the )?(\w+ )?(tsunami|tidal wave)\b|\b(tsunami|tidal wave) (just |a |is |has |have |now )*(hit|hits|hitting|happening|happen|gwaan|going on|here|reach|reached|come|comes)\b/;
const COMING = /\b(coming|a come|on (its|the) way|heading|approaching|warning|alert)\b/;
const ASKS = /^\W*(is|are|will|can|do|does|any|have|has|what|how|where|which)\b/;

/** A question about getting ready, not about a wave that may be on its way. */
export const onlyAsking = (words) => /\b(if|when|prepare|ready|plan|learn|about tsunamis?|in a tsunami|safety advice)\b|^(a )?tsunamis?$/.test(words);

/** "Tsunami! We are in Hope Bay." It counts as one happening once the caller has named a place. */
export const namesTsunami = (words) => TSUNAMI.test(words) && !NOT_NOW.test(words) && !NO_WARNING.test(words) && !ASKS.test(words) && !onlyAsking(words)
  && !/\b(ever|safe|safety|advice|high|drill|after|since|past|over)\b/.test(words);

/** A tsunami and an earthquake in one call, and not a question about getting ready. */
export const mayBringTsunami = (words, doubt) => TSUNAMI.test(words) && (doubt === 'earthquake' || QUAKE.test(words)) && !NO_WARNING.test(words) && !onlyAsking(words);

const LANDSLIDE = /\b(land|mud|rock) ?slid(e|es|ing)\b|\bland ?slips?\b|\bcracks? in (the|di) (ground|land|hill|hillside)\b/;
const HURRICANE = /\b(hurricanes?|storms?)\b/;

const LAND_MOVING = /\b(hill|hillside|land|mud|bank|slope|mountain|dirt|rocks?|stones?)( (is|are|a|just|start|starting|started|keep|keeps|still|to)){0,3} (sliding|slide|slipping|slip|moving|move|coming down|come down|giving way)\b/;
const RUMBLING_HILL = /\brumbl\w*\b.*\b(hill|hillside|slope|mountain|bank)\b|\b(hill|hillside|slope|mountain|bank)\b.*\brumbl/;
// Someone may still be in the building, or the fire is out.
const NOT_JUST_A_FIRE = /\b(inside|in there|get out|baby|child|children|kids?|pickney|mother|father|mama|granny|grand\w+|son|daughter|wife|husband|brother|sister|neighbours?|he|she|they|them|someone|somebody|people)\b|\b(put|is|it|its|it's|went) (\w+ )?out\b/;
const NO_WARNING = /\b(no|never|cancel\w*|lifted|over|off|normal|calm)\b/;

/** The danger the caller describes as it happens. The shaking seldom lasts a minute, and a wave may be minutes away. */
function dangerNow(words) {
  if (SOMEONE_HURT.test(words)) return null;
  if ((SEA_PULLED_BACK.test(words) || (SEA_STRANGE.test(words) && !WIND.test(words))) && !NO_WARNING.test(words) && !/\b(if|when|last|yesterday|ago)\b|n't\b/.test(words)) return 'tsunami';
  if (FLEEING_THE_SEA.test(words) && (SHOOK.test(words) || QUAKE.test(words)) && !WIND.test(words)) return 'tsunami';
  if (NOT_NOW.test(words)) return null;
  if (/\b(big|huge|giant) waves?\b/.test(words) && COMING.test(words) && !WIND.test(words) && !NO_WARNING.test(words) && !ASKS.test(words)) return 'tsunami';
  if (TSUNAMI.test(words) && COMING.test(words) && !NO_WARNING.test(words) && !ASKS.test(words) && !/(?<!\bthere )\b(is|will) (a|the) (tsunami|tidal)/.test(words)) return 'tsunami';
  if (TSUNAMI_HERE.test(words) && !NO_WARNING.test(words) && !ASKS.test(words) && !/\b(about|advice|drill|question|warning|alert)\b/.test(words)) return 'tsunami';
  if ((GROUND_SHAKING.test(words) && !WIND.test(words) && !ASKS.test(words)) || (QUAKE.test(words) && (SHAKING.test(words) || HAPPENING.test(words)) && !ASKS.test(words))) return 'earthquake_now';
  if (((LANDSLIDE.test(words) && /\b(coming|starting|happening|sliding|a slide)\b/.test(words)) || LAND_MOVING.test(words) || (RUMBLING_HILL.test(words) && !/\b(thunder|stomach|belly)\b/.test(words))) && !ASKS.test(words)) return 'landslide';
  if ((BUILDING_ON_FIRE.test(words) || SMOKE_INSIDE.test(words)) && !ASKS.test(words) && !/\b(learn|safety|prevent)\b/.test(words) && !NOT_JUST_A_FIRE.test(words)) return 'fire';
  return null;
}

const STOPPED = /^(ok |okay |yes |alright )*(it|(the|di) shaking|shaking|everything)?( \w+){0,2} ?(stop|stopped|over|finished|done)( now)?$/;
const NEGATIVE = /n't\b|\b(not|never|cannot|cyaan|nah|no)\b/;
const HIGH_GROUND = /\b(high|higher) (ground|enough|place|land)\b|\bhow high\b/;
const ALREADY_THERE = /\b(reach|reached|already|made it|got to|(i am|i'm|we are|we're|now) (\w+ )?(on|at))\b/;
const FLOOD_WATER = String.raw`(water|flood|flooding|river|gully|ford)\b(?! (tank|truck|pipe|point|road|shop|commission))`;
const THROUGH_WATER = new RegExp(
  String.raw`\b(drive|driving|walk|walking|wade|wading|ride|pass|go)\b( \w+){0,2} (through|tru|across)( (?!to\b)\w+){0,3} ${FLOOD_WATER}`
  + String.raw`|\bcross(ing)?\b( \w+){0,2} ${FLOOD_WATER}|\b(river|gully|ford|flood|flooding)\b.*\bcross(ing)?\b`
  + String.raw`|\b(flood\w*|under water|knee|knees|waist|ankle|deep)\b.*\b(drive|walk|wade|ride|pass|go)\b( \w+)? (through|tru|across|over)\b( (it|dat|that))?$`,
);
const CANNOT = /(\b(cannot|cyaan)|n't)( \w+){0,2} (cross|go|get|drive|walk|pass)\b/;
const MEANS_TO = /\ba go\b|\b(can|could|should|may|safe|okay|ok|alright|not deep|shallow|want|waan|wan|wanna|need|trying|try|going|gonna|have to|must|haffi)\b/;

/** What the caller must hear without waiting for the model, or null. now names the danger, if one is happening. */
export function answerNow(words, { now, doubt, tsunami, toldTsunami }) {
  const danger = dangerNow(words);
  if (danger) return { now: danger, topic: danger, say: danger === 'tsunami' ? GO_HIGH : SPOKEN_ADVICE[danger], ...(danger === 'tsunami' && { needsWay: true }) };
  if (/\bvolcan/.test(words)) return { say: 'I have no information about volcanoes. I can help with hurricanes, floods, earthquakes, tsunamis, landslides, fires and droughts.' };
  if (SOMEONE_HURT.test(words)) return null;
  // "Yes, it is coming now", after a first mention that could have been a question.
  if (toldTsunami && !tsunami && /\b(it|wave|one) (is |a |just )*(coming|come|here|happening)\b|\b(right now|happening now|coming now)\b/.test(words) && !NOT_NOW.test(words) && !NO_WARNING.test(words) && !ASKS.test(words) && !/\b(storm|hurricane|rain)\b/.test(words)) {
    return { now: 'tsunami', topic: 'tsunami', say: GO_HIGH, needsWay: true };
  }
  if (tsunami && CANNOT_WALK.test(words)) return { topic: 'tsunami', say: CARRIED };
  if (tsunami && /\b(drive|driving|car|vehicle|taxi|bus)\b/.test(words) && !/\bshelters?\b/.test(words) && !allClear(words)) return { topic: 'tsunami', say: BY_CAR };
  if (now === 'earthquake_now' && STOPPED.test(words) && !NEGATIVE.test(words)) return { topic: 'earthquake_after', say: SPOKEN_ADVICE.earthquake_after };
  if (now === 'earthquake_now' && (NEGATIVE.test(words) || /\bstill\b/.test(words)) && /\b(stop|stopped|over|done|finished|shaking|a shake)\b/.test(words)) {
    return { now, topic: now, say: SPOKEN_ADVICE.earthquake_now };
  }
  // The model left out that we cannot check, or made up its own advice.
  if (TSUNAMI.test(words) && COMING.test(words) && !NO_WARNING.test(words) && !/\b(if|when|prepare|ready)\b/.test(words)) return { now: 'tsunami', topic: 'tsunami', say: SPOKEN_ADVICE.tsunami, needsWay: true, cannotWarn: true };
  if (doubt && HIGH_GROUND.test(words) && ALREADY_THERE.test(words) && !/\b(need|live|lives)\b/.test(words)) {
    return { topic: 'tsunami', say: 'Stay there, and keep away from the beach and from rivers that run to the sea. More waves can come for hours, so wait until officials say it is safe.' };
  }
  if (doubt && doubt !== 'landslide' && HIGH_GROUND.test(words) && !ALREADY_THERE.test(words) && !/\b(need|live|lives)\b/.test(words) && !allClear(words)) return { topic: 'tsunami', say: GO_HIGH, needsWay: true };
  if (THROUGH_WATER.test(words) && MEANS_TO.test(words) && !CANNOT.test(words) && !/\bred cross\b/.test(words) && !(/\bbridge\b/.test(words) && !/\b(flood\w*|under water)\b/.test(words))) {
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

/** The shaking is over, though the model often answers as if it were not. */
export const alreadyShook = (words) => /\b(shook|felt|stopped|ago|last|earlier|yesterday|had|shake up|just now)\b/.test(words) && !GROUND_SHAKING.test(words) && !/\bstill\b/.test(words);

/** The hazard a caller brings up that makes a shelter doubtful, or null. */
export const doubtIn = (words) => (TSUNAMI.test(words) ? 'tsunami' : QUAKE.test(words) || (SHOOK.test(words) && !WIND.test(words)) ? 'earthquake' : LANDSLIDE.test(words) || LAND_MOVING.test(words) ? 'landslide' : null);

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
export const allClear = (words) => /\b(all clear|false alarm|is over|has passed|safe (now|to go back|fi go back)|called (it )?off|no tsunami|warning( (is|was|has|been|a|all)){0,3} (lifted|cancell?ed|over|off|done))\b/.test(words)
  && !/\b(if|when|not|until|but|still|school|storm|hurricane)\b|n't\b/.test(words) && !ASKS.test(words);

/** The caller has tried the emergency numbers. */
export const cannotGetThrough = (words) => /(\b(not|nobody|no one|cannot|cyaan|nah|no)|n't)\b( \w+){0,3} (answer|answering|pick|picking|through|tru|thru|reach)\b|\bno (answer|signal)\b|\b(just|only|keeps?)( a)? ring(ing)?\b|\b(line|lines|phone) (is |are )?(busy|down|engaged)\b|\b(it|it's|dem|they)( (is|are|a|just|still|always))* (busy|engaged)\b/.test(words)
  && !/\b(shelter|road|pipe|water|alone)\b/.test(words);
