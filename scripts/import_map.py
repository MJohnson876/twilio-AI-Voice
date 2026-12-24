"""Build data/map.json: Jamaica's roads, places and shelter positions, from OpenStreetMap.

Download the GeoPackage zips named in LAYERS from https://data.humdata.org (search "hotosm_jam"), unzip them into
one folder, then run: python3 scripts/import_map.py FOLDER
The data is (c) OpenStreetMap contributors, under the Open Database License.
"""
import json
import math
import re
import sqlite3
import struct
import sys
from collections import Counter, defaultdict
from pathlib import Path

LAYERS = ['roads', 'populated_places', 'education_facilities', 'points_of_interest', 'cultural_places']
DATA = Path(__file__).parent.parent / 'data'

# Average driving speeds in km/h, set below the limits because many roads are narrow, steep or winding.
SPEEDS = {
    'motorway': 85, 'trunk': 48, 'primary': 38, 'secondary': 33, 'tertiary': 30, 'unclassified': 22,
    'residential': 20, 'living_street': 12, 'motorway_link': 45, 'trunk_link': 35, 'primary_link': 30,
    'secondary_link': 28, 'tertiary_link': 25,
}
MAX_EDGE_M = 400  # so that a place beside a long road is not joined to it far away
SAME_PLACE_M = 2500  # two places with one name further apart than this are ambiguous
MAX_FROM_COMMUNITY_M = 8000  # a building further than this from the shelter's own community is the wrong one

# Landmarks that a caller may give as a starting point.
LANDMARKS = {'school', 'college', 'university', 'hospital', 'clinic', 'police', 'place_of_worship', 'marketplace',
             'bus_station', 'post_office', 'community_centre', 'library', 'fire_station', 'fuel', 'townhall',
             'mall', 'supermarket'}


def key(text):
    text = re.sub(r'\bsaint\b', 'st', str(text or '').lower())
    return re.sub(r'[^a-z0-9]', '', re.sub(r'\bmount(ain)?\b|\bmtn\b', 'mt', text))


def parish_of(name):
    name = (name or '').replace('Saint ', 'St. ')
    return 'Kingston & St. Andrew' if name in ('Kingston', 'St. Andrew') else name


def metres(a, b):
    x = math.radians(b[1] - a[1]) * math.cos(math.radians((a[0] + b[0]) / 2))
    return 6371000 * math.hypot(x, math.radians(b[0] - a[0]))


def read_wkb(buf, at=0):
    """Return every line or ring in a WKB geometry as a list of (lat, lon)."""
    order = '<' if buf[at] else '>'
    kind = struct.unpack_from(order + 'I', buf, at + 1)[0]
    at += 5
    if kind == 1:
        lon, lat = struct.unpack_from(order + '2d', buf, at)
        return [[(lat, lon)]], at + 16
    count = struct.unpack_from(order + 'I', buf, at)[0]
    at += 4
    if kind == 2 or kind == 3:
        lines = []
        for _ in range(count if kind == 3 else 1):
            n = count
            if kind == 3:
                n = struct.unpack_from(order + 'I', buf, at)[0]
                at += 4
            flat = struct.unpack_from(f'{order}{2 * n}d', buf, at)
            at += 16 * n
            lines.append(list(zip(flat[1::2], flat[::2])))
        return lines, at
    if kind in (4, 5, 6, 7):
        lines = []
        for _ in range(count):
            part, at = read_wkb(buf, at)
            lines += part
        return lines, at
    raise ValueError(f'geometry type {kind}')


def rows(folder, layer, columns):
    path = next(Path(folder).rglob(f'{layer}.gpkg'))
    for geom, *rest in sqlite3.connect(path).execute(f'SELECT geom, {", ".join(columns)} FROM "{layer}"'):
        envelope = [0, 32, 48, 48, 64][(geom[3] >> 1) & 7]
        yield read_wkb(geom, 8 + envelope)[0], *rest


def centre(lines):
    points = [p for line in lines for p in line]
    return tuple((min(c) + max(c)) / 2 for c in zip(*points))


def unique(points):
    """One position for points that share a name, or None if they are too far apart to be one place."""
    middle = centre([points])
    return middle if all(metres(middle, p) <= SAME_PLACE_M for p in points) else None


# Port Royal is on a spit just outside the parish outlines, so the export gives it no parish.
OUTLINES = [(parish_of(p['name']), ring) for p in json.loads((DATA.parent / 'site' / 'island.json').read_text())['parishes'] for ring in p['rings']]
MAX_OUTSIDE_M = 1500


def parish_or_nearest(parish, at):
    if parish:
        return parish_of(parish)
    gap, nearest = min((min(metres(at, corner) for corner in ring), name) for name, ring in OUTLINES)
    return nearest if gap <= MAX_OUTSIDE_M else None


