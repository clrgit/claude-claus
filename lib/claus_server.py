# The claus server: serves the pages of a project (tasks/TASK/pages/NAME/,
# and artifacts/NAME/ when a project has ready-made ones) from the local
# host, with a document store behind /_api/NAME/COLLECTION[/ID] that the
# page reaches through window.claude.use('db'). The store is the SQLite file
# .claus/store.db of the project. No security: anyone who reaches the port
# reads and writes. A write to the store also logs the subscription's usage
# figures (claude -p /usage) to .claus/usage.log when the last entry is older
# than USAGE_EVERY; GET /_usage shows the log. When comments are released on
# the pages of a task and no claus wait or channel of the task has polled
# GET /_held for HELD seconds (claus wait after it has printed comments: longer; an interactive claus start holds
# while its claude runs), or a refresh of a page is requested, the server runs one turn of the task's session
# (claus start TASK --turn), once for the same ids (.claus/turns-tried.json), logged to .claus/turns.log, shown by GET /_turns
import calendar, glob, html, json, mimetypes, os, re, signal, sqlite3, subprocess, sys, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import claus_pages
import claus_help
import claus_stats

import claus_paths
SHIM = claus_paths.template('claude-shim.js')
NAME = re.compile(r'^[A-Za-z0-9_.-]+$')
lock = threading.Lock()

USAGE_EVERY = 24 * 3600                          # seconds between two entries of the usage log
USAGE_CMD = ['claude', '-p', '/usage', '--no-session-persistence', '--output-format', 'json']
USAGE_TIMEOUT = 60
usage_running = threading.Lock()

def now(): return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())

def usage_parse(text):
    # 'Current session: 10% used · resets Nov 26, 8:49am (Europe/Copenhagen)' and the week lines
    # -> 'session 10% (resets Nov 26, 8:49am) week 2% (...) week-Fable 3% (...)', or None
    out = []
    for m in re.finditer(r'^\s*Current (session|week \(([^)]*)\)):\s*(\d+(?:\.\d+)?)% used(?:\s*\S\s*resets ([^(\n]*?))?\s*(?:\([^)]*\))?\s*$', text, re.M):
        kind = 'session' if m.group(1) == 'session' else 'week' if m.group(2) == 'all models' else 'week-' + re.sub(r'\s+', '-', m.group(2))
        out.append('%s %s%%%s' % (kind, m.group(3), ' (resets %s)' % m.group(4) if m.group(4) else ''))
    return ' '.join(out) if out else None

def usage_last(log):
    # the time of the last entry of the log, in seconds, or None
    try: lines = [l for l in open(log, encoding='utf-8').read().splitlines() if l.strip()]
    except OSError: return None
    for l in reversed(lines):
        try: return calendar.timegm(time.strptime(l.split()[0], '%Y-%m-%dT%H:%M:%SZ'))
        except (ValueError, IndexError): continue
    return None

def usage_run(project):
    log = os.path.join(project, '.claus', 'usage.log')
    try:
        cwd = os.path.join(project, '.claus', 'usage-cwd')          # so no session of the project's own appears
        os.makedirs(cwd, exist_ok=True)
        try:
            p = subprocess.run(USAGE_CMD, cwd=cwd, capture_output=True, text=True, timeout=USAGE_TIMEOUT, stdin=subprocess.DEVNULL)
            if p.returncode != 0:
                line = 'failed: exit %d %s' % (p.returncode, (p.stderr or p.stdout).strip()[:200])
            else:
                try: text = json.loads(p.stdout).get('result') or ''
                except (ValueError, AttributeError): text = p.stdout
                line = usage_parse(text) or 'unparsed ' + text.strip()[:200]
        except FileNotFoundError: line = 'failed: claude not found'
        except subprocess.TimeoutExpired: line = 'failed: timeout after %d s' % USAGE_TIMEOUT
        except OSError as e: line = 'failed: %s' % e
        with open(log, 'a', encoding='utf-8') as f: f.write('%s %s\n' % (now(), ' '.join(line.split())))
    finally: usage_running.release()

