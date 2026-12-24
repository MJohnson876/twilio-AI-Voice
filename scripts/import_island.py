"""Build site/island.json: parish outlines and main roads, drawn behind the requests on the coordinator board.

Download the GeoJSON zip from https://data.humdata.org/dataset/cod-ab-jam and unzip it, then run:
python3 scripts/import_island.py FOLDER/jam_admin1.geojson
Outlines: Social Development Commission, CC BY-IGO. Roads come from data/map.json, (c) OpenStreetMap contributors, ODbL.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
TOLERANCE = 0.0008  # degrees, about 90 metres
MAIN_ROADS = {0, 1, 2}  # motorway, trunk and primary


def simplify(points):
    """Douglas-Peucker, without recursion."""
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        (x1, y1), (x2, y2) = points[a], points[b]
        length = ((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5
        far, at = 0, None
        for i in range(a + 1, b):
            x, y = points[i]
            if length:
                d = abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / length
            else:
                d = ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
            if d > far:
                far, at = d, i
        if far > TOLERANCE:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


parishes = []
for feature in json.loads(Path(sys.argv[1]).read_text())['features']:
    shape = feature['geometry']
    polygons = shape['coordinates'] if shape['type'] == 'MultiPolygon' else [shape['coordinates']]
    rings = [simplify([p[:2] for p in polygon[0]]) for polygon in polygons]
    rings = [[[round(y, 4), round(x, 4)] for x, y in ring] for ring in rings if len(ring) > 4]
    parishes.append({'name': feature['properties']['adm1_name'], 'rings': rings})

roads = json.loads((ROOT / 'data/map.json').read_text())['roads']
nodes, edges = roads['nodes'], roads['edges']
at = lambda n: [round(nodes[2 * n] / 1e5, 4), round(nodes[2 * n + 1] / 1e5, 4)]
lines = []
for i in range(0, len(edges), 6):
    a, b, _, kind = edges[i:i + 4]
    if kind not in MAIN_ROADS:
        continue
    if lines and lines[-1][-1] == at(a):
        lines[-1].append(at(b))
    else:
        lines.append([at(a), at(b)])

(ROOT / 'site/island.json').write_text(json.dumps({'parishes': parishes, 'roads': lines}, separators=(',', ':')) + '\n')
