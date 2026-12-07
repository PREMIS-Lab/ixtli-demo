"""Browser tests of the page under the sandbox CSP of tools/serve.py.

    pip install pytest playwright pillow && playwright install chromium
    python tests/fixtures/make_fixture.py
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


def start(fixture):
    port = free_port()
    cmd = [sys.executable, os.path.join(ROOT, 'tools', 'serve.py'), '--port', str(port)] + (['--fixture'] if fixture else [])
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.1).close()
            break
        except OSError:
            time.sleep(0.1)
    return proc, f'http://127.0.0.1:{port}/'


@pytest.fixture(scope='module')
def servers():
    plain, url = start(False)
    fix, fix_url = start(True)
    yield url, fix_url
    plain.terminate()
    fix.terminate()


@pytest.fixture(scope='module')
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def timings():
    text = open(os.path.join(ROOT, 'docs', 'demo', 'data', 'timings.js')).read()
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


def test_gpu_race_shows_the_paper_times(servers, browser):
    url, _ = servers
    ctx, page, problems, hosts = open_page(browser, url)
    assert page.inner_text('#race-scale').startswith('Real time')
    page.click('#race-start')
    page.wait_for_timeout(1500)
    assert page.locator('.lane[data-method="ixtli4"]').get_attribute('class').find('done') >= 0
    assert 'done' not in page.locator('.lane[data-method="full"]').get_attribute('class')
    page.click('#race-end')
    gpu = timings()['datasets'][0]['times']['gpu']['methods']
    expected = {'ixtli256': '8.55 s', 'ats': '8.33 s', 'zoommil': '35.7 s', 'hdmil': '43.0 s',
                'admil': '120 s', 'eagle': '159 s', 'lrmil': '50.7 s', 'full': '185 s', 'thumbcnn': '0.636 s'}
    for key, text in expected.items():
        assert gpu[key]['total'] == float(text.split()[0])
        assert page.inner_text(f'.lane[data-method="{key}"] .time') == text
    assert '21.6x faster than full bag' in page.inner_text('.lane[data-method="ixtli256"] .lane-status')
    assert problems == []
    assert hosts == {url.split('/')[2]}
    ctx.close()


def test_cpu_race_is_scaled(servers, browser):
    url, _ = servers
    ctx, page, problems, _ = open_page(browser, url + '#device=cpu&end')
    assert '600x' in page.inner_text('#race-scale')
    assert re.fullmatch(r'\d+:\d\d:\d\d', page.inner_text('#race-clock'))
    assert page.inner_text('.lane[data-method="full"] .time') == '22 h 55 min'
    assert '82,509 s' in page.inner_text('.lane[data-method="full"] .lane-status')
    assert page.inner_text('.lane[data-method="ixtli4"] .lane-status') == 'not measured'
    assert problems == []
    ctx.close()


def test_rounded_dataset_has_no_cpu(servers, browser):
    url, _ = servers
    ctx, page, problems, _ = open_page(browser, url)
    page.select_option('#race-dataset', 'cam17')
    assert page.locator('#race-device button[data-device="cpu"]').is_disabled()
    page.click('#race-end')
    assert page.inner_text('.lane[data-method="ixtli256"] .time') == '11 s'
    assert 'rounded' in page.inner_text('#race-caption')
    assert problems == []
    ctx.close()


def test_explorer_empty_then_fixture(servers, browser):
    url, fix_url = servers
    ctx, page, problems, _ = open_page(browser, url)
    assert 'being added' in page.inner_text('#explorer-body')
    ctx.close()
    ctx, page, problems, _ = open_page(browser, fix_url)
    assert page.locator('.stage .tile-box').count() == 256
    assert page.locator('.stage .heat').count() == 1
    page.uncheck('.toggles input[type=checkbox]')
    assert page.locator('.stage .heat').count() == 0
    page.click('.toggles button:has-text("4 tiles")')
    assert page.locator('.stage .tile-box').count() == 4
    assert 'Wrong.' in page.inner_text('.verdict')
    page.locator('.tile-box.has-crop').first.click(force=True)
    assert page.locator('.side img.crop').count() == 1
    page.click('text=Replay this slide')
    assert 'SYNTHETIC-0001' in page.inner_text('#race-override')
    assert problems == []
    ctx.close()


@pytest.mark.parametrize('width,scheme', [(390, 'light'), (390, 'dark'), (1440, 'dark')])
def test_layout_has_no_horizontal_scroll(servers, browser, width, scheme):
    _, fix_url = servers
    ctx, page, problems, _ = open_page(browser, fix_url + '#end', width=width, scheme=scheme)
    assert page.evaluate('document.documentElement.scrollWidth') <= width
    os.makedirs(os.path.join(ROOT, 'screenshots'), exist_ok=True)
    page.screenshot(path=os.path.join(ROOT, 'screenshots', f'page_{width}_{scheme}.png'), full_page=True)
    assert problems == []
    ctx.close()