def usage_check(project):
    # called at a write to the store: start a run when the last entry is USAGE_EVERY old, at most one at a time
    last = usage_last(os.path.join(project, '.claus', 'usage.log'))
    if last is not None and time.time() - last < USAGE_EVERY: return
    if not usage_running.acquire(blocking=False): return
    threading.Thread(target=usage_run, args=(project,), daemon=True).start()

# Turns of a session run by the server
HELD = 30                                        # seconds a poll of claus wait or the channel holds its task
TURN_QUIET = 60                                  # live mode: seconds comments must be unchanged, as claus wait --quiet
TURN_EVERY = 5                                   # seconds between two checks
TURN_TIMEOUT = 30 * 60
turn_running = threading.Lock()                  # one turn at a time for the whole server
held = {}                                        # task -> the time until which a claus wait or channel holds it
turning = [None]                                 # the task of the turn the server runs, or None

def turns_on(project, task):
    # the setting server-turns: the task's value in claus.json > the project's > true
    try: conf = json.load(open(os.path.join(project, 'claus.json')))
    except (OSError, ValueError): conf = {}
    on = conf.get('server-turns', True)
    t = (conf.get('tasks') or {}).get(task) or {}
    return t.get('server-turns', on) is not False

REFRESH = '(refresh)'                            # key of an open refresh request among the waiting ones: '(refresh) REQUESTED'

def turn_waiting(store, name, held=None):
    # the released unhandled comments of a page, as waiting() of bin/claus: {id: (text, updatedAt, choice)}, manual;
    # the ids of the unhandled ones held back in manual mode are added to the list held when one is given;
    # an open refresh request (sync/refresh, as refresh_open of bin/claus) is the id '(refresh) REQUESTED'
    items = {d['id']: d['data'] for d in store.list(name, 'comments')['docs'] if not d.get('deleted')}
    st = (store.get(name, 'sync', 'state') or {}).get('data') or {}
    manual = st.get('mode') == 'manual'
    released = st.get('released', '') if manual else None
    answered = {c.get('replyTo') for c in items.values() if c.get('by') == 'claude'}
    out = {}
    for i, c in items.items():
        if c.get('by') == 'claude' or not c.get('text') or c.get('handled') or i in answered: continue
        if released is not None and not c.get('from') and str(c.get('updatedAt') or c.get('createdAt') or '') > released:   # claus send: never held
            if held is not None: held.append(i)
            continue
        out[i] = (c.get('text'), c.get('updatedAt'), c.get('choice'))
    r = (store.get(name, 'sync', 'refresh') or {}).get('data') or {}
    if r.get('requested') and not str(r.get('done') or '') >= str(r['requested']):
        out['%s %s' % (REFRESH, r['requested'])] = ('refresh',)
    return out, manual

def turn_replies(store, task, names):
    # the answers to the messages the task sent another task's session (claus send, field from) that it has not seen
    # (field seenBy), on the pages names, as replies() of bin/claus: {(page, id)}
    out = set()
    for name in names:
        items = {d['id']: d['data'] for d in store.list(name, 'comments')['docs'] if not d.get('deleted')}
        sent = {i for i, c in items.items() if c.get('from') == task}
        if sent: out |= {(name, i) for i, c in items.items() if c.get('by') == 'claude' and c.get('replyTo') in sent
                         and c.get('text') and not c.get('seenBy')}
    return out

def turn_tasks(project):
    # task -> its page names
    out = {}
    for d in glob.glob(os.path.join(project, 'tasks', '*', 'pages', '*', 'page.json')):
        d = os.path.dirname(d); out.setdefault(os.path.basename(os.path.dirname(os.path.dirname(d))), []).append(os.path.basename(d))
    return out

