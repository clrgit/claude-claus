# Pages rendered by the claus server. The source of a page is a directory
# tasks/TASK/pages/NAME/ with page.json (title, h1, eyebrow, lede, nav,
# labels) and one file per section, in the order of their names: NN-name.md
# in Markdown (lib/claus_md.py), or NN-name.html starting with its
# <h2 id="...">Title</h2>; the .md wins when both exist. The session writes these files
# and nothing else: the server adds the look and the scripts (template/
# review.html), the menu, the numbers of sections and subsections, and the
# section "Claude", which the open page fills from /_session/NAME
import glob, html, json, os, re, time
import claus_md

import claus_paths
TEMPLATE = claus_paths.template('review.html')
NEW = 'A new subsection: it has a placeholder number until the page is renumbered'

def source(project, name):
    for d in glob.glob(os.path.join(project, 'tasks', '*', 'pages', name)):
        if os.path.isfile(os.path.join(d, 'page.json')): return d
    return None

def names(project):
    return sorted(os.path.basename(d) for d in glob.glob(os.path.join(project, 'tasks', '*', 'pages', '*')) if os.path.isfile(os.path.join(d, 'page.json')))

def files(d):
    # the section files, one per NN-name: the .md one when there are both
    fs = {}
    for f in sorted(glob.glob(os.path.join(d, '*.html'))) + sorted(glob.glob(os.path.join(d, '*.md'))):
        fs[os.path.splitext(os.path.basename(f))[0]] = f
    return [fs[k] for k in sorted(fs)]

def section(f):
    # the HTML of a section file
    text = open(f, encoding='utf-8').read()
    if not f.endswith('.md'): return text.strip()
    return claus_md.render(text, re.sub(r'^\d+-', '', os.path.splitext(os.path.basename(f))[0])).strip()

def mtime(d): return max(os.path.getmtime(f) for f in files(d) + [os.path.join(d, 'page.json'), TEMPLATE])

def number(d, sections, renumber=False):
    # The numbers of the subsections are kept in numbers.json, by section id
    # and heading: a number once given stays, a new subsection gets the number
    # of the one before it and a letter, and only a renumbering makes them 1 2 3
    path = os.path.join(d, 'numbers.json')
    old = {} if renumber or not os.path.exists(path) else json.load(open(path))
    new = {}; out = []
    for sid, num, body in sections:
        last, letter, count = 0, 0, 0
        def h3(m):
            nonlocal last, letter, count
            key = sid + '/' + re.sub(r'<[^>]+>', '', m.group(2)).strip(); count += 1
            n = old.get(key)
            if renumber or (n is None and not old): n = str(count)
            if n is None: letter += 1; n = '%d%s' % (last, chr(96 + letter))
            if n.isdigit(): last, letter = int(n), 0
            new[key] = n
            mark = '' if n.isdigit() else ' data-new title="%s"' % NEW
            return '<h3%s data-n="%s.%s"%s>%s' % (m.group(1), num, n, mark, m.group(2)) if num.isdigit() else m.group(0)
        out.append((sid, num, re.sub(r'^<h3((?: [^>]*)?)>(.*)', h3, body, flags=re.M)))
    if new != old:
        json.dump(new, open(path, 'w'), indent=1, ensure_ascii=False)
    return out

VERSION = re.compile(r'^\d{8}-\d{6}$')           # a copy of a page in its .history/, made by claus refresh NAME --begin
def versions(d):
    h = os.path.join(d, '.history')
    return sorted((v for v in os.listdir(h) if VERSION.match(v) and os.path.isfile(os.path.join(h, v, 'page.json'))), reverse=True) if os.path.isdir(h) else []
def stamp(v): return '%s-%s-%s %s:%s:%s' % (v[:4], v[4:6], v[6:8], v[9:11], v[11:13], v[13:15])

