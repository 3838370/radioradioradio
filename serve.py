# Serves this folder (the radio) on http://localhost:8765 with browser caching turned off,
# so every reload picks up the latest files.  Usage: python serve.py [port]
# On start (and after each save) it writes patterns/bundle.json and instrumentos/bundle.json:
# every .rad / .inst in one file, so the site loads them in one request each. Run
#   python serve.py --bundle
# to only write them (do it before sending the site, after editing .rad or .inst by hand,
# or after adding or removing a .js module: it also rewrites index.html's modulepreload list).
# It also lets the INSTRUMENTOS panel save sounds to their source files:
#   GET    /__gravar                               -> "ok" (the page knows it can save)
#   PUT    /instrumentos/<papel>/<grupo>/<nome>.inst  writes the file (body = its text)
#   DELETE /instrumentos/<papel>/<grupo>/<nome>.inst  deletes it
# and rewrites instrumentos/index.txt after each. Only .inst files under instrumentos/,
# only from this computer (127.0.0.1).
# And it keeps what the radio measures and records (radio.simulate(), radio.record()):
#   PUT    /__render/<nome>.(wav|md|json|svg)      writes it to renders/ (or to the folder
#                                                  given with --renders <pasta>)
import functools
import json
import http.server
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SOUND = re.compile(r'^/instrumentos/([a-z0-9_]+)/([a-z0-9_]+)/([a-z0-9_]+)\.inst$')
RENDER = re.compile(r'^/__render/([a-z0-9_.-]+\.(?:wav|md|json|svg))$')
RENDERS = os.path.join(ROOT, 'renders')
if '--renders' in sys.argv:
    RENDERS = os.path.abspath(sys.argv[sys.argv.index('--renders') + 1])


def write_bundle(folder, ext):
    """<folder>/bundle.json: [{file, text}] for every <ext> file listed in <folder>/index.txt."""
    base = os.path.join(ROOT, folder)
    with open(os.path.join(base, 'index.txt'), encoding='utf-8') as f:
        files = [l.strip() for l in f if l.strip() and not l.startswith('#')]
    out = []
    for rel in files:
        p = os.path.join(base, *rel.split('/'))
        if rel.endswith(ext) and os.path.exists(p):
            with open(p, encoding='utf-8') as f:
                out.append({'file': rel, 'text': f.read().replace('\r\n', '\n')})
    with open(os.path.join(base, 'bundle.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    return len(out)


def write_bundles():
    return write_bundle('patterns', '.rad'), write_bundle('instrumentos', '.inst')


IMPORT = re.compile(r"""\bfrom\s*['"](\.{1,2}/[^'"]+)['"]|^\s*import\s*['"](\.{1,2}/[^'"]+)['"]""", re.M)


def write_preload():
    """index.html: a <link rel="modulepreload"> for every module src/main.js imports, so the
    browser asks for them all at once (not one level of imports after another: ~10 round
    trips on a phone). Written between the <!-- modulepreload --> lines."""
    seen = []

    def walk(path):
        if path in seen or not os.path.exists(path):
            return
        seen.append(path)
        with open(path, encoding='utf-8') as f:
            src = f.read()
        for a, b in IMPORT.findall(src):
            walk(os.path.normpath(os.path.join(os.path.dirname(path), a or b)))

    walk(os.path.normpath(os.path.join(ROOT, 'src', 'main.js')))
    rels = sorted(os.path.relpath(p, ROOT).replace(os.sep, '/') for p in seen)
    page = os.path.join(ROOT, 'index.html')
    with open(page, encoding='utf-8') as f:
        html = f.read()
    mark = '<!-- modulepreload -->'
    a = html.index(mark) + len(mark)
    b = html.index(mark, a)
    links = ''.join(f'\n  <link rel="modulepreload" href="{r}">' for r in rels)
    new = html[:a] + links + '\n  ' + html[b:]
    if new != html:
        with open(page, 'w', encoding='utf-8', newline='\n') as f:
            f.write(new)
    return len(rels)


def write_index():
    base = os.path.join(ROOT, 'instrumentos')
    files = []
    for dirpath, _, names in os.walk(base):
        for n in names:
            if n.endswith('.inst'):
                files.append(os.path.relpath(os.path.join(dirpath, n), base).replace(os.sep, '/'))
    with open(os.path.join(base, 'index.txt'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('# um ficheiro .inst por som; reescrito pelo serve.py ao gravar\n')
        f.write('\n'.join(sorted(files)) + '\n')
    write_bundle('instrumentos', '.inst')


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    # Windows may register .js as text/plain; browsers refuse ES modules served like that.
    extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map,
                          **{'.js': 'text/javascript', '.mjs': 'text/javascript', '.rad': 'text/plain; charset=utf-8',
                             '.inst': 'text/plain; charset=utf-8'})

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def reply(self, code, text):
        body = text.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split('?')[0] == '/__gravar':
            return self.reply(200, 'ok')
        return super().do_GET()

    def sound_path(self):
        if self.client_address[0] != '127.0.0.1':
            self.reply(403, 'só a partir deste computador')
            return None
        m = SOUND.match(self.path.split('?')[0])
        if not m:
            self.reply(400, 'só ficheiros instrumentos/<papel>/<grupo>/<nome>.inst (letras minúsculas, números, _)')
            return None
        return os.path.join(ROOT, 'instrumentos', m.group(1), m.group(2), m.group(3) + '.inst')

    def do_PUT(self):
        m = RENDER.match(self.path.split('?')[0])
        if m:
            if self.client_address[0] != '127.0.0.1':
                return self.reply(403, 'só a partir deste computador')
            body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
            os.makedirs(RENDERS, exist_ok=True)
            with open(os.path.join(RENDERS, m.group(1)), 'wb') as f:
                f.write(body)
            return self.reply(200, 'gravado')
        path = self.sound_path()
        if not path:
            return
        text = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode('utf-8')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
        write_index()
        self.reply(200, 'gravado')

    def do_DELETE(self):
        path = self.sound_path()
        if not path:
            return
        if not os.path.exists(path):
            return self.reply(404, 'não existe')
        os.remove(path)
        folder = os.path.dirname(path)
        if not os.listdir(folder):
            os.rmdir(folder)
        write_index()
        self.reply(200, 'apagado')


if __name__ == '__main__':
    n_pat, n_inst = write_bundles()
    n_mod = write_preload()
    if '--bundle' in sys.argv:
        print(f'bundles: {n_pat} padrões, {n_inst} sons; index.html: {n_mod} módulos pré-carregados')
        sys.exit(0)
    port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765
    handler = functools.partial(NoCacheHandler, directory=ROOT)
    print(f'radioradioradio on http://localhost:{port}  (Ctrl+C to stop)')
    # a long queue: the site fetches ~600 files at once on start, and the default (5)
    # sometimes refuses a few ("Failed to fetch")
    http.server.ThreadingHTTPServer.request_queue_size = 256
    http.server.ThreadingHTTPServer(('127.0.0.1', port), handler).serve_forever()