TOKENS = (('in', 'input_tokens', 'inputTokens'), ('cache-read', 'cache_read_input_tokens', 'cacheReadInputTokens'),
          ('cache-write', 'cache_creation_input_tokens', 'cacheCreationInputTokens'), ('out', 'output_tokens', 'outputTokens'))

def turn_requests(project, sid, started):
    # the model requests of this turn: distinct assistant message ids in the transcript of the session (and of its
    # agents) from the start of the turn on; None when there is no transcript
    main = claus_pages.transcript_file(project, sid); d = os.path.dirname(main)
    if not os.path.isfile(main): return None, None
    def count(f):
        seen = set()
        try:
            for line in open(f, encoding='utf-8', errors='replace'):
                try: e = json.loads(line)
                except ValueError: continue
                m = e.get('message') if isinstance(e, dict) else None
                if (e.get('type') == 'assistant' and isinstance(m, dict) and m.get('id')
                        and str(e.get('timestamp', ''))[:19] >= started[:19]): seen.add(m['id'])
        except OSError: pass
        return len(seen)
    agents = [f for f in glob.glob(os.path.join(d, sid, 'subagents', '*.jsonl')) if os.path.getmtime(f) >= time.time() - TURN_TIMEOUT - 60]
    return count(main), sum(count(f) for f in agents)

def turn_first(project, sid, started):
    # whether the session began with this turn: no entry of its transcript is older than the start of the turn
    try:
        for line in open(claus_pages.transcript_file(project, sid), encoding='utf-8', errors='replace'):
            try: e = json.loads(line)
            except ValueError: continue
            t = str(e.get('timestamp', ''))[:19] if isinstance(e, dict) else ''
            if t: return t >= started[:19]
    except OSError: pass
    return False

def turn_figures(project, r, started):
    # the fields of a turns.log line that count the turn alone. usage and num_turns of the json result are those of
    # this claude -p run; total_cost_usd and modelUsage add up the whole session, over every resume (evidence
    # tasks/main/evidence/turn-cost.txt). So the cost of the turn is the session's total less the total logged at
    # the turn before (session-cost of the last line with the same session), or the total when modelUsage holds no
    # more tokens than usage (a new session)
    sid = r.get('session_id') if isinstance(r.get('session_id'), str) and NAME.match(r.get('session_id')) else None
    u = r.get('usage') if isinstance(r.get('usage'), dict) else {}
    out = ['session %s' % (sid or '-')]
    if sid:
        req, agents = turn_requests(project, sid, started)
        out.append('requests %s' % ('-' if req is None else req))
        if agents: out.append('agent-requests %d' % agents)
    out += ['%s %s' % (k, u.get(a, '-')) for k, a, _ in TOKENS]
    out.append('turns %s' % r.get('num_turns', '-'))
    total = r.get('total_cost_usd')
    if not isinstance(total, (int, float)): return out + ['cost -']
    mu = [m for m in (r.get('modelUsage') or {}).values() if isinstance(m, dict)] if isinstance(r.get('modelUsage'), dict) else []
    whole = sum(sum(m.get(b, 0) or 0 for m in mu) for _, _, b in TOKENS)
    alone = sum(u.get(a, 0) or 0 for _, a, _ in TOKENS)
    cost = None
    if mu and whole <= alone: cost = total
    elif sid:
        try:
            for line in reversed(open(os.path.join(project, '.claus', 'turns.log'), encoding='utf-8').read().splitlines()):
                m = re.search(r' session %s .* session-cost \$([0-9.]+)' % re.escape(sid), line)
                if m: cost = total - float(m.group(1)); break
        except OSError: pass
        # no line before it: the cost of the session is the cost of the turn when the session began with it (its
        # transcript holds nothing from before the turn; with workers modelUsage exceeds usage in a first turn too)
        if cost is None and turn_first(project, sid, started): cost = total
    return out + ['cost %s' % ('$%.4f' % cost if cost is not None else '?'), 'session-cost $%.4f' % total]