# version: the page as it was before a refresh, from .history/VERSION/, with the
# conversations of the collection comments-VERSION, read only
READONLY = '''<script>
(function () {
  var V = window.CLAUS_VERSION;
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t.closest || t.closest('a[href], .cm-fold') || !t.closest('.wrap')) return;
    ev.stopPropagation(); ev.preventDefault();
  }, true);
  if (!window.claude || !window.claude.use) return;
  var real = window.claude.use.bind(window.claude), none = function () { return Promise.resolve(); };
  window.claude.use = function (cap) {
    if (cap !== 'db') return real(cap);
    return real('db').then(function (db) {
      return db && { collection: function (n) {
        var c = db.collection(n === 'comments' ? V.collection : n);
        return { onSnapshot: function (a, b) { return c.onSnapshot(a, b); },
                 doc: function (id) { var r = c.doc(id); return { id: id, get: function () { return r.get(); }, set: none, update: none, delete: none }; } };
      } };
    });
  };
})();
</script>
'''

def render(project, name, renumber=False, version=None):
    d = top = source(project, name)
    if version is not None:
        if version not in versions(top): raise KeyError(version)
        d = os.path.join(top, '.history', version)
    meta = json.load(open(os.path.join(d, 'page.json')))
    ref = open(TEMPLATE, encoding='utf-8').read()
    style = ref[ref.index('<style>'):ref.index('</style>') + 8]
    scripts = ref[ref.index('<script>', ref.index('</main>')):]
    scripts = scripts.replace("var NAME = 'ARTIFACT-NAME';", 'var NAME = %s;' % json.dumps(name))
    i = scripts.index('  var LABELS = {')
    scripts = scripts[:i] + '  var LABELS = %s;' % json.dumps(meta.get('labels', {}), ensure_ascii=False) + scripts[scripts.index('  };', i) + 4:]
    sections, n = [], 0
    for f in files(d):
        body = section(f)
        m = re.match(r'<h2 id="([^"]+)">(.*?)</h2>', body)
        if not m: continue
        if m.group(1) == 'updates': num = '&#8635;'
        else: n += 1; num = str(n)
        sections.append((m.group(1), num, body, m.group(2)))
    numbered = number(d, [(s, k, b) for s, k, b, t in sections], renumber)
    nav = ['  <div class="t">%s</div>' % html.escape(meta.get('nav', name))]
    main = ['<div class="eyebrow"><a href="/" title="To the list of the pages">%s</a></div>' % meta.get('eyebrow', ''),
            '<h1>%s</h1>' % meta.get('h1', meta.get('title', name)), '<p class="lede">%s</p>' % meta.get('lede', ''), '']
    for (sid, num, body), (_, _, _, title) in zip(numbered, sections):
        nav.append('  <a href="#%s"><span>%s</span>%s</a>' % (sid, num, re.sub(r'<[^>]+>', '', title)))
        main.append(body.replace('<h2 id="%s">' % sid, '<h2 id="%s"><span class="num">%s</span>' % (sid, num), 1) + '\n')
    if version is not None:                         # the page as it was: no Claude section, no list of versions
        main.insert(0, '<div class="version-note"><a href="/%s/" title="To the page as it is now">Version of %s, read only</a></div>' % (name, stamp(version)))
        claude = ''
        scripts = ('<script>window.CLAUS_VERSION = %s;</script>\n' % json.dumps({'time': version, 'collection': 'comments-' + version})
                   + READONLY + scripts)
    else:
        nav += ['  <div class="t claude">Claude</div>', '  <a href="#claude-session"><span>·</span>Session</a>',
                '  <a href="#claude-activity"><span>·</span>Activity</a>']
        claude = open(claus_paths.template('claude-section.html'), encoding='utf-8').read().replace('@NAME@', json.dumps(name))
        vs = versions(top)
        import claus_stats                          # here: claus_stats imports this module
        task = os.path.basename(os.path.dirname(os.path.dirname(top)))
        scripts = '<script>window.CLAUS_TASK = %s;</script>\n' % json.dumps({'name': task, 'stopped': claus_stats.stopped(project, task)}) + scripts
        if vs: scripts = '<script>window.CLAUS_REFRESHED = %s;</script>\n' % json.dumps(stamp(vs[0])[:16]) + scripts
        if vs: claude += '<div class="versions">Earlier versions: %s</div>\n' % ', '.join(
            '<a href="?version=%s" title="The page as it was before it was regenerated, with its conversations, read only">%s</a>' % (v, stamp(v)[:16]) for v in vs)
    nav.append('  <a href="/_help/" style="margin-top:34px" title="The documentation of claus: install, the page, the commands, how it works">Help &#8599;</a>')
    return ('<title>%s</title>\n%s\n\n<div class="wrap">\n<nav>\n%s\n</nav>\n\n<main>\n%s%s</main>\n</div>\n%s'
            % (html.escape(meta.get('title', name)), style, '\n'.join(nav), '\n'.join(main), claude, scripts))

