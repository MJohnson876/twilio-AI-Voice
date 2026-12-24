"""Turn ODPEM's National Emergency Shelter Listing (.xlsx) into data/shelters.json.

Usage: pip install openpyxl && python3 scripts/import_shelters.py LISTING.xlsx SEASON SOURCE_URL
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

PARISHES = {
    'kingstonstandrew': 'Kingston & St. Andrew', 'stcatherine': 'St. Catherine', 'portmore': 'St. Catherine',
    'stthomas': 'St. Thomas', 'portland': 'Portland', 'stmary': 'St. Mary', 'stann': 'St. Ann', 'trelawny': 'Trelawny',
    'stjames': 'St. James', 'hanover': 'Hanover', 'westmoreland': 'Westmoreland', 'stelizabeth': 'St. Elizabeth',
    'manchester': 'Manchester', 'clarendon': 'Clarendon',
}


def clean(value):
    text = re.sub(r'\s+', ' ', str(value or '')).strip()
    return re.sub(r'\s*,(\s*,)*\s*', ', ', re.sub(r'\.,', ',', text)).strip(' ,')


path, season, source = sys.argv[1:]
rows = openpyxl.load_workbook(path, data_only=True).worksheets[0].iter_rows(values_only=True)
shelters, counts, listed, alternative = [], Counter(), Counter(), False
for ser, area, name, location, serves, _ in rows:
    if isinstance(ser, str):  # a heading: a parish, a total, or the start of the back-up shelters
        alternative = 'ALTERNATIVE' in ser.upper()
    if not isinstance(ser, int) or not area or not name:
        continue
    parish = PARISHES[re.sub(r'[^a-z]', '', area.lower())]
    counts[parish] += 1
    listed[clean(area)] += 1
    shelter = {'id': f"{re.sub(r'[^a-z]+', '-', parish.lower()).strip('-')}-{counts[parish]}", 'name': clean(name), 'parish': parish}
    location, serves = clean(location), clean(serves)
    if clean(area) == 'Portmore' and 'portmore' not in location.lower():
        location = f'{location}, Portmore'.strip(' ,')
    if location:
        shelter['location'] = location
    if serves:
        shelter['serves'] = serves
    if alternative:
        shelter['alternative'] = True
    shelters.append(shelter)

out = Path(__file__).parent.parent / 'data' / 'shelters.json'
head = json.dumps({'sample': False, 'source': source, 'season': season}, indent=2)[:-2]
body = ',\n'.join('    ' + json.dumps(s, ensure_ascii=False) for s in shelters)
out.write_text(f'{head},\n  "shelters": [\n{body}\n  ]\n}}\n', encoding='utf-8')
print(len(shelters), 'shelters', dict(listed), sum(s.get('alternative', False) for s in shelters), 'alternative')
