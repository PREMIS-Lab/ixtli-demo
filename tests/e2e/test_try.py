"""Browser tests of the Try page (docs/try/) on the exported demo data.

    pip install pytest playwright && playwright install chromium
    IXTLI_DEMO_DATA=/path/to/export pytest tests/e2e/test_try.py

The data root holds manifest.json, models/ and slides/; by default it is ../../export next to this
repository. Without it the tests skip. PW_CHROME=/usr/bin/google-chrome runs them in an installed
Chrome instead of Playwright's Chromium. The page loads onnxruntime-web from jsDelivr, so the
browser needs the network. Each U-Net run takes about 10 s on a processor.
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
    """The page once its first slide is classified; page.problems collects console errors."""
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    pg = ctx.new_page()
    pg.problems = []
    pg.on('console', lambda m: pg.problems.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: pg.problems.append(str(e)))
    pg.goto(server)
    pg.wait_for_function('() => window.IxtliTry && IxtliTry.result()', timeout=180000)
    yield pg
    ctx.close()


def wait_result(page, **want):
    cond = ' && '.join(f'r.{k} === {json.dumps(v)}' for k, v in want.items()) or 'true'
    page.wait_for_function(f'(() => {{ const r = IxtliTry.result(); return r && {cond}; }})()', timeout=180000)
    return page.evaluate('IxtliTry.result()')


def test_runs_live_and_agrees_with_the_paper(page, tasks):
    t, s = tasks[0], tasks[0]['slides'][0]
    r = page.evaluate('IxtliTry.result()')
    assert (r['task'], r['slide'], r['k']) == (t['task'], s['short_id'], 256)
    assert r['unetMs'] > 0 and r['headMs'] > 0                     # both models ran in the page
    assert abs(sum(r['probs']) - 1) < 1e-4 and abs(sum(r['weights']) - 1) < 1e-3
    assert len(set(r['tiles'])) == 256 and all(0 <= i < s['n_tiles'] for i in r['tiles'])
    paper = page.evaluate(f"fetch('/data/slides/{t['task']}/{s['short_id']}/meta.json').then(r => r.json())")
    paper = paper['paper']['ixtli_mean_probabilities']['256']
    assert max(abs(a - b) for a, b in zip(r['probs'], paper)) < 0.03
    page.wait_for_function("document.querySelectorAll('#tiles img[src^=\"blob:\"]').length === 16", timeout=60000)
    assert page.problems == []


def test_budget_draw_and_task(page, tasks):
    page.click('#ks button:nth-child(2)')
    r = wait_result(page, k=16)
    seq = r['seq']
    page.click('#again')
    page.wait_for_function(f'IxtliTry.result() && IxtliTry.result().seq !== {seq}', timeout=60000)
    t = tasks[2]
    page.click('#tasks button:nth-child(3)')
    r = wait_result(page, task=t['task'], slide=t['slides'][0]['short_id'], k=16)
    assert len(r['probs']) == len(t['classes'])
    assert page.problems == []