def turn_run(project, store, port, task, ids):
    t0 = time.time(); started = now(); fields = []
    try:
        cmd = [sys.executable, claus_paths.COMMAND, 'start', task, '--turn', '--port', str(port)]
        try:
            p = subprocess.Popen(cmd, cwd=project, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL,
                                 text=True, start_new_session=True)
            try: out, err = p.communicate(timeout=TURN_TIMEOUT); code = str(p.returncode)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL); out, err = p.communicate(); code = 'timeout'
        except OSError as e: out, err, code = '', str(e), 'failed'
        try: open(os.path.join(project, '.claus', 'turn-last.json'), 'w', encoding='utf-8').write(out or err)
        except OSError: pass                        # the whole result of the last turn, for a look at what it said
        try: r = json.loads(out)
        except ValueError: r = {}
        if not isinstance(r, dict): r = {}
        fields += ['seconds %d' % (time.time() - t0), 'exit %s' % code] + turn_figures(project, r if code == '0' else {}, started) + [
                   'comments %d' % len([x for x in ids if not x[1].startswith(REFRESH + ' ')])]   # {}: a failed claude may print those of the run before
        if any(x[1].startswith(REFRESH + ' ') for x in ids): fields.append('refresh %s' % ','.join(sorted(n for n, i in ids if i.startswith(REFRESH + ' '))))
        left = set()
        for name in {n for n, _ in ids}:
            try: left |= {(name, i) for i in turn_waiting(store, name)[0]}
            except Exception: pass
        left &= ids
        if left: fields.append('unhandled %s' % ','.join(sorted('%s/%s' % x for x in left)))
        den = r.get('permission_denials') or []
        if den:
            fields.append('denied: ' + '; '.join(str((d.get('tool_input') or {}).get('command') or d.get('tool_name'))
                                                 if isinstance(d, dict) else str(d) for d in den))
        if code != '0' and (r.get('is_error') or not r):
            fields.append('error: ' + str(r.get('result') or err or out).strip()[-300:])
    except Exception as e: fields.append('error: %r' % e)
    finally:
        try:
            with open(os.path.join(project, '.claus', 'turns.log'), 'a', encoding='utf-8') as f:
                f.write('%s task %s %s\n' % (started, task, ' '.join(' '.join(fields).split())))
        finally: turning[0] = None; turn_running.release()

def tried_load(project):
    # the ids a turn was run for, kept in .claus/turns-tried.json so that a restart of the server does not try them again
    try: return {tuple(x.split('/', 1)) for x in json.load(open(os.path.join(project, '.claus', 'turns-tried.json')))}
    except (OSError, ValueError, TypeError, AttributeError): return set()

def tried_save(project, tried):
    f = os.path.join(project, '.claus', 'turns-tried.json')
    try:
        with open(f + '.new', 'w', encoding='utf-8') as o: json.dump(sorted('%s/%s' % x for x in tried), o, indent=0)
        os.replace(f + '.new', f)
    except OSError as e: print('claus: %s: %s' % (f, e), file=sys.stderr, flush=True)

def turn_loop(project, store, port):
    last = {}; since = {}; tried = tried_load(project)  # per page: waiting comments and since when; ids a turn was run for
    time.sleep(HELD)                                # after a start of the server: the sessions that hold a task poll again first
    while True:
        time.sleep(TURN_EVERY)
        try:
            tasks = turn_tasks(project)
            for task, names in sorted(tasks.items()):
                ready = turn_replies(store, task, [n for ns in tasks.values() for n in ns])   # answers to its claus send: at once
                for name in names:
                    mine, manual = turn_waiting(store, name)
                    if mine != last.get(name): last[name] = mine; since[name] = time.time()
                    ready |= {(name, i) for i in mine if i.startswith(REFRESH + ' ')}     # a refresh request: at once
                    if mine and (manual or time.time() - since[name] >= TURN_QUIET): ready |= {(name, i) for i in mine}
                if not ready - tried or held.get(task, 0) > time.time() or not turns_on(project, task) or claus_stats.stopped(project, task): continue
                if not turn_running.acquire(blocking=False): break
                tried |= ready; tried_save(project, tried); turning[0] = task
                threading.Thread(target=turn_run, args=(project, store, port, task, ready), daemon=True).start()
                break
        except Exception as e:
            print('claus: turn check: %r' % e, file=sys.stderr, flush=True)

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