def read_places(folder):
    rank = {'city': 0, 'town': 0, 'village': 1, 'suburb': 1}
    found = defaultdict(list)
    for lines, name, place, parish in rows(folder, 'populated_places', ['name', 'place', 'adm1_name']):
        parish = parish_or_nearest(parish, centre(lines)) if name else None
        if parish:
            found[parish, key(name)].append((rank.get(place, 2), name, centre(lines)))
    places = {}
    for where, all_found in found.items():
        # A town outranks a hamlet of the same name.
        best = min(r for r, _, _ in all_found)
        at = unique([p for r, _, p in all_found if r == best])
        if at:
            places[where] = (all_found[0][1], at)
    return places


KINDS = [
    ('school', r'\b(schools?|primary|prep(aratory)?|infant|basic|junior|high|all[- ]?age|a/a|academy|college|technical|early childhood|institute)\b'),
    ('church', r'\b(church|chapel|tabernacle|temple|assembly|kingdom hall|gospel|baptist|methodist|anglican|sda|adventist)\b'),
    ('hall', r'\b(community|civic|hall|centre|center|complex)\b'),
]
FILLER = (r'\b(the|and|of|for|schools?|primary|prep(aratory)?|infant|junior|high|jr|jnr|jh|all[- ]?age|a/a|community|'
          r'cent(re|er)|church|department|dept|excellence|p|district)\b')


def kind_of(name):
    return next((kind for kind, words in KINDS if re.search(words, name.lower())), None)


def is_high_school(name):
    return bool(re.search(r'\bhigh\b', name.lower())) and not re.search(r'\b(primary|junior|jr|jnr)\b', name.lower())


def words_of(name):
    text = re.sub(r"['\u2019.]", '', name.lower()).replace('seventh day adventist', 'sda').replace('seventh-day adventist', 'sda')
    text = re.sub(r'\bmount(ain)?\b|\bmtn\b', 'mt', re.sub(r'\bsaint\b', 'st', text))
    return frozenset(re.sub(r'[^a-z0-9]+', ' ', re.sub(FILLER, ' ', text)).split())


def read_landmarks(folder):
    found = defaultdict(list)
    for layer in LAYERS[2:]:
        shop = 'shop' if layer == 'points_of_interest' else 'NULL'
        for lines, name, amenity, shop, parish in rows(folder, layer, ['name', 'amenity', shop, 'adm1_name']):
            if not name or not (amenity in LANDMARKS or shop in LANDMARKS or layer == 'education_facilities'):
                continue
            parish = parish_or_nearest(parish, centre(lines))
            if parish:
                found[parish].append((name, centre(lines)))
    return found


def add_places_named_by(landmarks, places):
    """Some well-known communities, such as Half Way Tree, are only on the map through their post office or market."""
    civic = (r'\s+(post office|police( station| post)?|market|(branch )?library|health cent(re|er)|transport cent(re|er)|'
             r'fire station|primary( school)?|community cent(re|er))$')
    found = defaultdict(list)
    for parish, all_found in landmarks.items():
        for name, at in all_found:
            place = re.sub(civic, '', name, flags=re.I)
            if place != name and (parish, key(place)) not in places:
                found[parish, key(place)].append((place, at))
    for where, same in found.items():
        at = unique([p for _, p in same])
        if at:
            places[where] = (same[0][0], at)


PARISH_KEYS = {key(p) for p in ['Kingston', 'St. Andrew', 'St. Thomas', 'Portland', 'St. Mary', 'St. Ann', 'Trelawny', 'St. James', 'Hanover',
                                'Westmoreland', 'St. Elizabeth', 'Manchester', 'Clarendon', 'St. Catherine']}


