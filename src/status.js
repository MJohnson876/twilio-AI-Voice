// A stand-in for the live shelter system a disaster agency would run: is a shelter open, how full is it,
// and who runs it. EVERYTHING HERE IS SIMULATED. To use a real system, replace createShelterStatus with one
// that returns the same shape and sets simulated to false.
import { demoStatus, shelterData } from './data.js';

const NEARBY_STORM_MILES = 300;

// 555-0100 to 555-0199 are reserved for fiction, so these can never ring a real person.
const parishes = [...new Set(shelterData.shelters.map((s) => s.parish))];
function coordinatorPhone(shelter) {
  const line = String(parishes.indexOf(shelter.parish)).padStart(2, '0');
  return `876-555-01${line} extension ${shelter.id.split('-').at(-1)}`;
}

// "876-555-0111 extension 10" becomes "8 7 6, 5 5 5, 0 1 1 1, extension 1 0".
const toSay = (phone) => phone.replaceAll('-', ', ').replace(' extension', ', extension').replace(/\d+/g, (digits) => [...digits].join(' '));

// The same shelter always gets the same made-up numbers, so a call and its text agree.
function madeUp(id) {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) % 100_003;
  const capacity = 50 + (hash % 21) * 10;
  const roll = Math.floor(hash / 21) % 20; // 1 in 20 closed, 3 in 20 full, the rest 0% to 75% full
  if (roll === 0) return { status: 'closed', capacity, people: 0 };
  if (roll <= 3) return { status: 'full', capacity, people: capacity };
  return { status: 'open', capacity, people: Math.round((capacity * (roll - 4)) / 20) };
}

export function simulatedStatus(shelter, event = 'active') {
  const phone = coordinatorPhone(shelter);
  const contact = { simulated: true, coordinator_phone: phone, coordinator_phone_to_say: toSay(phone) };
  // Shelters only open for an event. If there is none, or we cannot tell, the coordinator is the one to ask.
  if (event !== 'active') return { ...contact, status: event };
  const { status, capacity, people } = demoStatus.shelters[shelter.id] ?? madeUp(shelter.id);
  return { ...contact, status, capacity, people, spaces_left: status === 'open' ? capacity - people : 0 };
}

/** Resolves to a lookup for one shelter. Shelters are active when a storm is near, or always with demoEvent.
 *  After a strong earthquake nearby we cannot tell, so the caller gets the coordinator. */
export function createShelterStatus({ stormStatus, quakeNews, demoEvent = false }) {
  return async () => {
    if (demoEvent) return (shelter) => simulatedStatus(shelter);
    const [{ storms }, quake] = await Promise.all([stormStatus(), quakeNews?.()]);
    const near = storms?.some((s) => s.distance_miles <= NEARBY_STORM_MILES);
    const event = near ? 'active' : !storms || quake?.error || quake?.strong_and_close ? 'unknown' : 'standby';
    return (shelter) => simulatedStatus(shelter, event);
  };
}
