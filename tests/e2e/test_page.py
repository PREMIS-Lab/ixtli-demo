"""Browser tests of the page under the sandbox CSP of tools/serve.py.

    pip install pytest playwright pillow && playwright install chromium
    pytest tests/e2e
"""
import json
import os
import re
import socket
import subprocess
import sys
import time

import pytest
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def start():
    port = free_port()
    proc = subprocess.Popen([sys.executable, os.path.join(ROOT, 'tools', 'serve.py'), '--port', str(port)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.1).close()
            break
        except OSError:
            time.sleep(0.1)
    return proc, f'http://127.0.0.1:{port}/'


@pytest.fixture(scope='module')
def server():
    proc, url = start()
    yield url
    proc.terminate()


@pytest.fixture(scope='module')
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(channel=os.environ.get('PW_CHANNEL') or None)
        yield b
        b.close()


def load(name, var):
    text = open(os.path.join(ROOT, 'docs', 'demo', 'data', name)).read()
    return json.loads(re.search(r'=\s*(.*);', text, re.S).group(1))


def open_page(browser, url, width=1440, scheme='light'):
    ctx = browser.new_context(viewport={'width': width, 'height': 900}, color_scheme=scheme)
    page = ctx.new_page()
    problems, hosts = [], set()
    page.on('console', lambda m: problems.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: problems.append(str(e)))
    page.on('request', lambda r: hosts.add(r.url.split('/')[2]))
    page.goto(url)
    page.wait_for_selector('#race-lanes .lane')
    return ctx, page, problems, hosts


def test_auroc_and_megabytes_show_from_the_start(server, browser):
    ctx, page, problems, hosts = open_page(browser, server)
    d = load('timings.js', 'IXTLI_DEMO_TIMINGS')['dataset']
    assert page.locator('.lane').count() == 9
    assert page.locator('.lane[data-method="ixtli4"]').count() == 0
    expected = {'ixtli256': ('0.901', '27.5 MB'), 'ats': ('0.880', '27.5 MB'), 'zoommil': ('0.891', '143 MB'),
                'hdmil': ('0.859', '612 MB'), 'admil': ('0.876', '751 MB'), 'eagle': ('0.872', '751 MB'),
                'lrmil': ('0.894', '142 MB'), 'full': ('0.900', '751 MB'), 'thumbcnn': ('0.646', '4.59 MB')}
    for key, (auroc, mb) in expected.items():
        lane = f'.lane[data-method="{key}"]'
        assert page.inner_text(f'{lane} .lane-auroc .v') == auroc
        assert d['auroc'][key] == float(auroc)
        assert page.inner_text(f'{lane} .mb-val') == mb
        assert page.inner_text(f'{lane} .lane-status') == ''
    assert page.inner_text('#race-clock') == '0.0 s'
    assert page.locator('script[src*="?v="]').count() == 3     # cache busting on GitHub Pages
    assert problems == []
    assert hosts == {server.split('/')[2]}
    ctx.close()


def test_clock_stops_with_ixtli_and_the_others_keep_running(server, browser):
    ctx, page, problems, _ = open_page(browser, server)
    assert page.inner_text('#race-scale') == 'real time'
    page.click('#race-start')
    page.wait_for_timeout(1500)
    assert 'done' in page.locator('.lane[data-method="thumbcnn"]').get_attribute('class')
    assert 'done' not in page.locator('.lane[data-method="ixtli256"]').get_attribute('class')
    page.wait_for_function("document.getElementById('race-clock').classList.contains('stopped')", timeout=15000)
    page.wait_for_timeout(1200)
    assert page.inner_text('#race-clock') == '8.55 s'
    assert page.inner_text('#race-start') == 'Pause'
    full = page.inner_text('.lane[data-method="full"] .lane-status')
    assert re.fullmatch(r'\d+\.\d s', full) and 9 < float(full.split()[0]) < 185
    assert 'done' not in page.locator('.lane[data-method="full"]').get_attribute('class')
    page.click('#race-end')
    gpu = load('timings.js', 'IXTLI_DEMO_TIMINGS')['dataset']['times']['gpu']['methods']
    expected = {'ixtli256': '8.55 s', 'ats': '8.33 s', 'zoommil': '35.7 s', 'hdmil': '43.0 s',
                'admil': '120 s', 'eagle': '159 s', 'lrmil': '50.7 s', 'full': '185 s', 'thumbcnn': '0.636 s'}
    for key, text in expected.items():
        assert gpu[key]['total'] == float(text.split()[0])
        lane = page.locator(f'.lane[data-method="{key}"]')
        assert lane.locator('.lane-status').inner_text() == text
        assert 'done' in lane.get_attribute('class')
    assert page.inner_text('#race-clock') == '8.55 s'
    assert page.inner_text('#race-start') == 'Replay'
    assert problems == []
    ctx.close()


def test_cpu_race_is_scaled(server, browser):
    ctx, page, problems, _ = open_page(browser, server + '#device=cpu&end')
    assert '600' in page.inner_text('#race-scale')
    assert page.inner_text('#race-clock') == '21 min 7 s'
    assert page.inner_text('.lane[data-method="full"] .lane-status') == '22 h 55 min'
    assert page.inner_text('.lane[data-method="thumbcnn"] .lane-status') == '1.99 s'
    assert page.locator('.lane.done').count() == 9
    ctx.close()
    ctx, page, problems, _ = open_page(browser, server + '#device=cpu&t=5000')
    assert page.inner_text('#race-clock') == '21 min 7 s'
    assert page.inner_text('.lane[data-method="full"] .lane-status') == '1:23:20'
    assert problems == []
    ctx.close()


def test_pipeline_follows_ixtli(server, browser):
    p = load('pipeline.js', 'IXTLI_DEMO_PIPELINE')
    ctx, page, problems, _ = open_page(browser, server)
    assert page.locator('#pipe-stage .boxes circle').count() == p['k']
    assert page.locator('#pipe-mosaic .cell').count() == p['k']
    assert page.locator('#pipe-mosaic .cell.in').count() == 0
    assert 'drawn' not in page.get_attribute('#pipe-stage .boxes', 'class')
    assert page.inner_text('.verdict') == ''
    ctx.close()

    ctx, page, problems, _ = open_page(browser, server + '#t=3.5')       # second batch being read
    assert 'drawn' in page.get_attribute('#pipe-stage .boxes', 'class')
    n = page.locator('#pipe-mosaic .cell.in').count()
    assert p['batch'] < n < 2 * p['batch']
    assert page.locator('#pipe-stage circle.read').count() == n
    assert 'on' in page.get_attribute('.batch-frame', 'class')
    assert 'active' in page.locator('#pipe-steps li').nth(1).get_attribute('class')
    assert page.inner_text('.verdict') == ''
    ctx.close()

    ctx, page, problems, _ = open_page(browser, server + '#end')
    assert 'attend' in page.get_attribute('#pipe-stage .boxes', 'class')
    assert page.locator('#pipe-mosaic .cell.in').count() == p['k']
    assert page.inner_text('.verdict') == '✓ ER+, true label ER+'
    assert page.inner_text('#pipe-class .prob-row >> nth=1').split()[-1] == f'{p["probabilities"][1] * 100:.1f}%'
    top = max(range(p['k']), key=lambda i: p['attention'][i])
    assert page.get_attribute(f'#pipe-mosaic .cell >> nth={top}', 'aria-pressed') == 'true'
    page.click('#pipe-mosaic .cell >> nth=5')
    page.mouse.move(0, 0)
    assert page.get_attribute('#pipe-mosaic .cell >> nth=5', 'aria-pressed') == 'true'
    assert f'{p["attention"][5] * 100:.2f}%' in page.inner_text('.tile-note')
    assert page.locator('#pipe-steps li.done').count() == 4
    assert problems == []
    ctx.close()


@pytest.mark.parametrize('width,scheme', [(390, 'light'), (390, 'dark'), (1440, 'dark'), (1440, 'light'), (820, 'light')])
def test_layout_has_no_horizontal_scroll(server, browser, width, scheme):
    ctx, page, problems, _ = open_page(browser, server + '#end', width=width, scheme=scheme)
    page.wait_for_timeout(800)
    assert page.evaluate('document.documentElement.scrollWidth') <= width
    os.makedirs(os.path.join(ROOT, 'screenshots'), exist_ok=True)
    page.screenshot(path=os.path.join(ROOT, 'screenshots', f'page_{width}_{scheme}.png'), full_page=True)
    assert problems == []
    ctx.close()