# What the session of a page has said to the user and what it is doing, read
# from its transcript: no call of the session is spent on it
_cache = {}
def transcript(project, meta, task=None):
    d = os.path.expanduser(meta.get('transcripts') or '~/.claude/projects/' + re.sub(r'[^A-Za-z0-9]', '-', project))
    f = os.path.join(project, '.claus', 'sessions.json')
    if task and os.path.exists(f):
        v = json.load(open(f)).get(task)               # task -> {id, ...}, or the older task -> id
        t = os.path.join(d, '%s.jsonl' % (v.get('id') if isinstance(v, dict) else v))
        if os.path.exists(t): return t
    fs = glob.glob(os.path.join(d, '*.jsonl'))
    return max(fs, key=os.path.getmtime) if fs else None

def transcript_file(project, sid):
    # the transcript of the session sid of the project: Claude Code names the directory after the path with every
    # character that is not a letter or a digit as '-'
    return os.path.expanduser('~/.claude/projects/%s/%s.jsonl' % (re.sub(r'[^A-Za-z0-9]', '-', project), sid))

def contexts(f):
    # the size of the context of each call of a transcript (input + cache read + cache creation tokens), in order,
    # and the tokens written; used by claus usage, the log of replaced sessions and the index page of the server
    seen = {}; out = 0
    for line in open(f):
        try: e = json.loads(line)
        except Exception: continue
        m = e.get('message') or {}; u = m.get('usage') or {}
        if e.get('type') != 'assistant' or not m.get('id') or m['id'] in seen or not str(m.get('model', '')).startswith('claude'): continue
        seen[m['id']] = sum(u.get(k, 0) or 0 for k in ('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'))
        out += u.get('output_tokens', 0) or 0
    return list(seen.values()), out

def when(t):
    try:
        import datetime
        return datetime.datetime.fromisoformat(t.replace('Z', '+00:00')).astimezone().strftime('%Y-%m-%d %H:%M')
    except Exception: return t[:16]

# What the user typed, from a line of the transcript, or None. Typed is a user
# message of the main session that the harness did not write: not a tool
# result, not isMeta (subagent hand-backs, messages of other sessions, skill
# text, images), not the summary a continued session starts with, not one
# whose origin is other than "human" (task notifications, peers). A slash
# command is a system line local_command, shown as it was typed. Harness
# blocks inside a message are cut out, and a message with nothing left is not
# typed
HARNESS = re.compile(r'<(system-reminder|task-notification|local-command-caveat|local-command-stdout|local-command-stderr|'
                     r'agent-message|tools-used-before-summary|user-prompt-submit-hook|bash-stdout|bash-stderr)\b[^>]*>.*?</\1>', re.S)
HARNESS_START = ('Another Claude session sent a message', '[SYSTEM NOTIFICATION', '[Request interrupted',
                 'This session is being continued', '[Subagent hand-back]', 'Caveat: The messages below')
def command(text):
    m = re.search(r'<command-name>\s*(.*?)\s*</command-name>', text, re.S)
    if not m: return text
    a = re.search(r'<command-args>(.*?)</command-args>', text, re.S)
    name = m.group(1) if m.group(1).startswith('/') else '/' + m.group(1)
    return (name + ' ' + (a.group(1).strip() if a else '')).strip()
def typed(e):
    if e.get('isSidechain'): return None
    if e.get('type') == 'system':
        c = e.get('content')
        if e.get('subtype') != 'local_command' or not isinstance(c, str) or '<command-name>' not in c: return None
        text = command(c)
    elif e.get('type') == 'user':
        if e.get('isMeta') or e.get('isCompactSummary') or e.get('sourceToolUseID') or e.get('toolUseResult') is not None: return None
        if isinstance(e.get('origin'), dict) and e['origin'].get('kind') != 'human': return None
        c = (e.get('message') or {}).get('content')
        if isinstance(c, list):
            if any(isinstance(x, dict) and x.get('type') == 'tool_result' for x in c): return None
            c = '\n\n'.join(x.get('text', '') for x in c if isinstance(x, dict) and x.get('type') == 'text')
        if not isinstance(c, str): return None
        text = command(c) if '<command-name>' in c else c
        text = re.sub(r'<bash-input>(.*?)</bash-input>', lambda m: '!' + m.group(1), text, flags=re.S)
    else: return None
    text = HARNESS.sub('', text).strip()
    if not text or text.startswith(HARNESS_START): return None
    return text

