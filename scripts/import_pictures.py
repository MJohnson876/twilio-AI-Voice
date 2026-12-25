"""Build the pictures for the damage map, from open data. Run scripts/import_damage.py first, then:
  pip install rasterio numpy pillow
  python3 scripts/import_pictures.py map
  python3 scripts/import_pictures.py closeups

map: web/tiles/before and web/tiles/after, from Copernicus Sentinel-2 satellites (10 metre detail, free to reuse with credit).
closeups: web/closeups, from NOAA survey aircraft (15 cm detail, open to the public). There are none from before the storm.
For another storm, change AREA, BEFORE, AFTER and NOAA_EVENT.
"""
import json
import math
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image, ImageFilter
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject

ROOT = Path(__file__).parent.parent
AREA = (-78.40, 17.82, -77.62, 18.55)  # west, south, east, north
SQUARES = ['17QRA', '17QRV', '17QQA', '17QQV']
# Passes in order of preference. Later ones fill the clouds and gaps of earlier ones.
BEFORE = ['S2C 20251018', 'S2C 20250918', 'S2B 20251023', 'S2C 20251015', 'S2C 20250826', 'S2C 20250707', 'S2B 20251010',
          'S2B 20250801', 'S2C 20250727', 'S2C 20250806']
AFTER = ['S2C 20251107', 'S2B 20251119', 'S2B 20251109', 'S2A 20251126', 'S2C 20251127', 'S2C 20251114']
SENTINEL = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs'
NOAA = 'https://noaa-eri-pds.s3.amazonaws.com/'
NOAA_EVENT = '2025_Hurricane_Melissa/'

ZOOM, MIN_ZOOM, TILE = 14, 11, 256
BIG = 4  # each file is 4 by 4 standard map tiles, which keeps the number of files small
NO_DATA, SHADOW, WATER, CLOUDS = 0, 3, 6, (1, 8, 9, 10)  # Sentinel-2 scene classes
SEA = (12, 34, 56)
CLOSEUPS, WIDTH, HEIGHT, METRES = 30, 1200, 900, 0.3
WORLD = 20037508.342789244


def tile_at(lon, lat):
    n = 2 ** ZOOM
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


X0, Y0 = (int(c) for c in tile_at(AREA[0], AREA[3]))
X1, Y1 = (int(c) + 1 for c in tile_at(AREA[2], AREA[1]))
# The sheet starts on a multiple of this, so that the files line up at every zoom.
STEP = BIG * 2 ** (ZOOM - MIN_ZOOM)
SPAN = 2 * WORLD / 2 ** ZOOM
GRID = {
    'crs': 'EPSG:3857', 'width': (X1 - X0) * TILE, 'height': (Y1 - Y0) * TILE,
    'transform': from_bounds(X0 * SPAN - WORLD, WORLD - Y1 * SPAN, X1 * SPAN - WORLD, WORLD - Y0 * SPAN, (X1 - X0) * TILE, (Y1 - Y0) * TILE),
}


def read_scene(satellite, date, square, layer, resampling):
    """One layer of one 100 km square, on our grid. Passes are sometimes processed in parts, numbered 0, 1 and 2."""
    parts = []
    for part in range(3):
        name = f'{satellite}_{square}_{date}_{part}_L2A'
        url = f'/vsicurl/{SENTINEL}/17/Q/{square[3:]}/{date[:4]}/{int(date[4:6])}/{name}/{layer}.tif'
        try:
            with rasterio.open(url) as src, WarpedVRT(src, **GRID, resampling=resampling, nodata=0) as warped:
                parts.append(warped.read())
        except rasterio.errors.RasterioIOError:
            break
    return parts


def read_pass(which):
    satellite, date = which.split()
    with ThreadPoolExecutor(8) as pool:
        colour = [pool.submit(read_scene, satellite, date, s, 'TCI', Resampling.bilinear) for s in SQUARES]
        kind = [pool.submit(read_scene, satellite, date, s, 'SCL', Resampling.nearest) for s in SQUARES]
        rgb = np.zeros((3, GRID['height'], GRID['width']), np.uint8)
        classes = np.zeros((GRID['height'], GRID['width']), np.uint8)
        for future in colour:
            for part in future.result():
                gap = rgb.max(0) == 0
                rgb[:, gap] = part[:, gap]
        for future in kind:
            for part in future.result():
                gap = classes == 0
                classes[gap] = part[0][gap]
    print(which, f'{(classes > 0).mean():.0%} covered', flush=True)
    return rgb, classes


