"""Browser tests of the Try page (docs/try/) on the exported demo data.

    pip install pytest playwright && playwright install chromium
    IXTLI_DEMO_DATA=/path/to/export pytest tests/e2e/test_try.py

The data root holds manifest.json, models/ and slides/; by default it is ../../export next to this
repository. Without it the tests skip. PW_CHROME=/usr/bin/google-chrome runs them in an installed
Chrome instead of Playwright's Chromium. The page loads onnxruntime-web from jsDelivr, so the
browser needs the network. The two U-Net tests take about 10 s each on a processor.
"""
import json
import os
import socket
import subprocess
import sys
import time

import pytest
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.environ.get('IXTLI_DEMO_DATA') or os.path.normpath(os.path.join(ROOT, '..', '..', 'export'))
UNET_TIMEOUT = 300000

pytestmark = pytest.mark.skipif(not os.path.isfile(os.path.join(DATA, 'manifest.json')),
                                reason='demo export not found; set IXTLI_DEMO_DATA')


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


@pytest.fixture(scope='module')
def server():
    port = free_port()
    proc = subprocess.Popen([sys.executable, os.path.join(ROOT, 'tools', 'serve_range.py'),
                             '--data', DATA, '--port', str(port)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.1).close()
            break
        except OSError:
            time.sleep(0.1)
    yield f'http://127.0.0.1:{port}/try/?data=/data/'
    proc.terminate()
    proc.wait()


@pytest.fixture(scope='module')
def browser():
    opts = {}
    if os.environ.get('PW_CHROME'):
        opts['executable_path'] = os.environ['PW_CHROME']
    elif os.environ.get('PW_CHANNEL'):
        opts['channel'] = os.environ['PW_CHANNEL']
    with sync_playwright() as p:
        b = p.chromium.launch(**opts)
        yield b
        b.close()


@pytest.fixture(scope='module')
def tasks():
    with open(os.path.join(DATA, 'manifest.json')) as f:
        return json.load(f)['tasks']


@pytest.fixture
def page(browser, server):
    """The page with its default result shown; page.problems collects console errors."""
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    pg = ctx.new_page()
    pg.problems = []
    pg.on('console', lambda m: pg.problems.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: pg.problems.append(str(e)))
    pg.goto(server)
    pg.wait_for_function('() => window.IxtliTry && IxtliTry.result()', timeout=60000)
    yield pg
    ctx.close()


def wait_result(page, **want):
    """Waits until the shown result matches want (task, slide, k, rule) and returns it."""
    cond = ' && '.join(f'r.{k} === {json.dumps(v)}' for k, v in want.items()) or 'true'
    page.wait_for_function(f'(() => {{ const r = IxtliTry.result(); return r && {cond}; }})()', timeout=60000)
    return page.evaluate('IxtliTry.result()')


def draw_again(page):
    seq = page.evaluate('IxtliTry.result().seq')
    page.click('#draw-again')
    page.wait_for_function(f'IxtliTry.result() && IxtliTry.result().seq !== {seq}', timeout=60000)
    return page.evaluate('IxtliTry.result()')


def test_first_slide_runs_on_load(page, tasks):
    t, s = tasks[0], tasks[0]['slides'][0]
    r = page.evaluate('IxtliTry.result()')
    assert (r['task'], r['slide'], r['k'], r['rule']) == (t['task'], s['short_id'], 256, 'sample')
    assert len(r['probs']) == len(t['classes'])
    assert abs(sum(r['probs']) - 1) < 1e-4
    assert abs(sum(r['weights']) - 1) < 1e-3
    assert len(set(r['tiles'])) == 256 and all(0 <= i < s['n_tiles'] for i in r['tiles'])

    assert page.locator('#probs .prob').count() == len(t['classes'])
    best = max(range(len(r['probs'])), key=r['probs'].__getitem__)
    assert t['class_labels'][best] in page.text_content('#verdict')
    assert page.get_attribute('#verdict', 'aria-live') == 'polite'
    assert f"Read 256 of {s['n_tiles']:,} tiles" in page.text_content('#read-line')
    refs = page.text_content('#refs')
    assert 'mean of 30 draws of 256 tiles' in refs and f"all {s['n_tiles']:,} tiles" in refs
    assert page.get_attribute(f'#slide-cards [data-value="{s["short_id"]}"]', 'aria-checked') == 'true'
    assert page.problems == []


def test_draws_agree_with_the_paper(page, tasks):
    # The paper's numbers are means over 30 draws of 256 tiles; single draws vary a little.
    for t in tasks:
        page.click(f'#task-tabs [data-value="{t["task"]}"]')
        draws = [wait_result(page, task=t['task'], slide=t['slides'][0]['short_id'], k=256)]
        draws += [draw_again(page) for _ in range(2)]
        paper = page.evaluate('IxtliTry.slide().paper.ixtli_mean_probabilities["256"]')
        for d in draws:
            assert max(abs(a - b) for a, b in zip(d['probs'], paper)) < 0.03
        mean = [sum(d['probs'][c] for d in draws) / len(draws) for c in range(len(paper))]
        assert max(abs(a - b) for a, b in zip(mean, paper)) < 0.01, (t['task'], mean, paper)
    assert page.problems == []


def test_switching_task_and_slide(page, tasks):
    cam = next(t for t in tasks if t['task'] == 'camelyon17')
    page.click('#task-tabs [data-value="camelyon17"]')
    r = wait_result(page, task='camelyon17', slide=cam['slides'][0]['short_id'])
    assert page.get_attribute('#task-tabs [data-value="camelyon17"]', 'aria-checked') == 'true'
    assert page.locator('#slide-cards [data-value]').count() == len(cam['slides'])

    second = cam['slides'][1]
    page.click(f'#slide-cards [data-value="{second["short_id"]}"]')
    r = wait_result(page, task='camelyon17', slide=second['short_id'])
    assert abs(sum(r['probs']) - 1) < 1e-4
    assert f"{second['n_tiles']:,} tiles" in page.text_content('#slide-meta').replace('\u00a0', ' ')
    assert 'slide=' + second['short_id'] in page.evaluate('location.hash')

    # Quick clicks: only the last slide's result is shown.
    for s in cam['slides'][2:]:
        page.click(f'#slide-cards [data-value="{s["short_id"]}"]')
    last = cam['slides'][-1]
    wait_result(page, slide=last['short_id'])
    page.wait_for_timeout(500)
    assert page.evaluate('IxtliTry.result().slide') == last['short_id']

    rcc = next(t for t in tasks if len(t['classes']) > 2)
    page.click(f'#task-tabs [data-value="{rcc["task"]}"]')
    r = wait_result(page, task=rcc['task'], slide=rcc['slides'][0]['short_id'])
    assert len(r['probs']) == len(rcc['classes'])
    assert page.locator('#probs .prob').count() == len(rcc['classes'])
    assert page.problems == []


def test_budget_and_selection_rule(page):
    page.click('#k-group [data-value="16"]')
    r = wait_result(page, k=16)
    assert len(r['tiles']) == 16 and abs(sum(r['probs']) - 1) < 1e-4
    assert 'Read 16 of' in page.text_content('#read-line')
    assert 'mean of 30 draws of 16 tiles' in page.text_content('#refs')

    page.click('#rule-group [data-value="topk"]')
    r = wait_result(page, k=16, rule='topk')
    assert page.is_disabled('#draw-again')
    scores = page.evaluate('IxtliTry.scores()')
    chosen = set(r['tiles'])
    assert min(scores[i] for i in chosen) >= max(s for i, s in enumerate(scores) if i not in chosen)

    page.click('#rule-group [data-value="sample"]')
    wait_result(page, k=16, rule='sample')
    assert page.is_enabled('#draw-again')
    assert page.problems == []


def test_draw_again_draws_new_tiles(page):
    first = page.evaluate('IxtliTry.result()')
    second = draw_again(page)
    assert set(second['tiles']) != set(first['tiles'])
    assert abs(sum(second['probs']) - 1) < 1e-4
    assert page.problems == []


def test_tile_images_in_gallery_and_on_hover(page):
    gallery = page.locator('#gallery li')
    assert gallery.count() == 24
    page.click('#gallery-more')
    assert gallery.count() == 256
    gallery.first.scroll_into_view_if_needed()
    page.wait_for_function("document.querySelector('#gallery li img').classList.contains('loaded')", timeout=30000)
    assert page.evaluate("document.querySelector('#gallery li img').naturalWidth") == 224

    page.locator('#stage').scroll_into_view_if_needed()
    c = page.evaluate('IxtliTry.boxCenter(1)')
    page.mouse.move(c['x'], c['y'])
    page.wait_for_function("!document.getElementById('tile-pop').hidden && document.getElementById('pop-img').naturalWidth > 0",
                           timeout=30000)
    assert 'Attention' in page.text_content('#pop-main')
    assert page.problems == []


def test_missing_tile_images_leave_the_rest_working(browser, server):
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    ctx.route('**/tiles_offsets.u32', lambda route: route.fulfill(status=404, body='not found'))
    ctx.route('**/tiles.bin', lambda route: route.fulfill(status=404, body='not found'))
    pg = ctx.new_page()
    problems = []
    pg.on('pageerror', lambda e: problems.append(str(e)))
    pg.goto(server)
    pg.wait_for_function('() => window.IxtliTry && IxtliTry.result()', timeout=60000)
    pg.locator('#tiles').scroll_into_view_if_needed()
    pg.wait_for_function("!document.getElementById('gallery-note').hidden", timeout=30000)
    assert 'not online yet' in pg.text_content('#gallery-note')
    assert abs(sum(pg.evaluate('IxtliTry.result().probs')) - 1) < 1e-4
    assert problems == []
    ctx.close()


def test_selector_runs_in_the_browser(page):
    page.click('#unet-run')
    page.wait_for_function('IxtliTry.unet() && IxtliTry.unet().r != null', timeout=UNET_TIMEOUT, polling=500)
    u = page.evaluate('IxtliTry.unet()')
    assert u['r'] > 0.99, u
    assert u['ep'] in ('webgpu', 'wasm')
    assert page.evaluate('IxtliTry.slide().mapSource') == 'browser'
    assert 'r = 0.99' in page.text_content('#unet-status')
    assert page.problems == []


def test_own_image_runs_the_unet(page, tasks):
    t, s = tasks[0], tasks[0]['slides'][0]
    folder = os.path.join(DATA, 'slides', t['task'], s['short_id'])
    page.set_input_files('#own-file', os.path.join(folder, 'unet_input.png'))
    page.wait_for_function('IxtliTry.own()', timeout=UNET_TIMEOUT, polling=500)
    own = page.evaluate('(() => { const o = IxtliTry.own(); return { task: o.task, spots: o.spots }; })()')
    assert own['task'] == t['task']
    # The page's input is the exported unet_input.png, so the map must match the precomputed one.
    r = page.evaluate('''async url => {
        const ref = IxtliLib.decodeF16(await (await fetch(url)).arrayBuffer());
        return IxtliLib.pearson(IxtliTry.own().map, ref);
    }''', f'/data/slides/{t["task"]}/{s["short_id"]}/scores.f16')
    assert r > 0.99
    spots = own['spots']
    assert len(spots) == int(page.get_attribute('#own-k [aria-checked="true"]', 'data-value'))
    cells = [(c % 336, c // 336) for c in spots]
    assert all(max(abs(a[0] - b[0]), abs(a[1] - b[1])) >= 4 for i, a in enumerate(cells) for b in cells[:i])
    assert 'not a diagnosis' in page.text_content('#own')
    assert page.problems == []
