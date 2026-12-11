"""Serve docs/ at / and the exported demo data at /data/, with HTTP Range and CORS.

    python tools/serve_range.py --data /autofs/space/crater_001/projects/ixtli/demo/export --port 8010
    # then open http://127.0.0.1:8010/try/?data=/data/

The data tree is the one the Try page reads from Hugging Face in production (manifest.json,
models/, slides/). Like Hugging Face, the server answers a single byte range with 206 Partial
Content, Accept-Ranges and Content-Range, and allows any origin, so the tile images load the
same way locally. Standard library only.
"""
import argparse
import functools
import http.server
import os
import posixpath
import re
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
RANGE = re.compile(r'bytes=(\d*)-(\d*)')


class _Slice:
    """The part of an open file that a range asks for, read like a file."""

    def __init__(self, f, length):
        self.f, self.left = f, length

    def read(self, n=-1):
        if self.left <= 0:
            return b''
        n = self.left if n is None or n < 0 else min(n, self.left)
        b = self.f.read(n)
        self.left -= len(b)
        return b

    def close(self):
        self.f.close()


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
        '.json': 'application/json', '.onnx': 'application/octet-stream', '.webp': 'image/webp',
    }

    def __init__(self, *args, data=None, verbose=False, **kwargs):
        self.data, self.verbose = data, verbose
        super().__init__(*args, directory=DOCS, **kwargs)

    def translate_path(self, path):
        path = urllib.parse.urlsplit(path).path
        base = DOCS
        if self.data and (path == '/data' or path.startswith('/data/')):
            base, path = self.data, path[len('/data'):] or '/'
        trailing = path.endswith('/')
        out = base
        for word in posixpath.normpath(urllib.parse.unquote(path)).split('/'):
            if word and word not in (os.curdir, os.pardir) and not os.path.dirname(word):
                out = os.path.join(out, word)
        return out + '/' if trailing else out

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges')
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Range')
        self.send_header('Access-Control-Max-Age', '86400')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def send_head(self):
        header = self.headers.get('Range')
        path = self.translate_path(self.path)
        m = RANGE.fullmatch(header.strip()) if header else None
        if not m or not os.path.isfile(path) or m.group(1) == m.group(2) == '':
            return super().send_head()      # no range, a directory, or several ranges: the whole file
        size = os.path.getsize(path)
        if m.group(1):
            start = int(m.group(1))
            end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
        else:
            start, end = max(0, size - int(m.group(2))), size - 1
        if start >= size or start > end:
            self.send_response(416)
            self.send_header('Content-Range', f'bytes */{size}')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return None
        f = open(path, 'rb')
        f.seek(start)
        self.send_response(206)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Length', str(end - start + 1))
        self.send_header('Last-Modified', self.date_time_string(os.path.getmtime(path)))
        self.end_headers()
        return _Slice(f, end - start + 1)

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass                            # the page aborted a request it no longer needs

    def log_message(self, fmt, *args):
        if self.verbose:
            super().log_message(fmt, *args)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', help='root of the exported data (manifest.json, models/, slides/), served at /data/')
    ap.add_argument('--port', type=int, default=8010)
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--verbose', action='store_true', help='log every request')
    args = ap.parse_args()
    data = os.path.abspath(args.data) if args.data else None
    if data and not os.path.isdir(data):
        ap.error(f'no such directory: {data}')
    handler = functools.partial(Handler, data=data, verbose=args.verbose)
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    server.daemon_threads = True
    print(f'serving {DOCS} at http://{args.host}:{args.port}/', flush=True)
    if data:
        print(f'serving {data} at http://{args.host}:{args.port}/data/', flush=True)
        print(f'open http://{args.host}:{args.port}/try/?data=/data/', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
