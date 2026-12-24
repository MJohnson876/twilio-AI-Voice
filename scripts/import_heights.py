"""Build data/heights.json: where the nearest high ground is from each community, for a possible tsunami.

Needs numpy, scipy, tifffile and imagecodecs. Download the five Copernicus GLO-30 tiles that cover Jamaica (TILES) from
https://copernicus-dem-30m.s3.amazonaws.com/ into one folder, then run: python3 scripts/import_heights.py FOLDER
Run it again whenever data/map.json changes.

ODPEM's disaster booklet says to go 100 feet (30 metres) above the sea, or 2 miles (3 kilometres) inland. The heights
come from satellites, are only good to a few metres, and can include trees and roofs, so this asks for more than that.
"""
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import tifffile
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

from import_map import key as key_of

TILES = ['N17_00_W077_00', 'N17_00_W078_00', 'N18_00_W077_00', 'N18_00_W078_00', 'N18_00_W079_00']
DATA = Path(__file__).parent.parent / 'data'
TOP, LEFT, SIZE = 19, -79, 3600  # the grid covers 17 to 19 north and 79 to 76 west
CELL_M = 30.9

HIGH_M = 45  # ODPEM's 30, and 15 for trees, roofs and error
INLAND_M = 4000  # ODPEM's 3 kilometres, and 1 for a caller who is not in the middle of the community
INLAND_HIGH_M = 10  # but never on ground this low, which a river can flood
SHORE_M, SHORE_HIGH_M = 400, 10  # a road this close to the sea and this low is a road along the shore
SHORE_COST = 4  # how much further to walk to avoid one
MAX_SHORE_M = 500  # more of it than this, and we give only the direction
MAX_TURN = 60  # degrees between the way there and straight away from the sea
MAX_WALK_M = 8000
MAX_SHELTER_M = 12000
MAX_SHELTERS = 4  # the nearest may be full
# How far the real spot may be from the point on the map.
AROUND_M = {'building': 100, 'community': 800}
COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']


def read_grid(folder):
    grid = np.zeros((2 * SIZE, 3 * SIZE), dtype=np.float32)
    for tile in TILES:
        south, west = int(tile[1:3]), -int(tile[8:11])
        row, column = (TOP - south - 1) * SIZE, (west - LEFT) * SIZE
        grid[row:row + SIZE, column:column + SIZE] = tifffile.imread(Path(folder) / f'{tile}.tif')
    return grid


