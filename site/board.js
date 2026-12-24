// The coordinator board. It asks the server for the list every few seconds.
{
  const $ = (id) => document.getElementById(id);
  const make = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const LEVEL = { 1: 'Urgent', 2: 'High', 3: 'Normal' };
  const EMPTY = { waiting: 'Nobody is waiting.', taken: 'No team has a request now.', done: 'Nothing is done yet.' };
  const REFRESH_MS = 4000;
  // The damage map builds the same link.
  const slug = (a) => `${a.parish} ${a.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  let requests = [];
  let labels = { needs: {}, vulnerable: {} };
  let status = 'waiting';
  let chosen = null;
  let before = '';
  let seen = null;
  let clockGap = 0; // this computer's clock may be wrong
  let areas = [];

  const map = L.map('map', { minZoom: 8, maxZoom: 14, zoomSnap: 0.25, attributionControl: false, maxBounds: [[17.2, -79.2], [19.1, -75.4]] });
  map.fitBounds([[17.7, -78.4], [18.53, -76.18]]);
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name);
  const land = L.layerGroup().addTo(map);
  const damage = L.layerGroup().addTo(map);
  const pins = L.layerGroup().addTo(map);
  const labelsFit = () => $('map').classList.toggle('far', map.getZoom() < 8.75);
  map.on('zoomend', labelsFit);
  labelsFit();
  let island;
  function drawIsland() {
    if (!island) return;
    land.clearLayers();
    // A canvas cannot use light-dark(), so read the colour from an element.
    const probe = document.body.appendChild(make('i'));
    const colour = (name) => { probe.style.color = css(name); return getComputedStyle(probe).color; };
    const [fill, line] = [colour('--land'), colour('--road')];
    probe.remove();
    for (const { name, rings } of island.parishes) {
      const shape = L.polygon(rings.map((r) => [r]), { color: line, weight: 1, fillColor: fill, fillOpacity: 1, interactive: false }).addTo(land);
      const widest = rings.reduce((a, b) => (b.length > a.length ? b : a));
      L.marker(name === 'Kingston' ? [17.93, -76.8] : L.latLngBounds(widest).getCenter(), { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: `<span class="parish leaflet-zoom-hide"></span>`, iconSize: [0, 0] }) })
        .addTo(land).getElement().firstChild.textContent = name.replace('Saint', 'St.');
      shape.bringToBack();
    }
    L.polyline(island.roads, { color: line, weight: 1.5, interactive: false }).addTo(land);
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawIsland);

  function waited(from) {
    const minutes = Math.max(0, Math.round((Date.now() + clockGap - from) / 60000));
    if (minutes < 1) return 'just now';
    return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
  }
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const sentence = (list, names) => { const s = list.map((k) => names[k]).join(', '); return s.charAt(0).toUpperCase() + s.slice(1); };
  const when = (r) => (r.status === 'waiting' ? `Called ${waited(r.createdAt)}` : `${r.status === 'taken' ? 'Taken' : 'Done'} ${waited(r.changedAt)}`);

  function problem(text) { $('problem').textContent = text; }

  async function change(id, action) {
    problem('');
    try {
      const reply = await fetch('/api/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action, team: $('team').value }) });
      const result = await reply.json();
      if (reply.status === 401) location.replace('/login/');
      else if (result.reason === 'already_changed') problem(result.status === 'taken' ? `${result.team} already has number ${id}.` : `Number ${id} was already changed by someone else.`);
      else if (!reply.ok) problem('That did not save. Try again.');
    } catch {
      problem('That did not save. Check your connection.');
    }
    await refresh();
  }

  function choose(id, move) {
    chosen = id;
    const r = requests.find((x) => x.id === id);
    if (r && r.status !== status) status = r.status;
    draw();
    if (r?.at && move) map.setView(r.at, Math.max(map.getZoom(), 10.5));
    document.querySelector('#list .chosen')?.scrollIntoView({ block: 'nearest' });
  }

  function card(r) {
    const row = make('li', '', `u${r.urgency}${r.id === chosen ? ' chosen' : ''}`);
    const top = make('p', '', 'top');
    const time = make('span', when(r));
    time.dataset.id = r.id;
    top.append(make('b', `${LEVEL[r.urgency]}, number ${r.id}`), time);
    const title = make('h2');
    const show = make('button', `${r.community}, ${r.parish}`);
    show.type = 'button';
    show.dataset.key = `show-${r.id}`;
    show.addEventListener('click', () => choose(r.id, true));
    title.append(show);
    row.append(top, title);
    if (r.landmark) row.append(make('p', r.landmark));
    const need = make('p');
    need.append(make('b', sentence(r.needs, labels.needs)), ` for ${people(r.people)}`);
    row.append(need);
    const about = [r.injured && 'someone hurt', ...r.vulnerable.map((v) => labels.vulnerable[v])].filter(Boolean).join(', ');
    if (about) row.append(make('p', `Includes ${about}`));
    row.append(make('p', [r.demo ? 'Made-up request' : 'From a call', r.phone_ending ? `phone ending ${r.phone_ending}` : 'phone number hidden', !r.at && 'place not on our map'].filter(Boolean).join(', '), 'soft'));
    if (r.team) row.append(make('p', `${r.status === 'done' ? 'Done by' : 'With'} ${r.team}`));
    const acts = make('div', '', 'acts');
    const act = (text, action, className = '') => {
      const b = make('button', text, className);
      b.type = 'button';
      b.dataset.key = `${action}-${r.id}`;
      b.addEventListener('click', () => { b.disabled = true; change(r.id, action); });
      acts.append(b);
    };
    if (r.status === 'waiting') act('Take this', 'take', 'primary');
    if (r.status === 'taken') act('Mark done', 'done', 'primary');
    if (r.status !== 'waiting') act('Put back in waiting', 'put_back');
    const area = areas.find((a) => a.parish === r.parish && a.name === r.community);
    if (area) {
      const link = make('a', 'See 2025 damage here');
      link.href = `/damage/#${slug(area)}`;
      link.style.cssText = 'display:inline-flex;align-items:center;min-height:44px';
      acts.append(link);
    }
    row.append(acts);
    return row;
  }

  function draw() {
    const focus = document.activeElement?.dataset?.key;
    for (const tab of document.querySelectorAll('#tabs button')) {
      const is = tab.dataset.status;
      tab.setAttribute('aria-pressed', is === status);
      tab.textContent = `${{ waiting: 'Waiting', taken: 'Taken', done: 'Done' }[is]} (${requests.filter((r) => r.status === is).length})`;
    }
    const shown = requests.filter((r) => r.status === status);
    $('list').replaceChildren(...shown.map(card));
    $('empty').hidden = shown.length > 0;
    $('empty').textContent = EMPTY[status];
    if (focus) document.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });

    pins.clearLayers();
    const at = new Map(); // requests from one community would hide each other
    for (const r of requests) {
      if (!r.at || r.status === 'done') continue;
      const here = String(r.at);
      const nth = at.get(here) ?? 0;
      at.set(here, nth + 1);
      const className = `pin u${r.urgency}${r.status === 'taken' ? ' taken' : ''}${r.id === chosen ? ' chosen' : ''}`;
      const tip = make('span', `${LEVEL[r.urgency]}: ${r.community}, ${sentence(r.needs, labels.needs)}${r.team ? `, with ${r.team}` : ''}`);
      L.marker(r.at, { icon: L.divIcon({ className, html: String(r.id), iconSize: [30, 30], iconAnchor: [15 - nth * 24, 15] }), zIndexOffset: (4 - r.urgency) * 1000, title: '', alt: `Request ${r.id}` })
        .bindTooltip(tip).on('click', () => choose(r.id)).addTo(pins);
    }
  }

  async function refresh() {
    try {
      const reply = await fetch('/api/requests');
      if (reply.status === 401) return location.replace('/login/');
      if (!reply.ok) throw new Error(reply.status);
      const { teams, needs, vulnerable, now, requests: latest } = await reply.json();
      clockGap = now - Date.now();
      if ($('problem').dataset.offline) { delete $('problem').dataset.offline; problem(''); }
      if (!$('team').options.length) {
        $('team').append(...teams.map((t) => new Option(t, t)));
        const last = sessionStorage.getItem('team');
        if (teams.includes(last)) $('team').value = last;
      }
      const text = JSON.stringify(latest);
      if (text !== before) {
        before = text;
        requests = latest;
        labels = { needs, vulnerable };
        const fresh = seen && latest.filter((r) => !seen.has(r.id));
        if (fresh?.length) $('news').textContent = fresh.map((r) => `New request, ${LEVEL[r.urgency]}: ${r.community}, ${r.parish}.`).join(' ');
        seen = new Set(latest.map((r) => r.id));
        draw();
      }
      for (const time of document.querySelectorAll('#list [data-id]')) time.textContent = when(requests.find((r) => r.id === Number(time.dataset.id)));
    } catch {
      $('problem').dataset.offline = 'yes';
      problem('Not updating. This list may be out of date. Check your connection.');
    }
    return undefined;
  }

  $('team').addEventListener('change', () => sessionStorage.setItem('team', $('team').value));
  for (const tab of document.querySelectorAll('#tabs button')) tab.addEventListener('click', () => { status = tab.dataset.status; draw(); });

  fetch('/site/island.json').then((r) => r.json()).then((d) => { island = d; drawIsland(); }).catch(console.error);
  fetch('/damage/damage.json').then((r) => r.json()).then((d) => {
    areas = d.areas;
    const most = areas[0].severe;
    for (const a of areas) {
      if (!a.severe) continue;
      L.circleMarker(a.at, { radius: 2 + 16 * Math.sqrt(a.severe / most), weight: 1, color: '#777', fillColor: '#777', fillOpacity: 0.25, interactive: false }).addTo(damage);
    }
    draw();
  }).catch(console.error);
  (async function loop() {
    await refresh();
    setTimeout(loop, REFRESH_MS);
  })();
}