def widen(mask, pixels):
    """Grow a mask, working at quarter size because clouds are large."""
    small = Image.fromarray(mask[::4, ::4].astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(2 * (pixels // 4) + 1))
    return np.array(small.resize((mask.shape[1], mask.shape[0]), Image.NEAREST)) > 0


def compose(passes):
    out = np.zeros((3, GRID['height'], GRID['width']), np.uint8)
    done = np.zeros(out.shape[1:], bool)
    land, seen = np.zeros(done.shape, np.uint8), np.zeros(done.shape, np.uint8)
    cloudy = None
    for which in passes:
        rgb, classes = read_pass(which)
        clear = (rgb.max(0) > 0) & (classes != NO_DATA) & ~widen(np.isin(classes, CLOUDS), 16) & ~widen(classes == SHADOW, 8)
        ground = clear & (classes != WATER)
        seen += clear
        land += ground
        sea = classes == WATER
        for band in range(3):  # match its colours to the picture so far, so the joins do not show
            both = done & ground
            if both.sum() > 10000:
                gain = out[band][both].mean() / max(1, rgb[band][both].mean())
                rgb[band][~sea] = np.clip(rgb[band][~sea] * np.float32(np.clip(gain, 0.6, 1.6)), 0, 255)
            both = done & clear & sea
            if both.sum() > 10000:  # sun glint adds light to the sea, so take it off rather than scale it
                shift = out[band][both].mean() - rgb[band][both].mean()
                rgb[band][sea] = np.clip(rgb[band][sea] + np.float32(shift), 0, 255)
        new = clear & ~done
        out[:, new] = rgb[:, new]
        done |= new
        if cloudy is None:
            cloudy = np.zeros_like(out)
        hole = (cloudy.max(0) == 0)
        cloudy[:, hole] = rgb[:, hole]
    out[:, ~done] = cloudy[:, ~done]  # cloud in every pass: show the cloud
    is_land = (land * 2 >= seen) & (seen > 0)
    print(f'{done[is_land | ~done].mean():.1%} of the land is clear of cloud', flush=True)
    return out, is_land


def save_tiles(picture, land, name):
    # Open sea is glint and cloud, so fade it to one colour. Keep the coast.
    near = Image.fromarray(land[::16, ::16].astype(np.uint8) * 255).filter(ImageFilter.MedianFilter(3))
    near = near.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(3))
    mask = near.resize((GRID['width'], GRID['height']), Image.BILINEAR)
    curve = [round(255 * min(1, i / 255 * 1.25) ** 0.8) for i in range(256)]  # the originals are dark
    image = Image.fromarray(np.moveaxis(picture, 0, 2)).point(curve * 3)
    image = Image.composite(image, Image.new('RGB', image.size, SEA), mask)
    left, top = X0 // STEP * STEP, Y0 // STEP * STEP
    wide, high = math.ceil((X1 - left) / STEP) * STEP, math.ceil((Y1 - top) / STEP) * STEP
    sheet = Image.new('RGB', (wide * TILE, high * TILE), SEA)
    sheet.paste(image, ((X0 - left) * TILE, (Y0 - top) * TILE))
    written = 0
    side = BIG * TILE
    for zoom in range(ZOOM, MIN_ZOOM - 1, -1):
        shrink = BIG << (ZOOM - zoom)
        for x in range(sheet.width // side):
            for y in range(sheet.height // side):
                tile = sheet.crop((x * side, y * side, (x + 1) * side, (y + 1) * side))
                if all(low == high for low, high in tile.getextrema()):
                    continue
                path = ROOT / 'web' / 'tiles' / name / str(zoom) / f'{left // shrink + x}-{top // shrink + y}.webp'
                path.parent.mkdir(parents=True, exist_ok=True)
                tile.save(path, quality=62)
                written += path.stat().st_size
        sheet = sheet.resize((sheet.width // 2, sheet.height // 2), Image.BOX)
    print(name, f'{written / 1e6:.1f} MB')


def make_map():
    (before, land), (after, more_land) = compose(BEFORE), compose(AFTER)
    land |= more_land  # where one is always cloudy, the other may show that it is not sea
    save_tiles(before, land, 'before')
    save_tiles(after, land, 'after')


def list_noaa():
    """Every NOAA picture as (key, west, north). Each covers a little over 45 seconds of a degree."""
    found, token = [], ''
    while token is not None:
        query = {'list-type': 2, 'prefix': NOAA_EVENT, **({'continuation-token': token} if token else {})}
        text = urllib.request.urlopen(f'{NOAA}?{urllib.parse.urlencode(query)}', timeout=60).read().decode()
        for key in re.findall(r'<Key>([^<]+_RGB/[^<]+\.tif)</Key>', text):
            d = [int(n) for n in re.search(r'C(\d{3})(\d\d)(\d\d)w(\d\d)(\d\d)(\d\d)n', key).groups()]
            found.append((key, -(d[0] + d[1] / 60 + d[2] / 3600), d[3] + d[4] / 60 + d[5] / 3600))
        more = re.search(r'<NextContinuationToken>([^<]+)', text)
        token = more[1] if more else None
    return found


def closeup(area, pictures):
    lat, lon = area['at']
    half_w = WIDTH * METRES / 2 / (111320 * math.cos(math.radians(lat)))
    half_h = HEIGHT * METRES / 2 / 110700
    box = (lon - half_w, lat - half_h, lon + half_w, lat + half_h)
    size = 0.0127
    flights = {}
    for key, west, north in pictures:
        if west < box[2] and west + size > box[0] and north > box[1] and north - size < box[3]:
            flights.setdefault(re.search(r'/(\d{8})\w_RGB/', key)[1], []).append(key)
    for date in sorted(flights):  # the first flight after the storm that saw all of it
        out = np.zeros((3, HEIGHT, WIDTH), np.uint8)
        for key in flights[date]:
            with rasterio.open(f'/vsicurl/{NOAA}{key}') as src:
                part = np.zeros_like(out)
                reproject(rasterio.band(src, (1, 2, 3)), part, dst_transform=from_bounds(*box, WIDTH, HEIGHT), dst_crs='EPSG:4326',
                          resampling=Resampling.average, src_nodata=0, dst_nodata=0)
            gap = out.max(0) == 0
            out[:, gap] = part[:, gap]
        if (out.max(0) > 0).mean() > 0.995:
            name = re.sub(r'[^a-z0-9]+', '-', f"{area['parish']} {area['name']}".lower()).strip('-')
            Image.fromarray(np.moveaxis(out, 0, 2)).save(ROOT / 'web' / 'closeups' / f'{name}.webp', quality=55, method=6)
            return {'file': f'{name}.webp', 'date': f'{date[:4]}-{date[4:6]}-{date[6:]}', 'box': [round(c, 6) for c in box]}
    return None


def make_closeups():
    path = ROOT / 'data' / 'damage.json'
    damage = json.loads(path.read_text(encoding='utf-8'))
    pictures = list_noaa()
    (ROOT / 'web' / 'closeups').mkdir(parents=True, exist_ok=True)
    worst = damage['areas'][:CLOSEUPS]
    with ThreadPoolExecutor(12) as pool:
        for area, made in zip(worst, pool.map(lambda a: closeup(a, pictures), worst)):
            area.pop('closeup', None)
            if made:
                area['closeup'] = made
            else:
                print('no close-up of', area['name'])
    path.write_text(json.dumps(damage, ensure_ascii=False, separators=(',', ':')).replace('{"parish"', '\n{"parish"') + '\n', encoding='utf-8')


if __name__ == '__main__':
    if sys.argv[1] == 'closeups':
        make_closeups()
    else:
        make_map()
