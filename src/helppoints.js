// Which hospitals are working and where water is given out. EVERYTHING HERE IS SIMULATED, except the hospitals' names.
// To use a real source, such as the Ministry of Health, replace the file with its records and drop the "In this demo".
import { load, matchParish } from './data.js';

export const demoHelpPoints = load('demo_help_points.json');

const MINISTRY = 'the Ministry of Health and Wellness at 8 8 8, 6 6 3, 5 6 8 3';
const STATUS = { open: 'is open', emergencies: 'is taking emergencies only', closed: 'is closed because of storm damage' };

/** Sentences to say word for word. points is null when there is no source, and we must not guess. */
export function helpPoints(points, { parish: spoken, kind } = {}) {
  const parish = matchParish(spoken);
  if (!parish) return { next_step: 'ask_for_parish', say: 'Which parish are you in?' };
  if (!points) return { say: `I cannot check which hospitals are working or where water is given out. Listen to the radio, or call ${MINISTRY}.` };
  if (kind === 'water') {
    const places = points.water[parish];
    return { say: places
      ? `In this demo, drinking water is being given out in ${places.join(' and in ')}, ${parish}. This is made up, so do not travel for it.`
      : `In this demo, there is no report of water being given out in ${parish}.` };
  }
  const here = points.hospitals.filter((h) => h.parish === parish);
  const instead = here.every((h) => h.status === 'closed') && points.if_closed[parish];
  return { say: [
    `In this demo, ${here.map((h) => `${h.name} ${STATUS[h.status]}`).join(', and ')}.`,
    instead && `${instead[0]} in ${instead[1]} is open.`,
    'This is made up. In a real emergency, call 1 1 0.',
  ].filter(Boolean).join(' ') };
}