def main(folder):
    heights = read_grid(folder)
    water, _ = ndimage.label(np.abs(heights) < 0.01)
    sea = water == water[0, 0]
    # A cell is narrower than it is tall, by the cosine of the latitude.
    to_sea = ndimage.distance_transform_edt(~sea, sampling=(CELL_M, CELL_M * math.cos(math.radians(18.1))))
    lowest_near = ndimage.minimum_filter(heights, size=5)  # one tree or roof does not make high ground

    def cell(lat, lon):
        return int((TOP - lat) * SIZE), int((lon - LEFT) * SIZE)

    def around(at, metres):
        """The lowest ground, and the shortest way to the sea, within some metres of a place."""
        row, column = cell(*at)
        reach = max(1, round(metres / CELL_M))
        square = (slice(row - reach, row + reach + 1), slice(column - reach, column + reach + 1))
        return float(heights[square].min()), float(to_sea[square].min())

    def is_safe(low, inland):
        return low >= HIGH_M or (inland >= INLAND_M and low >= INLAND_HIGH_M)

    island = json.loads((DATA / 'map.json').read_text())
    points = np.array(island['roads']['nodes'], dtype=float).reshape(-1, 2) / 1e5
    names = island['roads']['names']
    edges = np.array(island['roads']['edges']).reshape(-1, 6)
    edges = edges[edges[:, 3] != 0]  # nobody can walk on the motorway
    rows = ((TOP - points[:, 0]) * SIZE).astype(int)
    columns = ((points[:, 1] - LEFT) * SIZE).astype(int)
    low, inland = lowest_near[rows, columns], to_sea[rows, columns]
    safe = (low >= HIGH_M) | ((inland >= INLAND_M) & (low >= INLAND_HIGH_M))
    a, b, length = edges[:, 0], edges[:, 1], np.maximum(edges[:, 2], 1).astype(float)
    shore = ((inland[a] < SHORE_M) & (low[a] < SHORE_HIGH_M)) | ((inland[b] < SHORE_M) & (low[b] < SHORE_HIGH_M))
    cost = np.where(shore, length * SHORE_COST, length)
    count = len(points)
    # Two roads can join the same junctions. Keep the shorter, because the matrix would add them up.
    best = {}
    for i in np.argsort(-cost):
        best[(a[i], b[i])] = best[(b[i], a[i])] = i
    keys = np.array(list(best))
    graph = coo_matrix((cost[list(best.values())], (keys[:, 0], keys[:, 1])), shape=(count, count)).tocsr()

    used = np.zeros(count, dtype=bool)
    used[a] = used[b] = True
    walkable = np.flatnonzero(used)
    scale = math.cos(math.radians(18.1))

    def metres(p, q):
        return 111195 * np.hypot(p[..., 0] - q[0], (p[..., 1] - q[1]) * scale)

    def junction(at):
        distances = metres(points[walkable], at)
        nearest = distances.argmin()
        return (int(walkable[nearest]), float(distances[nearest])) if distances[nearest] <= 1500 else (None, None)

    def bearing(start, end):
        return math.degrees(math.atan2((end[1] - start[1]) * scale, end[0] - start[0]))

    def compass(angle):
        return COMPASS[round(angle / 45) % 8]

    reach = 78  # cells, about a mile and a half
    up, along = np.mgrid[reach:-reach - 1:-1, -reach:reach + 1]
    disc = np.hypot(up, along * scale) <= reach

    def away_from_sea(at):
        """The bearing in which the distance to the sea grows most, over the ground within about a mile and a half."""
        row, column = cell(*at)
        rise = (to_sea[row - reach:row + reach + 1, column - reach:column + reach + 1] - to_sea[row, column]) * disc
        return math.degrees(math.atan2(float((rise * along * scale).sum()), float((rise * up).sum())))

    def walk_to(end, start, before, from_safety=False):
        """The length of the way found, or None if it goes towards the sea or along the shore."""
        if inland[end] < inland[start] and not from_safety:
            return None
        at, total, by_shore = end, 0, 0
        while at != start:
            i = best[(before[at], at)]
            total += length[i]
            by_shore += length[i] if shore[i] else 0
            at = int(before[at])
            if inland[at] < min(inland[start] - 150, SHORE_M) or (from_safety and shore[i]):
                return None
        return total if by_shore <= MAX_SHORE_M + inland[start] else None

    def stays_dry(at, name):
        """Whether someone who just keeps going that way for a mile stays on land."""
        angle = math.radians(COMPASS.index(name) * 45)
        steps = [cell(at[0] + d * math.cos(angle) / 111195, at[1] + d * math.sin(angle) / 111195 / scale) for d in range(0, 1601, 30)]
        return not any(sea[spot] for spot in steps[7:])  # the first 200 metres can be a pier or a beach

    def keeps_inland(road, at, start_inland):
        """Whether no part of the road is nearer the sea than the start, so that its name cannot lead someone back."""
        ends_of_road = np.unique(edges[edges[:, 4] == road][:, :2])
        near = ends_of_road[metres(points[ends_of_road], at) <= 10000]
        return inland[near].min() >= max(start_inland, SHORE_M)

    # A shelter placed by its community may be in any of the places its entry names, so all of them must be high.
    named = {parish: {k: (lat, lon) for k, (_, lat, lon) in places.items()} for parish, places in island['places'].items()}

    def all_high(shelter):
        parts = re.split(r'[,/&]| and ', f"{shelter.get('serves', '')},{shelter.get('location', '')}")
        parish = key_of(shelter['parish'])
        found = [named[shelter['parish']].get(key_of(p)) for p in parts if key_of(p) and key_of(p) != parish]
        return all(is_safe(*around(at, 400)) for at in found if at)

    listed = {s['id']: s for s in json.loads((DATA / 'shelters.json').read_text())['shelters']}
    shelters, ends = {}, {}
    for shelter, (lat, lon, how) in island['shelters'].items():
        lowest, sea_m = around((lat, lon), AROUND_M[how])
        if is_safe(lowest, sea_m) and (how == 'building' or all_high(listed[shelter])):
            shelters[shelter] = round(lowest)
            at_junction, _ = junction((lat, lon))
            if at_junction is not None:
                ends[shelter] = at_junction

    def add_shelters(entry, start, off_road, costs, before, from_safety=False):
        near = sorted((float(costs[end]), shelter) for shelter, end in ends.items() if np.isfinite(costs[end]))
        found = []
        for _, shelter in near:
            walk = walk_to(ends[shelter], start, before, from_safety)
            if walk is not None:
                found.append([shelter, round(walk + off_road)])
            if len(found) == MAX_SHELTERS:
                break
        if found:
            entry['shelters'] = found

    safe_ends = np.flatnonzero(safe & used)
    out, tally = {}, {'safe': 0, 'way': 0, 'direction': 0}
    for parish, places in island['places'].items():
        for key, (name, *at) in places.items():
            at = tuple(at)
            lowest, sea_m = around(at, 400)
            start, off_road = junction(at)
            if is_safe(lowest, sea_m):
                tally['safe'] += 1
                entry = {'safe': 'high' if lowest >= HIGH_M else 'inland'}
                if start is not None:
                    costs, before = dijkstra(graph, indices=start, limit=MAX_SHELTER_M, return_predecessors=True)
                    add_shelters(entry, start, off_road, costs, before, from_safety=True)
                out.setdefault(parish, {})[key] = entry
                continue
            inland_way = away_from_sea(at)
            entry = {'inland': compass(inland_way)}
            if not stays_dry(at, entry['inland']):
                turned = [compass(inland_way + turn) for turn in (45, -45, 90, -90)]
                entry['inland'] = next((name for name in turned if stays_dry(at, name)), None)
            if start is not None:
                costs, before = dijkstra(graph, indices=start, limit=MAX_SHELTER_M, return_predecessors=True)
                near = safe_ends[costs[safe_ends] <= MAX_WALK_M]
                for end in near[np.argsort(costs[near])][:400]:
                    way = bearing(at, points[end])
                    if abs((way - inland_way + 180) % 360 - 180) > MAX_TURN:
                        continue
                    walk = walk_to(int(end), start, before)
                    if walk is not None and stays_dry(at, compass(way)):
                        entry.update(way=compass(way), walk=round(walk + off_road), to='high' if low[end] >= HIGH_M else 'inland')
                        road = edges[best[(before[end], end)], 4] if end != start else 0
                        if road and keeps_inland(road, points[end], inland[start]):
                            entry['road'] = names[road]
                        break
                add_shelters(entry, start, off_road, costs, before)
            tally['way' if 'way' in entry else 'direction'] += 1
            out.setdefault(parish, {})[key] = entry
    result = {
        'attribution': 'Produced using Copernicus WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. '
                       'The organisations in charge of the Copernicus programme do not incur any liability for any use of the Copernicus WorldDEM-30. Roads and places (c) OpenStreetMap contributors.',
        'official_rule': 'https://www.odpem.gov.jm/wp-content/uploads/2019/08/Natural-Disaster-Booklet-wecompress.com_.pdf',
        'shelters_on_high_ground': shelters,  # and the lowest ground around each, in metres
        'places': out,
    }
    (DATA / 'heights.json').write_text(json.dumps(result, separators=(',', ':'), ensure_ascii=False))
    print([(p, k) for p, places in out.items() for k, v in places.items() if v.get('inland', 1) is None])
    print(tally, len(shelters), 'of', len(island['shelters']), 'placed shelters are on high ground')


main(sys.argv[1])