def locate(shelter, places, landmarks):
    """Return (position, how), where how is 'building' or 'community'. A post office area is too wide to use."""
    parish = shelter['parish']

    def place(text):
        return places.get((parish, key(re.sub(r'\bP\.? ?[OA]\b\.?|\b(proper|district)\b', '', text, flags=re.I))), (None, None))[1]

    # An address often ends with the parish, which can also be the name of a school or a town in it.
    parts = [p for p in re.split(r'[,/&]| and ', shelter.get('location', '')) if key(p) and key(p) not in PARISH_KEYS]
    post = [p for p in parts if re.search(r'\bP\.? ?[OA]\b', p)]
    served = [p for p in map(place, re.split(r'[,/&]| and ', shelter.get('serves', ''))) if p]
    own_name = re.sub(r'\b(sda|primary|infant|basic|junior|high|all[- ]?age|schools?|community|cent(re|er)|church|and|&)\b.*', '', shelter['name'], flags=re.I)
    named = place(own_name)
    # Kensington Primary is in Portmore, not in Kensington, so the rest of the entry has to agree with the name.
    where = shelter.get('location', '') + ' ' + shelter.get('serves', '')
    known = served + [p for p in map(place, post) if p]
    if named and known:
        named = named if min(metres(named, p) for p in known) <= MAX_FROM_COMMUNITY_M else None
    elif named and where.strip() and key(own_name) not in key(where):
        named = None
    by_address = next((at for at in map(place, [p for p in parts if p not in post]) if at), None)
    # The most central of the communities it serves is the best single guess.
    by_service = min(served, key=lambda p: sum(metres(p, q) for q in served)) if served else None
    community = by_address or named or by_service
    around = community or next((at for at in map(place, post) if at), None)

    same = [at for name, at in landmarks[parish] if words_of(name) and words_of(name) == words_of(shelter['name'])
            and kind_of(name) == kind_of(shelter['name']) and is_high_school(name) == is_high_school(shelter['name'])]
    building = unique(same) if same else None
    if building and (not around or metres(building, around) <= MAX_FROM_COMMUNITY_M):
        return building, 'building'
    return (community, 'community') if community else (None, None)


def read_roads(folder):
    """Split every road at junctions, and return nodes, edges and road names for the largest connected network."""
    lines = []
    for parts, name, highway, oneway in rows(folder, 'roads', ['name', 'highway', 'oneway']):
        if highway in SPEEDS:
            for line in parts:
                line = [(round(a, 6), round(b, 6)) for a, b in line]
                lines.append((line[::-1] if oneway == '-1' else line, name or '', highway, oneway in ('yes', '-1')))
    used = Counter(p for line, *_ in lines for p in set(line))
    edges = []
    for line, name, highway, oneway in lines:
        start, length = line[0], 0
        for i in range(1, len(line)):
            length += metres(line[i - 1], line[i])
            if used[line[i]] > 1 or i == len(line) - 1 or length > MAX_EDGE_M:
                if line[i] != start:
                    edges.append((start, line[i], length, highway, name, oneway))
                start, length = line[i], 0
    # Drop islands of road that the map does not join to the rest.
    parent = {}

    def root(p):
        while parent.setdefault(p, p) != p:
            parent[p] = parent[parent[p]]
            p = parent[p]
        return p

    for a, b, *_ in edges:
        parent[root(a)] = root(b)
    biggest = Counter(root(p) for p in list(parent)).most_common(1)[0][0]
    kept = [e for e in edges if root(e[0]) == biggest]
    print(f'{len(kept)} of {len(edges)} stretches of road are connected')
    return kept


def main(folder):
    places, landmarks = read_places(folder), read_landmarks(folder)
    add_places_named_by(landmarks, places)
    listing = json.loads((DATA / 'shelters.json').read_text(encoding='utf-8'))
    shelters, how_many = {}, Counter()
    for shelter in listing['shelters']:
        at, how = locate(shelter, places, landmarks)
        how_many[how] += 1
        if at:
            shelters[shelter['id']] = [round(at[0], 5), round(at[1], 5), how]
    print('shelter positions:', dict(how_many))

    # Starting points: communities first, then landmarks whose name is used once in the parish.
    starts = defaultdict(dict)
    for (parish, k), (name, at) in places.items():
        starts[parish][k] = [name, round(at[0], 5), round(at[1], 5)]
    for parish, found in landmarks.items():
        named = defaultdict(list)
        for name, at in found:
            named[key(name)].append((name, at))
        for k, same in named.items():
            at = unique([p for _, p in same])
            if k and at and k not in starts[parish]:
                starts[parish][k] = [same[0][0], round(at[0], 5), round(at[1], 5)]

    edges = read_roads(folder)
    nodes, names, kinds = {}, {'': 0}, list(SPEEDS)
    flat = []
    for a, b, length, highway, name, oneway in edges:
        flat += [nodes.setdefault(a, len(nodes)), nodes.setdefault(b, len(nodes)), max(1, round(length)),
                 kinds.index(highway), names.setdefault(name, len(names)), int(oneway)]
    print(len(nodes), 'junctions,', len(edges), 'stretches,', sum(map(len, starts.values())), 'starting points')
    (DATA / 'map.json').write_text(json.dumps({
        'attribution': 'Map data (c) OpenStreetMap contributors, Open Database License, https://www.openstreetmap.org/copyright',
        'source': 'https://data.humdata.org/organization/hot',
        'shelters': shelters,
        'places': starts,
        'roads': {
            'speeds_kmh': list(SPEEDS.values()),
            'names': list(names),
            'nodes': [round(c * 1e5) for p in nodes for c in p],
            'edges': flat,
        },
    }, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1])
