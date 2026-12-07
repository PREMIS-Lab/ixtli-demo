"""Check the demo's data files before publishing.

    python tools/validate_data.py

Checks timings.js and pipeline.js against the format app.js reads, that every image the
pipeline names exists, is below 512 KB and carries no EXIF, and that docs/demo stays below
8 MB. Exit code 1 on any problem.
"""
import base64
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
MAX_IMAGE = 512 * 1024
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
    d = t.get('dataset', {})
    for key in ('label', 'task', 'auroc', 'auroc_source', 'mb', 'mb_source', 'times'):
        if key not in d:
            fail(f'timings dataset: missing {key}')
    for block in ('auroc', 'mb'):
        for m, v in d.get(block, {}).items():
            if m not in methods:
                fail(f'timings {block}: unknown method {m}')
            if v is not None and (not isinstance(v, (int, float)) or v <= 0):
                fail(f'timings {block}/{m}: must be a positive number or null')
    for m in d.get('mb_estimated', {}):
        if m not in d.get('mb', {}):
            fail(f'timings mb_estimated: {m} has no mb value')
    if 'gpu' not in d.get('times', {}) or 'ixtli256' not in d['times']['gpu'].get('methods', {}):
        fail('timings: the pipeline panel needs the GPU stages of ixtli256')
    elif set(d['times']['gpu']['methods']['ixtli256'].get('stages', {})) != STAGES:
        fail('timings: ixtli256 on the GPU needs every stage')
    for dev, block in d.get('times', {}).items():
        if dev not in t.get('devices', {}):
            fail(f'timings: unknown device {dev}')
        if not block.get('source'):
            fail(f'timings {dev}: missing source')
        for m, v in block.get('methods', {}).items():
            where = f'timings {dev}/{m}'
            if m not in methods:
                fail(f'{where}: unknown method')
            if not isinstance(v.get('total'), (int, float)) or v['total'] <= 0:
                fail(f'{where}: total must be a positive number')
            for k, x in v.get('stages', {}).items():
                if k not in STAGES:
                    fail(f'{where}: unknown stage {k}')
                if not isinstance(x, (int, float)) or x < 0:
                    fail(f'{where}: stage {k} must be a number >= 0')


def check_image(where, src):
    if src.startswith('/') or '://' in src or '..' in src.split('/'):
        fail(f'{where}: {src} must be a relative path inside docs/')
        return
    path = os.path.join(DOCS, src)
    if not os.path.isfile(path):
        fail(f'{where}: {src} does not exist')
        return
    if os.path.getsize(path) > MAX_IMAGE:
        fail(f'{where}: {src} is {os.path.getsize(path) // 1024} KB, above 512 KB')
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


def check_pipeline(p):
    for k in ('slide_id', 'classes', 'label', 'n_tiles', 'k', 'batch', 'run', 'thumbnail', 'score_map', 'tiles',
              'boxes', 'score_rank', 'attention', 'features', 'probabilities', 'slide_vector'):
        if k not in p:
            fail(f'pipeline: missing {k}')
    if errors:
        return
    classes, k = p['classes'], p['k']
    if not isinstance(p['label'], int) or not 0 <= p['label'] < len(classes):
        fail('pipeline: label must index classes')
    if not 0 < k <= p['n_tiles']:
        fail('pipeline: k must be between 1 and n_tiles')
    check_image('pipeline thumbnail', p['thumbnail'].get('src', ''))
    check_image('pipeline score map', p['score_map'])
    sprites = p['tiles'].get('sprites', [])
    if len(sprites) * p['batch'] < k or p['tiles'].get('columns', 0) ** 2 != p['batch']:
        fail('pipeline: one square sprite of `batch` tiles per batch')
    for src in sprites:
        check_image('pipeline tiles', src)
    for name in ('boxes', 'score_rank', 'attention'):
        if len(p[name]) != k:
            fail(f'pipeline: expected {k} {name}')
    for b in p['boxes']:
        check_box('pipeline', b)
    if sorted(p['score_rank']) != list(range(1, k + 1)):
        fail('pipeline: score_rank must rank the tiles 1..k')
    if abs(sum(p['attention']) - 1) > 1e-3 or min(p['attention']) < 0:
        fail('pipeline: attention must be weights >= 0 that sum to 1')
    if len(p['probabilities']) != len(classes) or abs(sum(p['probabilities']) - 1) > 1e-3:
        fail('pipeline: probabilities must have one value per class and sum to 1')
    f = p['features']
    try:
        n = len(base64.b64decode(f['int8_base64'], validate=True))
    except (KeyError, ValueError):
        n = -1
    if n != k * f.get('dim', 0) or not f.get('scale', 0) > 0:
        fail('pipeline: features must be k x dim int8 values in base64 with a positive scale')


def main():
    t = load_js(os.path.join(DOCS, 'demo', 'data', 'timings.js'), 'IXTLI_DEMO_TIMINGS')
    if t:
        check_timings(t)
    p = load_js(os.path.join(DOCS, 'demo', 'data', 'pipeline.js'), 'IXTLI_DEMO_PIPELINE')
    if p:
        check_pipeline(p)
    total = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(os.path.join(DOCS, 'demo')) for f in fs)
    if total > MAX_DEMO:
        fail(f'docs/demo is {total / 1e6:.1f} MB, above 8 MB')

    if errors:
        print('\n'.join(errors))
        sys.exit(1)
    print(f'ok: docs/demo {total / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
