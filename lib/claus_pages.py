# Pages rendered by the claus server. The source of a page is a directory
# tasks/TASK/pages/NAME/ with page.json (title, h1, eyebrow, lede, nav,
# labels) and one HTML file per section, in the order of their names, each
# starting with its <h2 id="...">Title</h2>. The session writes these files
# and nothing else: the server adds the look and the scripts (template/
# review.html), the menu, the numbers of sections and subsections, and the
# section "Claude", which the open page fills from /_session/NAME
import glob, html, json, os, re, time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE = os.path.join(HERE, 'template', 'review.html')
NEW = 'A new subsection: it has a placeholder number until the page is renumbered'

def source(project, name):
    for d in glob.glob(os.path.join(project, 'tasks', '*', 'pages', name)):
        if os.path.isfile(os.path.join(d, 'page.json')): return d
    return None

def names(project):
    return sorted(os.path.basename(d) for d in glob.glob(os.path.join(project, 'tasks', '*', 'pages', '*')) if os.path.isfile(os.path.join(d, 'page.json')))

def files(d): return sorted(f for f in glob.glob(os.path.join(d, '*.html')))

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

def render(project, name, renumber=False):
    d = source(project, name); meta = json.load(open(os.path.join(d, 'page.json')))
    ref = open(TEMPLATE, encoding='utf-8').read()
    style = ref[ref.index('<style>'):ref.index('</style>') + 8]
    scripts = ref[ref.index('<script>', ref.index('</main>')):]
    scripts = scripts.replace("var NAME = 'ARTIFACT-NAME';", 'var NAME = %s;' % json.dumps(name))
    i = scripts.index('  var LABELS = {')
    scripts = scripts[:i] + '  var LABELS = %s;' % json.dumps(meta.get('labels', {}), ensure_ascii=False) + scripts[scripts.index('  };', i) + 4:]
    sections, n = [], 0
    for f in files(d):
        body = open(f, encoding='utf-8').read().strip()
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
    nav += ['  <div class="t claude">Claude</div>', '  <a href="#claude-session"><span>·</span>Session</a>',
            '  <a href="#claude-activity"><span>·</span>Activity</a>']
    claude = open(os.path.join(HERE, 'template', 'claude-section.html'), encoding='utf-8').read().replace('@NAME@', json.dumps(name))
    return ('<title>%s</title>\n%s\n\n<div class="wrap">\n<nav>\n%s\n</nav>\n\n<main>\n%s%s</main>\n</div>\n%s'
            % (html.escape(meta.get('title', name)), style, '\n'.join(nav), '\n'.join(main), claude, scripts))

# What the session of a page has said to the user and what it is doing, read
# from its transcript: no call of the session is spent on it
_cache = {}
def transcript(project, meta, task=None):
    d = os.path.expanduser(meta.get('transcripts') or '~/.claude/projects/' + project.replace('/', '-'))
    f = os.path.join(project, '.claus', 'sessions.json')
    if task and os.path.exists(f):
        t = os.path.join(d, '%s.jsonl' % json.load(open(f)).get(task))
        if os.path.exists(t): return t
    fs = glob.glob(os.path.join(d, '*.jsonl'))
    return max(fs, key=os.path.getmtime) if fs else None

def when(t):
    try:
        import datetime
        return datetime.datetime.fromisoformat(t.replace('Z', '+00:00')).astimezone().strftime('%Y-%m-%d %H:%M')
    except Exception: return t[:16]

def session(project, name):
    d = source(project, name); meta = json.load(open(os.path.join(d, 'page.json')))
    f = transcript(project, meta, os.path.basename(os.path.dirname(os.path.dirname(d))))
    if not f: return {'pieces': [], 'activity': []}
    key = (f, os.path.getmtime(f), os.path.getsize(f))
    if _cache.get(name, (None,))[0] == key: return _cache[name][1]
    said, acts, seen = [], [], set()
    for line in open(f, encoding='utf-8', errors='replace'):
        try: e = json.loads(line)
        except Exception: continue
        if e.get('type') != 'assistant' or e.get('isSidechain'): continue
        t = e.get('timestamp') or ''
        for n, c in enumerate((e.get('message') or {}).get('content') or []):
            if not isinstance(c, dict): continue
            if c.get('type') == 'text' and c.get('text', '').strip():
                text = c['text'].strip()
                if (t[:16], text) in seen: continue
                seen.add((t[:16], text))
                first = re.sub(r'[*`#]+', '', next(l for l in text.split('\n') if l.strip())).strip()
                said.append({'id': '%s-%d' % (e.get('uuid'), n), 'when': when(t), 'head': first if len(first) <= 110 else first[:107].rstrip() + '…', 'text': text})
            elif c.get('type') == 'tool_use':
                i = c.get('input') or {}
                what = i.get('description') or i.get('file_path') or i.get('summary') or i.get('skill') or ''
                acts.append({'when': when(t), 'tool': c.get('name'), 'what': str(what)[:140]})
    out = {'pieces': said[::-1], 'activity': acts[::-1][:40], 'transcript': os.path.basename(f)[:8], 'at': when(time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(key[1])))}
    _cache[name] = (key, out)
    return out
