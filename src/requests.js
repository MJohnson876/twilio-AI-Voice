// Requests for help that callers make, and what has been done about them. The coordinator board shows this list.
// It is kept in memory only: a restart clears it, and a caller's request is deleted after a day.
import { load, matchParish } from './data.js';
import { findPlace } from './travel.js';

export const NEEDS = {
  rescue: 'rescue',
  medical_care: 'medical care',
  power_for_medical_equipment: 'power for medical equipment',
  medicine: 'medicine',
  drinking_water: 'drinking water',
  food: 'food',
  transport: 'a ride to a shelter',
  supplies: 'other supplies',
};
export const VULNERABLE = {
  older_person: 'an older person',
  disabled_person: 'a person with a disability',
  pregnant: 'someone who is pregnant',
  baby_or_young_child: 'a baby or young child',
  needs_daily_medicine: 'someone who needs daily medicine',
};
export const TEAMS = ['Health team', 'Supply team 1', 'Supply team 2', 'Transport team 1', 'Transport team 2'];

const HOUR = 60 * 60 * 1000;
const KEEP_MS = 24 * HOUR;
const RESET_DEMO_MS = 6 * HOUR; // so the made-up requests never look weeks old
const MAX_KEPT = 300;
const MAX_WAITING_PER_CALLER = 3;
const MAX_PEOPLE = 500;

const words = (s, max) => String(s ?? '').replace(/[^\p{L}\p{N} '.,&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const known = (list, names) => Object.keys(names).filter((k) => Array.isArray(list) && list.includes(k));
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** Tidies what the agent took down. Returns { missing } if something essential was not given. */
export function readNeed({ parish, community, landmark, needs, people, vulnerable, injured } = {}) {
  const need = {
    parish: matchParish(parish),
    community: words(community, 60),
    landmark: words(landmark, 80),
    needs: known(needs, NEEDS),
    people: Number.isInteger(people) && people > 0 && people <= MAX_PEOPLE ? people : null,
    vulnerable: known(vulnerable, VULNERABLE),
    injured: injured === true,
  };
  const missing = ['parish', 'community', 'needs', 'people'].filter((k) => !need[k]?.length && typeof need[k] !== 'number');
  if (missing.length) return { missing };
  // Use the map's spelling. The caller hears it read back and can correct it.
  const place = findPlace(need.parish, need.community);
  return { need: { ...need, community: place?.name ?? need.community, at: place?.at ?? null } };
}

/** The same rules for everyone, so the order never depends on how the AI judged a caller. */
export function urgency({ needs, vulnerable, injured }) {
  if (injured || ['rescue', 'medical_care', 'power_for_medical_equipment'].some((n) => needs.includes(n))) return 1;
  if (needs.includes('medicine') || (vulnerable.length && ['drinking_water', 'food', 'transport'].some((n) => needs.includes(n)))) return 2;
  return 3;
}

/** "3 people in Crawford, St. Elizabeth, near the school, need medicine. They include an older person." */
export function describe({ people, community, parish, landmark, needs, vulnerable, injured }) {
  const one = people === 1;
  return [
    `${people} ${one ? 'person' : 'people'} in ${community}, ${parish}${landmark && `, ${landmark}`}, ${one ? 'needs' : 'need'} ${listed(needs.map((n) => NEEDS[n]))}.`,
    vulnerable.length && `${one ? 'This is' : 'They include'} ${listed(vulnerable.map((v) => VULNERABLE[v]))}.`,
    injured && 'Someone is hurt.',
  ].filter(Boolean).join(' ');
}

export function createRequests({ demo = [], now = Date.now } = {}) {
  let requests = [];
  let demoSince = -Infinity;
  let lastId = demo.length;

  function tidy() {
    const time = now();
    requests = requests.filter((r) => r.demo || time - r.createdAt < KEEP_MS);
    if (!demo.length || time - demoSince < RESET_DEMO_MS) return;
    demoSince = time;
    requests = requests.filter((r) => !r.demo);
    demo.forEach(({ minutes_ago: ago, changed_minutes_ago: changed, status = 'waiting', team = null, phone, ...rest }, i) => {
      requests.push({ ...readNeed(rest).need, id: i + 1, demo: true, phone, status, team, createdAt: time - ago * 60_000, changedAt: time - (changed ?? ago) * 60_000 });
    });
  }

  return {
    /** need comes from readNeed, and phone is null if the caller hides their number. */
    add(need, phone) {
      tidy();
      const waiting = requests.filter((r) => r.phone === phone && r.status !== 'done').length;
      if (phone && waiting >= MAX_WAITING_PER_CALLER) return { ok: false, reason: 'too_many_from_this_number' };
      if (requests.length >= MAX_KEPT) return { ok: false, reason: 'board_full' };
      lastId += 1;
      const time = now();
      requests.push({ ...need, id: lastId, demo: false, phone, status: 'waiting', team: null, createdAt: time, changedAt: time });
      return { ok: true, id: lastId };
    },

    /** The caller's most recent request. Only the phone that made it can ask. */
    latestFrom(phone) {
      tidy();
      return (phone && requests.findLast((r) => r.phone === phone && !r.demo)) || null;
    },

    /** For the board: most urgent first, then longest waiting. Never includes a full phone number. */
    list() {
      tidy();
      return requests
        .map(({ phone, ...r }) => ({ ...r, urgency: urgency(r), phone_ending: phone?.slice(-4) ?? null }))
        .sort((a, b) => a.urgency - b.urgency || a.createdAt - b.createdAt);
    },

    /** Taking fails if another team already has it, so two teams are not sent to one place. */
    change(id, action, team) {
      tidy();
      const request = requests.find((r) => r.id === id);
      if (!request) return { ok: false, reason: 'not_found' };
      const allowed = { take: ['waiting'], done: ['taken'], put_back: ['taken', 'done'] }[action];
      if (!allowed || (action === 'take' && !TEAMS.includes(team))) return { ok: false, reason: 'bad_request' };
      if (!allowed.includes(request.status)) return { ok: false, reason: 'already_changed', status: request.status, team: request.team };
      if (action === 'take') Object.assign(request, { status: 'taken', team });
      if (action === 'done') request.status = 'done';
      if (action === 'put_back') Object.assign(request, { status: 'waiting', team: null });
      request.changedAt = now();
      return { ok: true };
    },
  };
}

export const demoRequests = load('demo_requests.json').requests;

// "Yes" and "yes, put me on the board" agree. "Yes, but it is four people" does not, and goes back to the agent.
const AGREEING = new Set(['yes', 'yeah', 'yeh', 'yea', 'yep', 'yah', 'ya', 'yuh', 'ok', 'okay', 'alright', 'aright', 'sure', 'correct', 'right', 'please', 'course', 'ahead', 'put', 'add']);
const FILLER = new Set(['mm', 'hm', 'uh', 'huh', 'all', 'of', 'go', 'that', "that's", 'thats', 'is', 'it', "it's", 'its', 'me', 'us', 'on', 'the', 'to', 'board', 'list', 'do', 'then', 'man', 'mon', 'sir', 'miss', "ma'am", 'maam', 'sah', 'sounds', 'good', 'thank', 'thanks', 'you', 'i', 'would', 'like', 'want', 'mi', 'so']);
export function agrees(spoken) {
  if (spoken.includes('?')) return false;
  const said = spoken.toLowerCase().replaceAll('’', "'").replace(/[^a-z0-9']+/g, ' ').trim().split(' ');
  return said.some((w) => AGREEING.has(w)) && said.every((w) => AGREEING.has(w) || FILLER.has(w));
}

