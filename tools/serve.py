"""Serve docs/ locally the way anonymous.4open.science serves a page.

Every response carries the same sandbox Content-Security-Policy (no allow-same-origin), so
the page runs in an opaque origin, as it would there. GitHub Pages is less strict, so a page
that works here works on both.

    python tools/serve.py                 # http://127.0.0.1:8000/
    python tools/serve.py --fixture       # serve tests/fixtures/slides.js and its images
                                          # in place of the shipped (empty) slide list
"""
import argparse
import functools
import http.server
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
FIXTURES = os.path.join(ROOT, 'tests', 'fixtures')
CSP = 'sandbox allow-scripts allow-popups allow-forms allow-modals'


class Handler(http.server.SimpleHTTPRequestHandler):
    fixture = False

    def end_headers(self):
        self.send_header('Content-Security-Policy', CSP)
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def translate_path(self, path):
        clean = path.split('?', 1)[0].split('#', 1)[0]
        if self.fixture and clean == '/demo/data/slides.js':
            return os.path.join(FIXTURES, 'slides.js')
        if self.fixture and clean.startswith('/demo/fixture/'):
            return os.path.join(FIXTURES, clean[len('/demo/fixture/'):])
        return super().translate_path(path)

    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--fixture', action='store_true')
    args = ap.parse_args()
    Handler.fixture = args.fixture
    handler = functools.partial(Handler, directory=DOCS)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', args.port), handler)
    print(f'serving {DOCS} at http://127.0.0.1:{args.port}/' + (' with the test fixture' if args.fixture else ''), flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