def short(l): return l if len(l) <= 110 else l[:107].rstrip() + '…'

# The Session list: one entry per exchange, newest first. An entry is what the
# user typed (input) and every piece of text the session wrote after it, up to
# the next typed message. The id of an entry is the uuid of the typed message;
# the entry before the first typed message has no input and the id of its
# first piece. A piece keeps its id UUID-N (N its place in the message), so
# the item said:PIECE:N of a commented block does not change. "pieces" is the
# flat list, newest first, which `claus comments` looks a commented block up in
def session(project, name):
    d = source(project, name); meta = json.load(open(os.path.join(d, 'page.json')))
    task = os.path.dirname(os.path.dirname(d))
    f = transcript(project, meta, os.path.basename(task))
    if not f: return {'entries': [], 'pieces': [], 'activity': []}
    fs = [x for x in earlier(task, os.path.dirname(f)) if x != f] + [f]
    said, acts, entries = [], [], []
    for x in fs:
        e, s, a = parse(x)
        entries += e; said += s; acts += a
    return {'entries': entries[::-1], 'pieces': said[::-1], 'activity': acts[::-1][:40], 'transcript': os.path.basename(f)[:8],
            'at': when(time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(os.path.getmtime(f))))}

# The transcripts of the sessions the task had before this one, oldest first:
# those named under "Earlier sessions" in the README of the task (written by
# `claus refresh --done`), so the list of a page does not start empty after a
# replacement
def earlier(task, d):
    try: text = open(os.path.join(task, 'README.md')).read()
    except Exception: return []
    out = []
    for i in re.findall(r'^- .*?\bsession ([0-9a-f]{8}-[0-9a-f-]{27})', text, re.M):
        x = os.path.join(d, i + '.jsonl')
        if os.access(x, os.R_OK) and x not in out: out.append(x)   # a transcript that cannot be read is left out
    return out

# The entries, pieces and tool calls of one transcript, oldest first
def parse(f):
    key = (os.path.getmtime(f), os.path.getsize(f))
    if _cache.get(f, (None,))[0] == key: return _cache[f][1]
    said, acts, seen, entries = [], [], set(), []
    for line in open(f, encoding='utf-8', errors='replace'):
        try: e = json.loads(line)
        except Exception: continue
        t = e.get('timestamp') or ''
        u = typed(e)
        if u is not None:
            first = next(l for l in u.split('\n') if l.strip()).strip()
            entries.append({'id': e.get('uuid'), 'when': when(t), 'input': u, 'head': short(first), 'pieces': []})
            continue
        if e.get('type') != 'assistant' or e.get('isSidechain'): continue
        for n, c in enumerate((e.get('message') or {}).get('content') or []):
            if not isinstance(c, dict): continue
            if c.get('type') == 'text' and c.get('text', '').strip():
                text = c['text'].strip()
                if (t[:16], text) in seen: continue
                seen.add((t[:16], text))
                first = re.sub(r'[*`#]+', '', next(l for l in text.split('\n') if l.strip())).strip()
                p = {'id': '%s-%d' % (e.get('uuid'), n), 'when': when(t), 'head': short(first), 'text': text}
                said.append(p)
                if not entries: entries.append({'id': p['id'], 'when': p['when'], 'input': None, 'head': p['head'], 'pieces': []})
                entries[-1]['pieces'].append(p)
            elif c.get('type') == 'tool_use':
                i = c.get('input') or {}
                what = i.get('description') or i.get('file_path') or i.get('summary') or i.get('skill') or ''
                acts.append({'when': when(t), 'tool': c.get('name'), 'what': str(what)[:140]})
    out = (entries, said, acts)
    _cache[f] = (key, out)
    return out
