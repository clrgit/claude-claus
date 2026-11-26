# The claus server: serves the pages of a project (tasks/TASK/pages/NAME/,
# and artifacts/NAME/ when a project has ready-made ones) from the local
# host, with a document store behind /_api/NAME/COLLECTION[/ID] that the
# page reaches through window.claude.use('db'). The store is the SQLite file
# .claus/store.db of the project. No security: anyone who reaches the port
# reads and writes
import json, mimetypes, os, re, sqlite3, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import claus_pages

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHIM = os.path.join(HERE, 'template', 'claude-shim.js')
NAME = re.compile(r'^[A-Za-z0-9_.-]+$')
lock = threading.Lock()

def now(): return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())

class Store:
    def __init__(self, project):
        os.makedirs(os.path.join(project, '.claus'), exist_ok=True)
        self.db = sqlite3.connect(os.path.join(project, '.claus', 'store.db'), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute('create table if not exists documents (artifact text, collection text, doc_id text, data text, '
                        'version integer, deleted integer default 0, updated_at text, primary key (artifact, collection, doc_id))')
    def version(self, name):
        return self.db.execute('select coalesce(max(version), 0) from documents where artifact = ?', (name,)).fetchone()[0]
    def doc(self, r):
        return {'id': r['doc_id'], 'data': json.loads(r['data']), 'version': r['version'], 'deleted': bool(r['deleted']), 'updatedAt': r['updated_at']}
    def list(self, name, coll, since=0):
        rows = self.db.execute('select * from documents where artifact = ? and collection = ? and version > ? order by version', (name, coll, since))
        return {'docs': [self.doc(r) for r in rows if since > 0 or not r['deleted']], 'version': self.version(name)}
    def get(self, name, coll, i):
        r = self.db.execute('select * from documents where artifact = ? and collection = ? and doc_id = ? and not deleted', (name, coll, i)).fetchone()
        return self.doc(r) if r else None
    def write(self, name, coll, i, data, merge=False, delete=False):
        with lock:
            old = self.get(name, coll, i)
            if delete and not old: return None
            if merge and old: data = dict(old['data'], **data)
            v = self.version(name) + 1
            self.db.execute('insert or replace into documents values (?, ?, ?, ?, ?, ?, ?)',
                            (name, coll, i, json.dumps(old['data'] if delete else data), v, 1 if delete else 0, now()))
            self.db.commit()
            return {'id': i, 'data': data, 'version': v, 'deleted': delete, 'updatedAt': now()}

def wrap(name, page):
    if page[:200].lower().lstrip().startswith('<!doctype'): return page
    # the skeleton a page fragment is wrapped in, the one the claude-artifacts tool uses
    return ('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n'
            '<style>:root{color-scheme:light}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;'
            'background:#faf9f5;color:#141413}img{max-width:100%%}[hidden]:not([hidden=until-found i]){display:none!important}</style>\n'
            '<script src="/_shim/claude-shim.js" data-artifact="%s"></script></head><body>\n%s</body></html>\n' % (name, page))

def handler(project, store):
    art = os.path.join(project, 'artifacts')
    class H(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        def log_message(self, *a): pass
        def send(self, status, body=b'', ctype='application/json', extra=()):
            if isinstance(body, (dict, list)): body = json.dumps(body).encode()
            if isinstance(body, str): body = body.encode()
            self.send_response(status)
            self.send_header('Content-Type', ctype + ('; charset=utf-8' if ctype.startswith('text/') or ctype == 'application/json' else ''))
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            for k, v in extra: self.send_header(k, v)
            self.end_headers()
            if self.command != 'HEAD': self.wfile.write(body)
        def err(self, status, code): self.send(status, {'code': code, 'message': code})
        def body(self):
            n = int(self.headers.get('Content-Length') or 0)
            return json.loads(self.rfile.read(n) or b'{}')
        def api(self, method, parts, query):
            if not parts or not all(NAME.match(p) for p in parts) or len(parts) > 3: return self.err(400, 'bad_request')
            name = parts[0]
            if not os.path.isdir(os.path.join(art, name)) and not claus_pages.source(project, name): return self.err(404, 'not_found')
            if len(parts) == 1: return self.send(200, {'name': name, 'comments': 'anonymous', 'version': store.version(name)})
            if len(parts) == 2:
                if method != 'GET': return self.err(405, 'bad_request')
                since = query.get('since', ['0'])[0]
                return self.send(200, store.list(name, parts[1], int(since) if since.isdigit() else 0))
            if method == 'GET':
                d = store.get(name, parts[1], parts[2])
                return self.send(200, d) if d else self.err(404, 'not_found')
            if method == 'DELETE':
                return self.send(204) if store.write(name, parts[1], parts[2], None, delete=True) else self.err(404, 'not_found')
            data = self.body()
            if not isinstance(data, dict): return self.err(400, 'bad_request')
            self.send(200, store.write(name, parts[1], parts[2], data, merge=(method == 'PATCH')))
        def route(self, method):
            u = urllib.parse.urlsplit(self.path); path = urllib.parse.unquote(u.path)
            parts = [p for p in path.split('/') if p]
            if method == 'HEAD': method = 'GET'
            if parts[:1] == ['_api']: return self.api(method, parts[1:], urllib.parse.parse_qs(u.query))
            if method != 'GET': return self.err(405, 'bad_request')
            if parts[:1] == ['_session'] and len(parts) == 2 and claus_pages.source(project, parts[1]):
                return self.send(200, claus_pages.session(project, parts[1]))
            if path == '/_shim/claude-shim.js': return self.send(200, open(SHIM, 'rb').read(), 'text/javascript')
            if not parts or parts == ['artifacts.html']:
                listed = set(claus_pages.names(project)) | set(n for n in (os.listdir(art) if os.path.isdir(art) else [])
                                                               if os.path.isfile(os.path.join(art, n, 'index.html')))
                rows = ''.join('<li><a href="/%s/">%s</a></li>' % (n, n) for n in sorted(listed))
                return self.send(200, '<!doctype html><meta charset="utf-8"><title>claus</title><body style="font:16px sans-serif;margin:2rem">'
                                      '<h1>Pages of %s</h1><ul>%s</ul>' % (os.path.basename(project), rows), 'text/html')
            if any(p.startswith('.') for p in parts) or not NAME.match(parts[0]): return self.err(404, 'not_found')
            if len(parts) == 1 and not path.endswith('/'): return self.send(301, b'', 'text/plain', [('Location', path + '/')])
            src = claus_pages.source(project, parts[0])
            if src and (len(parts) == 1 or parts[1:] == ['index.html']):
                return self.send(200, wrap(parts[0], claus_pages.render(project, parts[0])), 'text/html',
                                 [('Last-Modified', self.date_time_string(claus_pages.mtime(src)))])
            f = os.path.join(art, *parts) if len(parts) > 1 else os.path.join(art, parts[0], 'index.html')
            if not os.path.isfile(f): return self.err(404, 'not_found')
            if len(parts) == 1 or parts[1:] == ['index.html']:
                return self.send(200, wrap(parts[0], open(f, encoding='utf-8').read()), 'text/html',
                                 [('Last-Modified', self.date_time_string(os.path.getmtime(f)))])
            self.send(200, open(f, 'rb').read(), mimetypes.guess_type(f)[0] or 'application/octet-stream')
        def do_GET(self): self.route('GET')
        def do_HEAD(self): self.route('HEAD')
        def do_PUT(self): self.route('PUT')
        def do_PATCH(self): self.route('PATCH')
        def do_DELETE(self): self.route('DELETE')
    return H

def serve(project, bind='127.0.0.1', port=8787):
    store = Store(project)
    s = ThreadingHTTPServer((bind, port), handler(project, store))
    pidfile = os.path.join(project, '.claus', 'server.pid')
    open(pidfile, 'w').write(str(os.getpid()))
    print('claus: serving the pages of %s on http://%s:%d/' % (project, 'localhost' if bind == '127.0.0.1' else bind, port), flush=True)
    s.serve_forever()