# The index page, GET /: a row per task (tasks/T/ with a README.md) with the state of its session and its pages,
# made at every request from the task files, .claus/sessions.json, the transcripts and the store. The open page
# fetches / every INDEX_EVERY seconds and replaces the part #live with that of the answer
INDEX_EVERY = 15
STATES = {
    'terminal': ('ok', 'A claus start in a terminal holds the task, or a claus wait or channel of it: the server runs no turn of it'),
    'turn': ('part', 'The server is running a turn of the session without a terminal (claus start TASK --turn)'),
    'idle': ('idle', 'The task has a session in .claus/sessions.json that nobody holds: the server runs a turn of it when comments wait'),
    'none': ('miss', 'The task has no session in .claus/sessions.json: claus start TASK makes one'),
    'stopped': ('idle', 'The task is stopped: the server runs no turn of it, whatever waits on its pages. Start it with the link at the right, '
                'on one of its pages, or with claus task TASK --start'),
}
INDEX_STYLE = '''<style>
  .index-wrap { max-width: 1180px; margin: 0 auto; padding: 24px 16px 80px }
  .chip.idle { color: var(--muted); background: var(--code-bg) }
  td .sub { display: block; font-size: 13px; color: var(--muted); max-width: 52ch }
  td .sid { font: 12.5px var(--mono); color: var(--muted); margin-left: 6px }
  td .pg { display: block; margin: 1px 0 }
  td .pg .chip { margin-left: 6px }
  .foot { font-size: 12px; color: var(--muted) }
  .foot a { color: inherit }
  tr.stopped td { color: var(--muted) }
  tr.stopped td a { color: inherit }
  td.when { white-space: nowrap; font-variant-numeric: tabular-nums }
  td a.run { font: 600 11px var(--mono); text-transform: uppercase }
</style>'''
INDEX_SCRIPT = '''<script>
setInterval(function () {
  fetch('/', {cache: 'no-store'}).then(function (r) { return r.ok ? r.text() : null; }).then(function (t) {
    if (!t) return;
    var n = new DOMParser().parseFromString(t, 'text/html').getElementById('live'), o = document.getElementById('live');
    if (n && o && n.innerHTML !== o.innerHTML) o.innerHTML = n.innerHTML;
  }).catch(function () {});
}, %d);
</script>''' % (INDEX_EVERY * 1000)
_ctx = {}                                        # transcript -> ((mtime, size), context of its last call)

def chip(kind, text, title): return '<span class="chip %s" title="%s">%s</span>' % (kind, html.escape(title), html.escape(text))

