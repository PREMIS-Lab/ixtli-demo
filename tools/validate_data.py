"""Check the demo's data files before publishing.

    python tools/validate_data.py                      # the shipped data
    python tools/validate_data.py --slides tests/fixtures/slides.js --root-map demo/fixture=tests/fixtures

Checks timings.js and slides.js against the format app.js reads, that every image a slide
names exists, is below 300 KB and carries no EXIF, and that docs/demo stays below 8 MB.
Exit code 1 on any problem.
"""
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
MAX_IMAGE = 300 * 1024
MAX_DEMO = 8 * 1024 * 1024
STAGES = {'open', 'thumbnail', 'lowres', 'selector', 'tile_read', 'encoder', 'aggregator'}

errors = []


def fail(msg):
    errors.append(msg)


def load_js(path, name):
    text = open(path, encoding='utf-8').read().strip()
    m = re.fullmatch(r'window\.' + name + r'\s*=\s*(.*);', text, re.S)
    if not m:
        fail(f'{path}: expected "window.{name} = <JSON>;"')
        return None
    try:
        return json.loads(m.group(1))
    except json.JSONDecodeError as e:
        fail(f'{path}: not plain JSON after the prefix ({e})')
        return None


def check_timings(t):
    methods = {m['key'] for m in t.get('methods', [])}
    if not methods:
        fail('timings: no methods')
    for d in t.get('datasets', []):
        for key in ('key', 'label', 'task', 'precision', 'auroc', 'times', 'auroc_source'):
            if key not in d:
                fail(f'timings dataset {d.get("key")}: missing {key}')
        for m in d.get('auroc', {}):
            if m not in methods:
                fail(f'timings {d.get("key")}: AUROC for unknown method {m}')
        for dev, block in d.get('times', {}).items():
            if dev not in t.get('devices', {}):
                fail(f'timings {d["key"]}: unknown device {dev}')
            if not block.get('source'):
                fail(f'timings {d["key"]}/{dev}: missing source')
            for m, v in block.get('methods', {}).items():
                check_time(f'timings {d["key"]}/{dev}/{m}', m, v, methods)


def check_time(where, m, v, methods):
    if m not in methods:
        fail(f'{where}: unknown method')
    if not isinstance(v.get('total'), (int, float)) or v['total'] <= 0:
        fail(f'{where}: total must be a positive number')
    for k, x in v.get('stages', {}).items():
        if k not in STAGES:
            fail(f'{where}: unknown stage {k}')
        if not isinstance(x, (int, float)) or x < 0:
            fail(f'{where}: stage {k} must be a number >= 0')


def resolve(src, root_map):
    for prefix, folder in root_map.items():
        if src.startswith(prefix + '/'):
            return os.path.join(ROOT, folder, src[len(prefix) + 1:])
    return os.path.join(DOCS, src)


def check_image(where, src, root_map):
    if src.startswith('/') or '://' in src or '..' in src.split('/'):
        fail(f'{where}: {src} must be a relative path inside docs/')
        return
    path = resolve(src, root_map)
    if not os.path.isfile(path):
        fail(f'{where}: {src} does not exist')
        return
    if os.path.getsize(path) > MAX_IMAGE:
        fail(f'{where}: {src} is {os.path.getsize(path) // 1024} KB, above 300 KB')
    try:
        from PIL import Image
        with Image.open(path) as im:
            if im.getexif():
                fail(f'{where}: {src} carries EXIF metadata')
    except ImportError:
        pass


def check_box(where, b):
    if not (isinstance(b, list) and len(b) == 4 and all(isinstance(x, (int, float)) for x in b)):
        fail(f'{where}: box must be [x0, y0, x1, y1]')
        return
    x0, y0, x1, y1 = b
    if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
        fail(f'{where}: box {b} outside [0, 1] or empty')


def check_slides(slides, methods, root_map):
    if not isinstance(slides, list):
        fail('slides: expected a list')
        return
    keys = set()
    for s in slides:
        where = f'slide {s.get("key")}'
        for k in ('key', 'dataset', 'slide_id', 'source', 'task', 'classes', 'label', 'n_tiles',
                  'thumbnail', 'budgets', 'run'):
            if k not in s:
                fail(f'{where}: missing {k}')
        if s.get('key') in keys:
            fail(f'{where}: duplicate key')
        keys.add(s.get('key'))
        classes = s.get('classes', [])
        if not isinstance(s.get('label'), int) or not 0 <= s.get('label', -1) < len(classes):
            fail(f'{where}: label must index classes')
        th = s.get('thumbnail', {})
        check_image(where, th.get('src', ''), root_map)
        if s.get('score_map'):
            check_image(where, s['score_map'], root_map)
        for k, b in s.get('budgets', {}).items():
            p = b.get('probabilities', [])
            if len(p) != len(classes) or abs(sum(p) - 1) > 1e-3:
                fail(f'{where} k={k}: probabilities must have one value per class and sum to 1')
            if not k.isdigit() or len(b.get('boxes', [])) != int(k):
                fail(f'{where} k={k}: expected {k} boxes, found {len(b.get("boxes", []))}')
            for box in b.get('boxes', []):
                check_box(f'{where} k={k}', box)
        for c in s.get('crops', []):
            check_image(where, c.get('src', ''), root_map)
            check_box(f'{where} crop', c.get('box'))
        for dev, ms in (s.get('timings') or {}).items():
            for m, v in ms.items():
                check_time(f'{where} timings/{dev}/{m}', m, v, methods)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--timings', default=os.path.join(DOCS, 'demo', 'data', 'timings.js'))
    ap.add_argument('--slides', default=os.path.join(DOCS, 'demo', 'data', 'slides.js'))
    ap.add_argument('--root-map', action='append', default=[],
                    help='prefix=folder: resolve image paths under prefix from folder (relative to the repository)')
    args = ap.parse_args()
    root_map = dict(x.split('=', 1) for x in args.root_map)

    t = load_js(args.timings, 'IXTLI_DEMO_TIMINGS')
    if t:
        check_timings(t)
    s = load_js(args.slides, 'IXTLI_DEMO_SLIDES')
    if s is not None:
        check_slides(s, {m['key'] for m in (t or {}).get('methods', [])}, root_map)
    total = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(os.path.join(DOCS, 'demo')) for f in fs)
    if total > MAX_DEMO:
        fail(f'docs/demo is {total / 1e6:.1f} MB, above 8 MB')

    if errors:
        print('\n'.join(errors))
        sys.exit(1)
    print(f'ok: {len(s or [])} slides, docs/demo {total / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
