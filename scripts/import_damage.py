"""Build data/damage.json and web/buildings.json: which communities a storm damaged most, from satellite and aerial pictures.

Download the .gpkg files listed in SOURCES from
https://data.humdata.org/dataset/hurricane-melissa-building-damage-assessment-in-jamaica, and the populated_places
GeoPackage from https://data.humdata.org (search "hotosm_jam"), into one folder. Then run:
  pip install pyproj
  python3 scripts/import_damage.py FOLDER
For another storm, change EVENT and SOURCES to its assessment files, which need the same columns.
Buildings: Microsoft AI for Good Lab, CC BY. Places: (c) OpenStreetMap contributors, Open Database License.
"""
import json
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path

from pyproj import Transformer

from import_map import centre, metres, parish_of, read_places, read_wkb

ROOT = Path(__file__).parent.parent
EVENT = {'storm': 'Hurricane Melissa', 'landfall': '2025-10-28', 'pictures_from': '2025-10-29', 'pictures_to': '2025-11-02'}

# Best first: where two pictures show one building, the first that saw it clearly counts.
SOURCES = [
    ('20251102a_visual_predictions_final.gpkg', '2025-11-02', 'aircraft'),
    ('20251101a_visual_predictions_final.gpkg', '2025-11-01', 'aircraft'),
    ('melissa_20251031_103001011d843000_visual_buildings_results.gpkg', '2025-10-31', 'satellite'),
    ('melissa_1_all_buildings_results.gpkg', '2025-10-29', 'satellite'),
]
SEVERE = 0.5  # share of the building's outline that looks damaged
SAME_BUILDING_M = 8
MAX_FROM_PLACE_M = 2500  # a building further than this from any named community is left out of the ranking
MIN_CHECKED = 50  # fewer buildings than this say little about a community
SPOT = 0.001  # degrees, about 100 metres
CELL = 0.025  # degrees, wider than MAX_FROM_PLACE_M


def read_buildings(path):
    """Yield (lat, lon, damaged share), with None for a building hidden by cloud."""
    db = sqlite3.connect(path)
    table, srs = db.execute('SELECT table_name, srs_id FROM gpkg_geometry_columns').fetchone()
    columns = {row[1] for row in db.execute(f'PRAGMA table_info("{table}")')}
    unknown = 'unknown_pct' if 'unknown_pct' in columns else '0'
    to_degrees = Transformer.from_crs(srs, 4326, always_xy=True)
    found = []
    for geom, share, hidden in db.execute(f'SELECT geom, damage_pct_0m, {unknown} FROM "{table}"'):
        y, x = centre(read_wkb(geom, 8 + [0, 32, 48, 48, 64][(geom[3] >> 1) & 7])[0])
        found.append((x, y, None if hidden or share is None else share))
    lons, lats = to_degrees.transform([f[0] for f in found], [f[1] for f in found])
    return [(lat, lon, share) for lat, lon, (_, _, share) in zip(lats, lons, found)]


class Grid:
    """Finds points near a point."""

    def __init__(self, cell):
        self.cell, self.squares = cell, defaultdict(list)

    def add(self, at, what=None):
        self.squares[int(at[0] // self.cell), int(at[1] // self.cell)].append((at, what))

    def nearest(self, at, within):
        row, column = int(at[0] // self.cell), int(at[1] // self.cell)
        near = [(metres(at, p), what) for r in range(row - 1, row + 2) for c in range(column - 1, column + 2)
                for p, what in self.squares.get((r, c), ())]
        best = min(near, key=lambda n: n[0], default=None)
        return best if best and best[0] <= within else None


def one_of_each(folder):
    """Every building once. A clear view beats a cloudy one."""
    everything = [(at_lat, at_lon, share, date) for name, date, _ in SOURCES
                  for at_lat, at_lon, share in read_buildings(Path(folder) / name)]
    everything.sort(key=lambda b: b[2] is None)  # stable, so SOURCES order is kept
    seen, kept = {}, []
    for _, date, _ in SOURCES:
        seen[date] = Grid(0.0002)
    for building in everything:
        # Two buildings in one picture are never the same one, however close.
        if any(grid.nearest(building[:2], SAME_BUILDING_M) for date, grid in seen.items() if date != building[3]):
            continue
        seen[building[3]].add(building[:2])
        kept.append(building)
    print(len(everything), 'outlines,', len(kept), 'different buildings')
    return kept


def worst_spot(points):
    """The badly damaged building with the most others around it, because the middle of a community can be a field."""
    squares = Counter((round(lat / SPOT), round(lon / SPOT)) for lat, lon in points)

    def around(p):
        row, column = round(p[0] / SPOT), round(p[1] / SPOT)
        return sum(squares[r, c] for r in range(row - 1, row + 2) for c in range(column - 1, column + 2))
    return max(points, key=around, default=None)


def main(folder):
    communities = Grid(CELL)
    for (parish, _), (name, at) in read_places(folder).items():
        communities.add(at, (parish, name, at))
    areas = defaultdict(lambda: {'checked': 0, 'damaged': 0, 'severe': 0, 'hidden': 0, 'dates': set(), 'points': []})
    totals = {'checked': 0, 'damaged': 0, 'severe': 0, 'hidden': 0}
    marks, far = [], 0
    for lat, lon, share, date in one_of_each(folder):
        near = communities.nearest((lat, lon), MAX_FROM_PLACE_M)
        area = areas[near[1]] if near else None
        far += not near
        kinds = ['hidden'] if share is None else ['checked'] + ['damaged'] * (share > 0) + ['severe'] * (share >= SEVERE)
        for kind in kinds:
            totals[kind] += 1
            if area:
                area[kind] += 1
        if area and share is not None:
            area['dates'].add(date)
        if 'severe' in kinds:
            marks.append((round(lat * 1e5), round(lon * 1e5)))
            if area:
                area['points'].append((lat, lon))

    ranked = []
    for (parish, name, at), a in areas.items():
        if a['checked'] < MIN_CHECKED:
            continue
        ranked.append({
            'parish': parish, 'name': name, 'at': [round(c, 5) for c in worst_spot(a['points']) or at],
            **{k: a[k] for k in ('checked', 'damaged', 'severe', 'hidden')},
            'seen': sorted(a['dates']),
        })
    ranked.sort(key=lambda a: (-a['severe'], a['name']))
    print(len(ranked), 'communities;', far, 'buildings are far from any;', totals)
    (ROOT / 'data' / 'damage.json').write_text(json.dumps({
        'event': EVENT,
        'source': 'https://data.humdata.org/dataset/hurricane-melissa-building-damage-assessment-in-jamaica',
        'attribution': 'Building damage: Microsoft AI for Good Lab, CC BY. Places: OpenStreetMap contributors, ODbL.',
        'severe_means': f'at least {SEVERE:.0%} of the outline looks damaged',
        'totals': totals,
        'areas': ranked,
    }, ensure_ascii=False, separators=(',', ':')).replace('{"parish"', '\n{"parish"') + '\n', encoding='utf-8')

    marks.sort()
    flat, last = [], (0, 0)
    for mark in marks:  # differences are shorter to write
        flat += [mark[0] - last[0], mark[1] - last[1]]
        last = mark
    (ROOT / 'web').mkdir(exist_ok=True)
    (ROOT / 'web' / 'buildings.json').write_text(json.dumps(flat, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main(sys.argv[1])