def ago(s):
    s = max(0, s)
    return '<1 min' if s < 60 else '%d min' % (s // 60) if s < 3600 else '%d h' % (s // 3600) if s < 48 * 3600 else '%d d' % (s // 86400)

def first_sentence(readme):
    # the first sentence of the first paragraph of a README that is not a heading, without its full stop
    try: text = open(readme, encoding='utf-8').read()
    except OSError: return ''
    para = next((p for p in re.split(r'\n\s*\n', text) if p.strip() and not p.lstrip().startswith('#')), '')
    para = ' '.join(para.split())
    m = re.search(r'[.!?](?=\s|$)', para)
    return (para[:m.start()] if m else para).rstrip('.')

def context(project, sid):
    # (context of the last call in thousands of tokens, seconds since the transcript last changed), or None
    f = claus_pages.transcript_file(project, sid)
    try: key = (os.path.getmtime(f), os.path.getsize(f))
    except OSError: return None
    if _ctx.get(f, (None,))[0] != key:
        try: c = claus_pages.contexts(f)[0]
        except OSError: return None
        _ctx[f] = (key, c[-1] if c else None)
    return _ctx[f][1], time.time() - key[0]

def changed(project, store, d):
    # (time, what) of the last change of the task in the directory d: the newest of its files (not usage.json, which
    # the server writes) and of the comments and answers on its pages in the store
    best = (0, '')
    for top, dirs, fs in os.walk(d):
        for f in fs:
            if f == 'usage.json' and top == d: continue
            try: m = os.path.getmtime(os.path.join(top, f))
            except OSError: continue
            if m > best[0]: best = (m, os.path.relpath(os.path.join(top, f), project))
    for pj in glob.glob(os.path.join(d, 'pages', '*', 'page.json')):
        name = os.path.basename(os.path.dirname(pj))
        try:
            r = store.db.execute("select max(updated_at) from documents where artifact = ? and collection = 'comments'", (name,)).fetchone()[0]
            m = calendar.timegm(time.strptime(r, '%Y-%m-%dT%H:%M:%SZ')) if r else 0
        except Exception: m = 0
        if m > best[0]: best = (m, 'a comment or an answer on the page ' + name)
    return best

RUN = ('<a class="run" href="#" title="%s" onclick="fetch(\'/_task/%s\',{method:\'PUT\',headers:{\'Content-Type\':\'application/json\'},'
       'body:JSON.stringify({stopped:%s})}).then(function(){location.reload()});return false">%s</a>')

def index(project, store):
    sessions = {}
    try:
        for k, v in json.load(open(os.path.join(project, '.claus', 'sessions.json'))).items():
            sessions[k] = v if isinstance(v, dict) else {'id': v}
    except (OSError, ValueError, AttributeError): pass
    rows = []
    for readme in sorted(glob.glob(os.path.join(project, 'tasks', '*', 'README.md'))):
        d = os.path.dirname(readme); task = os.path.basename(d)
        rec = sessions.get(task) or {}; sid = rec.get('id') if isinstance(rec.get('id'), str) else None
        off = claus_stats.stopped(project, task)
        state = 'turn' if turning[0] == task else 'terminal' if held.get(task, 0) > time.time() else 'stopped' if off else 'idle' if sid else 'none'
        sess = chip(STATES[state][0], state, STATES[state][1])
        if sid: sess += '<span class="sid" title="The session id, %s">%s</span>' % (html.escape(sid), html.escape(sid[:8]))
        if sid and rec.get('replace'):
            sess += ' ' + chip('part', 'to be replaced', 'A refresh of the page %s at %s marked the session: a new one starts from the '
                               'task files at the next turn, or at claus start when it has been still for 20 s' % (rec.get('page') or '?', rec['replace']))
        cx = context(project, sid) if sid else None
        ctx = '' if not cx else '%s<span class="sub">%s ago</span>' % ('%dK' % round(cx[0] / 1000) if cx[0] is not None else '-', html.escape(ago(cx[1])))
        pgs = []
        for pj in sorted(glob.glob(os.path.join(d, 'pages', '*', 'page.json'))):
            name = os.path.basename(os.path.dirname(pj))
            try: title = json.load(open(pj, encoding='utf-8')).get('title') or name
            except (OSError, ValueError, AttributeError): title = name
            p = '<a href="/%s/" title="%s">%s</a>' % (name, html.escape(name), html.escape(title))
            try:
                back = []; mine, manual = turn_waiting(store, name, back)
                n = len([i for i in mine if not i.startswith(REFRESH + ' ')])
                if n: p += chip('part', '%d waiting' % n, 'Comments of the user that are handed to Claude and have no answer: what claus comments prints')
                if back: p += chip('idle', '%d held back' % len(back), 'Comments made or changed since the last Sync or Send of the page in manual mode: '
                                   'Claude is not handed them until the user syncs')
                if any(i.startswith(REFRESH + ' ') for i in mine): p += chip('part', 'refresh asked', 'The user has asked for the page to be regenerated as a decision brief')
                if manual: p += chip('idle', 'manual', 'The page is in manual mode: comments reach Claude and changes reach the page only at Sync or Send')
            except Exception as e: p += ' <span class="sub">store: %s</span>' % html.escape(repr(e))
            pgs.append('<span class="pg">%s</span>' % p)
        if off and state != 'stopped': sess += ' ' + chip('idle', 'stopped', STATES['stopped'][1])
        at, what = changed(project, store, d)
        when = '<span title="%s ago: %s">%s</span>' % (html.escape(ago(time.time() - at)), html.escape(what),
                                                         time.strftime('%Y-%m-%d %H:%M', time.localtime(at))) if at else ''
        run = RUN % (('Start the task: the server runs turns of it again when comments wait', task, 'false', 'start') if off else
                     ('Stop the task: the server runs no turn of it until it is started again. A session of it in a terminal is left as it is',
                      task, 'true', 'stop'))
        rows.append((off, '<tr%s><td>%s<span class="sub">%s</span></td><td>%s</td><td class="n">%s</td><td>%s</td><td class="when">%s</td><td>%s</td></tr>' % (
            ' class="stopped"' if off else '', html.escape(task), re.sub(r'`([^`]+)`', r'<code>\1</code>', html.escape(first_sentence(readme))),
            sess, ctx, ''.join(pgs), when, run)))
    rows = [r for off, r in sorted(rows, key=lambda r: r[0])]         # the stopped tasks last, each group by name
    foot = claus_stats.index_part(project)            # the summary of the usage and the outstanding commits
    art = os.path.join(project, 'artifacts')
    other = sorted(n for n in (os.listdir(art) if os.path.isdir(art) else []) if os.path.isfile(os.path.join(art, n, 'index.html')))
    if other: foot = '<p>Pages outside the tasks: %s</p>' % ', '.join('<a href="/%s/">%s</a>' % (n, n) for n in other) + foot
    foot += '<p class="foot"><a href="/_turns#turns" title="The turns the server has run (.claus/turns.log)">Turns</a> · ' \
            '<a href="/_usage" title="The usage of the subscription and the tokens of the tasks">Usage</a> · ' \
            '<a href="/_help/" title="The documentation of claus">Help</a></p>'
    ref = open(claus_pages.TEMPLATE, encoding='utf-8').read()
    style = ref[ref.index('<style>'):ref.index('</style>') + 8]
    return ('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>%s tasks</title>\n%s\n%s\n</head><body>\n<div class="index-wrap"><main>\n<div class="eyebrow">%s</div>\n<h1>Tasks</h1>\n'
            '<div id="live">\n<div class="tw"><table>\n<tr><th>Task</th><th>Session</th><th>Context</th><th>Pages</th><th>Last change</th><th></th></tr>\n%s\n</table></div>\n%s\n</div>\n'
            '</main></div>\n%s\n</body></html>\n' % (html.escape(os.path.basename(project)), style, INDEX_STYLE, html.escape(os.path.basename(project)),
                                                    '\n'.join(rows), foot, INDEX_SCRIPT))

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
            if parts[:1] == ['_api']:
                if method != 'GET': usage_check(project)
                return self.api(method, parts[1:], urllib.parse.parse_qs(u.query))
            if parts == ['_setting', 'usage-log'] and method == 'PUT':
                # the token-use log on or off (claus.json, "usage-log"), from the link on the index page
                data = self.body()
                if not isinstance(data, dict) or not isinstance(data.get('value'), bool): return self.err(400, 'bad_request')
                return self.send(200, {'usage-log': claus_stats.set_setting(project, data['value'])})
            if parts[:1] == ['_task'] and len(parts) == 2 and method in ('GET', 'PUT'):
                # a task stopped or started (claus.json, "stopped" of the task), from the index page and the pages of the task
                task = parts[1]
                if not NAME.match(task) or task.startswith('.') or not os.path.isfile(os.path.join(project, 'tasks', task, 'README.md')):
                    return self.err(404, 'not_found')
                if method == 'PUT':
                    data = self.body()
                    if not isinstance(data, dict) or not isinstance(data.get('stopped'), bool): return self.err(400, 'bad_request')
                    claus_stats.set_setting(project, data['stopped'], 'stopped', task)
                return self.send(200, {'task': task, 'stopped': claus_stats.stopped(project, task)})
            if method != 'GET': return self.err(405, 'bad_request')
            if parts[:1] == ['_session'] and len(parts) == 2 and claus_pages.source(project, parts[1]):
                return self.send(200, claus_pages.session(project, parts[1]))
            if parts == ['_held']:
                # ?task=T: a poll of claus wait or the channel holds T for HELD seconds, &for=N: for N
                q = urllib.parse.parse_qs(u.query); t = q.get('task', [''])[0]; n = q.get('for', [''])[0]
                if t: held[t] = max(held.get(t, 0), time.time() + (min(int(n), 3600) if n.isdigit() else HELD))
                return self.send(200, {k: max(0, round(v - time.time())) for k, v in held.items()})
            if parts in (['_usage'], ['_turns']):
                # a page (lib/claus_stats.py); ?raw: the last 100 lines of the log as text
                if 'raw' not in urllib.parse.parse_qs(u.query, keep_blank_values=True):
                    return self.send(200, claus_stats.page(project), 'text/html')
                try: lines = open(os.path.join(project, '.claus', parts[0][1:] + '.log'), encoding='utf-8').read().splitlines()[-100:]
                except OSError: lines = []
                return self.send(200, ''.join(l + '\n' for l in lines), 'text/plain')
            if parts[:1] == ['_help']:
                # the documentation of claus as pages (lib/claus_help.py): the list, or one document
                if len(parts) == 1 and not path.endswith('/'): return self.send(301, b'', 'text/plain', [('Location', '/_help/')])
                h = claus_help.index() if len(parts) == 1 else claus_help.document(parts[1]) if len(parts) == 2 else None
                return self.send(200, h, 'text/html') if h else self.err(404, 'not_found')
            if parts[:1] == ['_doc'] and len(parts) == 2 and re.match(r'^[A-Za-z0-9][A-Za-z0-9_-]*\.md$', parts[1]):
                # the documents of claus itself as text (as pages: /_help/): README.md, the others in doc/
                readme, docdir = claus_paths.docs()
                f = readme if parts[1] == 'README.md' else os.path.join(docdir, parts[1])
                if not os.path.isfile(f): return self.err(404, 'not_found')
                return self.send(200, open(f, 'rb').read(), 'text/plain')
            if path == '/_shim/claude-shim.js': return self.send(200, open(SHIM, 'rb').read(), 'text/javascript')
            if not parts or parts == ['artifacts.html']: return self.send(200, index(project, store), 'text/html')
            if any(p.startswith('.') for p in parts) or not NAME.match(parts[0]): return self.err(404, 'not_found')
            if len(parts) == 1 and not path.endswith('/'): return self.send(301, b'', 'text/plain', [('Location', path + '/')])
            src = claus_pages.source(project, parts[0])
            if src and (len(parts) == 1 or parts[1:] == ['index.html']):
                v = urllib.parse.parse_qs(u.query).get('version', [None])[0]   # ?version=TIME: the page as it was, read only
                if v is not None and v not in claus_pages.versions(src): return self.err(404, 'not_found')
                return self.send(200, wrap(parts[0], claus_pages.render(project, parts[0], version=v)), 'text/html',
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
    threading.Thread(target=turn_loop, args=(project, store, port), daemon=True).start()
    print('claus: serving the pages of %s on http://%s:%d/' % (project, 'localhost' if bind == '127.0.0.1' else bind, port), flush=True)
    s.serve_forever()
