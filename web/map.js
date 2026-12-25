// The damage map: a before-and-after picture, a ranked list of communities, and an aerial close-up of the worst spot in each.
{
  const $ = (id) => document.getElementById(id);
  const count = (n) => n.toLocaleString('en-US');
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const share = (a) => a.severe / a.checked;
  const percent = (a) => `${Math.round(share(a) * 100)}%`;
  // The server builds the same link in src/damage.js.
  const slug = (a) => `${a.parish} ${a.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const TOWNS = [['Montego Bay', 18.476, -77.921], ['Negril', 18.268, -78.348], ['Lucea', 18.451, -78.174], ['Falmouth', 18.493, -77.656],
    ['Savanna-la-Mar', 18.205, -78.133], ['Black River', 18.012, -77.862], ['Santa Cruz', 18.053, -77.698]];
  const WEST = [[17.85, -78.38], [18.53, -77.64]];
  const RED = '#e4002b';

  // Two maps that always show the same place. Animated zooms would let them drift apart.
  const options = { minZoom: 8, maxZoom: 16, zoomSnap: 0.5, zoomAnimation: false, attributionControl: false, maxBounds: [[17.4, -79], [18.9, -77.1]] };
  const before = L.map('map-before', { ...options, zoomControl: false }).fitBounds(WEST);
  const map = L.map('map-after', { ...options, zoomControl: false }).fitBounds(WEST);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  let following = false;
  for (const [one, other] of [[before, map], [map, before]]) {
    one.on('move', () => {
      if (following) return;
      following = true;
      other.setView(one.getCenter(), one.getZoom(), { animate: false });
      following = false;
    });
  }

  // Each picture file covers 4 by 4 standard map tiles, so it is drawn at 1024 pixels.
  const Pictures = L.TileLayer.extend({
    getTileUrl({ x, y }) { return `tiles/${this.options.which}/${this._getZoomForUrl()}/${x}-${y}.webp`; },
  });
  const NOTHING = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  const place = L.divIcon({ className: 'town', html: '', iconSize: null });
  for (const [each, which] of [[before, 'before'], [map, 'after']]) {
    new Pictures('', { which, tileSize: 1024, minNativeZoom: 11, maxNativeZoom: 14, bounds: [[17.77, -78.42], [18.58, -77.6]], errorTileUrl: NOTHING }).addTo(each);
    for (const [name, lat, lon] of TOWNS) {
      const label = L.marker([lat, lon], { interactive: false, keyboard: false, icon: L.divIcon({ ...place.options, html: name }) });
      const fit = () => { if (each.getZoom() < 13) label.addTo(each); else label.remove(); };
      each.on('zoomend', fit);
      fit();
    }
  }

  // Slide view: both pictures fill the space, and everything right of the divider is "after".
  let split = 0.5;
  function move(to) {
    split = Math.min(1, Math.max(0, to));
    $('views').style.setProperty('--cut', `${split * 100}%`);
    $('divider').style.left = `${split * 100}%`;
    $('divider').setAttribute('aria-valuenow', Math.round(split * 100));
  }
  $('divider').addEventListener('pointerdown', (e) => { $('divider').setPointerCapture(e.pointerId); e.preventDefault(); $('divider').focus({ preventScroll: true }); });
  $('divider').addEventListener('pointermove', (e) => {
    if (!$('divider').hasPointerCapture(e.pointerId)) return;
    const box = $('views').getBoundingClientRect();
    move((e.clientX - box.left) / box.width);
  });
  $('divider').addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -0.05, ArrowRight: 0.05, Home: -1, End: 1 }[e.key];
    if (step) { e.preventDefault(); move(split + step); }
  });

  // Keep the chosen place in the middle when the pictures change size.
  function resize() {
    following = true;
    for (const each of [before, map]) each.invalidateSize({ pan: false });
    following = false;
    look();
  }
  new ResizeObserver(resize).observe($('map-after'));
  for (const id of ['view-side', 'view-slide']) {
    $(id).addEventListener('change', () => { $('picture').classList.toggle('slide', $('view-slide').checked); });
  }

  let areas = [];
  let buildings = [];
  let current = null;
  const circles = new Map();
  const canvas = L.canvas({ padding: 0.3 });
  const dots = L.layerGroup().addTo(map);

  /** Badly damaged buildings inside [south, west, north, east]. They are sorted by latitude. */
  function within([south, west, north, east]) {
    let low = 0;
    for (let high = buildings.length; low < high;) {
      const middle = (low + high) >> 1;
      if (buildings[middle][0] < south) low = middle + 1; else high = middle;
    }
    const found = [];
    for (let i = low; i < buildings.length && buildings[i][0] <= north; i += 1) {
      if (buildings[i][1] >= west && buildings[i][1] <= east) found.push(buildings[i]);
    }
    return found;
  }

  // Only ever on the "after" picture, and only when asked for. Far out, a circle for each community. Close in, a dot for each building.
  function drawMarks() {
    const wanted = $('show-damage').checked;
    const close = map.getZoom() >= 13;
    for (const circle of circles.values()) {
      if (wanted && !close) circle.addTo(map); else circle.remove();
    }
    dots.clearLayers();
    if (!wanted || !close) return;
    const b = map.getBounds().pad(0.2);
    const radius = map.getZoom() >= 15.5 ? 5 : 3;
    for (const at of within([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()])) {
      L.circleMarker(at, { renderer: canvas, radius, weight: 1, color: '#fff', fillColor: RED, fillOpacity: 0.9, interactive: false }).addTo(dots);
    }
  }
  map.on('moveend', drawMarks);
  $('show-damage').addEventListener('change', drawMarks);

  /** Point both pictures at the chosen community, or at the whole area. */
  function look() {
    if (current) map.setView(current.at, 13.5, { animate: false });
    else map.fitBounds(WEST, { animate: false });
  }

  function list() {
    const byShare = $('by-share').checked;
    const wanted = plain($('find').value);
    const value = byShare ? share : (a) => a.severe;
    const ranked = [...areas].sort((a, b) => value(b) - value(a));
    const most = value(ranked[0]);
    const shown = ranked.filter((a) => plain(a.name).includes(wanted) || plain(a.parish).includes(wanted));
    $('none').hidden = shown.length > 0;
    $('list').replaceChildren(...shown.map((a) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      const make = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
      const bar = make('i', '');
      bar.style.width = `${Math.max(1, (value(a) / most) * 100)}%`;
      button.type = 'button';
      button.append(make('b', a.name), make('span', byShare ? percent(a) : count(a.severe), 'n'),
        make('small', a.parish), make('small', byShare ? `${count(a.severe)} of ${count(a.checked)}` : `${percent(a)} of those checked`), bar);
      button.addEventListener('click', () => { location.hash = slug(a); });
      row.append(button);
      return row;
    }));
  }

  function show(area, { focus = true } = {}) {
    current = area ?? null;
    $('overview').hidden = Boolean(area);
    $('detail').hidden = !area;
    look();
    if (!area) return;
    $('name').textContent = area.name;
    $('where').textContent = `${area.parish}, Jamaica`;
    $('count').firstElementChild.textContent = count(area.severe);
    $('count').lastElementChild.textContent = `of ${count(area.checked)} buildings checked look badly damaged (${percent(area)}). ${count(area.damaged)} show some damage.`;
    $('look').textContent = `The two pictures show the same ground around ${area.name}. Where green has turned brown, the storm stripped or flattened the trees and plants. Single homes are too small to see in them.`;
    $('notes').textContent = `The count comes from pictures taken ${area.seen.map(day).join(' and ')}.${area.hidden ? ` Cloud hid another ${count(area.hidden)} buildings, so there may be more.` : ''}`;
    const [lat, lon] = area.at;
    $('spot').textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    $('directions').href = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
    $('open').hidden = !area.closeup;
    $('no-picture').hidden = Boolean(area.closeup);
    if (area.closeup) {
      $('thumb').src = `closeups/${area.closeup.file}`;
      $('thumb').alt = `${area.name} from the air on ${day(area.closeup.date)}`;
    }
    $('side').scrollTop = 0;
    if (focus && matchMedia('(max-width: 760px)').matches) $('picture').scrollIntoView();
    if (focus) $('name').focus({ preventScroll: true });
  }
  // Without a place in the address, open on Black River, where the change is plain to see. #all is the whole list.
  const route = (options) => {
    const wanted = location.hash.slice(1) || 'st-elizabeth-black-river';
    show(areas.find((a) => slug(a) === wanted), options);
  };

  function enlarge() {
    const { file, date, box: [west, south, east, north] } = current.closeup;
    $('closeup-name').textContent = `${current.name} after the storm`;
    $('full').src = `closeups/${file}`;
    $('full').alt = $('thumb').alt;
    $('rings').setAttribute('viewBox', '0 0 1200 900');
    $('rings').innerHTML = within([south, west, north, east]).map(([lat, lon]) => {
      const at = `cx="${Math.round(((lon - west) / (east - west)) * 1200)}" cy="${Math.round(((north - lat) / (north - south)) * 900)}" r="16"`;
      return `<circle ${at}/><circle ${at}/>`;
    }).join('');
    $('caption').textContent = `Photographed by a NOAA survey aircraft on ${day(date)}. The view is about 360 metres wide, with north at the top. The rings can sit a few metres off, because some buildings were judged from a different picture. There is no equally sharp picture from before the storm here.`;
    $('closeup').showModal();
  }
  $('open').addEventListener('click', enlarge);
  $('close').addEventListener('click', () => $('closeup').close());
  $('closeup').addEventListener('click', (e) => { if (e.target === $('closeup')) $('closeup').close(); });
  $('marks').addEventListener('change', () => { $('rings').style.display = $('marks').checked ? '' : 'none'; });
  $('back').addEventListener('click', () => { history.pushState(null, '', '#all'); show(null); $('find').focus({ preventScroll: true }); });
  $('find').addEventListener('input', list);
  for (const id of ['by-number', 'by-share']) $(id).addEventListener('change', list);
  addEventListener('hashchange', () => route());
  addEventListener('popstate', () => route({ focus: false }));

  const get = async (path) => {
    const reply = await fetch(path);
    if (!reply.ok) throw new Error(`${path}: ${reply.status}`);
    return reply.json();
  };
  Promise.all([get('damage.json'), get('buildings.json')]).then(([damage, flat]) => {
    areas = damage.areas;
    let [lat, lon] = [0, 0];
    for (let i = 0; i < flat.length; i += 2) {
      lat += flat[i];
      lon += flat[i + 1];
      buildings.push([lat / 1e5, lon / 1e5]);
    }
    const { severe, checked, hidden } = damage.totals;
    $('severe').textContent = count(severe);
    $('of').textContent = `of ${count(checked)} buildings checked look badly damaged`;
    $('hidden').textContent = `Cloud hid another ${count(hidden)} buildings, mostly in St. Elizabeth and St. James, so those parishes may be worse than they look here.`;
    const most = areas[0].severe;
    for (const a of areas) {
      if (!a.severe) continue;
      const text = document.createElement('span');
      text.textContent = `${a.name}: ${count(a.severe)} badly damaged (${percent(a)})`;
      circles.set(a, L.circleMarker(a.at, { radius: 3 + 21 * Math.sqrt(a.severe / most), weight: 1.5, color: '#fff', fillColor: RED, fillOpacity: 0.55 })
        .bindTooltip(text).on('click', () => { location.hash = slug(a); })); // drawMarks puts it on the map
    }
    list();
    route({ focus: false });
    drawMarks();
  }).catch((err) => {
    console.error(err);
    $('of').textContent = 'The damage records did not load. Check your connection and reload the page.';
  });
}
