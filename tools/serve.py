"""Serve docs/ locally the way anonymous.4open.science serves a page.

Every response carries the same sandbox Content-Security-Policy (no allow-same-origin), so
the page runs in an opaque origin, as it would there. GitHub Pages is less strict, so a page
that works here works on both.

    python tools/serve.py                 # http://127.0.0.1:8000/
"""
import argparse
import functools
import http.server
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
CSP = 'sandbox allow-scripts allow-popups allow-forms allow-modals'


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Content-Security-Policy', CSP)
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--port', type=int, default=8000)
    args = ap.parse_args()
    handler = functools.partial(Handler, directory=DOCS)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', args.port), handler)
    print(f'serving {DOCS} at http://127.0.0.1:{args.port}/', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
