#!/usr/bin/env python3
# Make a read-demo of a published review page: a copy that has no backend.
# The comments and the patch state of the page are fetched once and written
# into the copy; everything can be clicked (comment, edit, delete, tick,
# fold, edit a commit message, tick a patch) but changes live in the open
# page only and are gone at a reload.
#
#   python3 claude/merge/demo.py NAME        (run in the project directory)
#
# writes artifacts/NAME-demo/
import json, os, re, shutil, ssl, sys, urllib.request

name = sys.argv[1]
demo = name + '-demo'
src, dst = 'artifacts/' + name, 'artifacts/' + demo
ctx = ssl._create_unverified_context()

def fetch(col):
    url = 'https://shared.example/_api/%s/%s' % (name, col)
    docs = json.load(urllib.request.urlopen(url, timeout=20, context=ctx))['docs']
    return {d['id']: d['data'] for d in docs if not d.get('deleted')}

comments, patches = fetch('comments'), fetch('patches')
for p in patches.values(): p.pop('apply', None)            # a tick in the demo asks nobody for anything

if os.path.exists(dst): sys.exit('%s exists and is a snapshot: it is not made again' % dst)
os.makedirs(dst)
s = open(src + '/index.html').read()

def rep(a, b, n=1):
    global s
    assert s.count(a) == n, (a[:70], s.count(a))
    s = s.replace(a, b)

def js(v): return json.dumps(v, ensure_ascii=False).replace('</', '<\\/')

# the page's own name in its two scripts
rep('var NAME = "%s", LS' % name, 'var NAME = "%s", LS' % demo)
rep("var NAME = '%s';" % name, "var NAME = '%s';" % demo)

# patches: start from the copied state, keep changes in memory, never ask for the store
rep("    else try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) {}\n    render();",
    "    render();")
rep("    try { state = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { state = {}; }\n    render();\n  }\n"
    "  if (!window.claude || !window.claude.use) { local(); return; }",
    "    state = " + js(patches) + ";\n    render();\n  }\n  local(); return;")

# comments: the same
rep("    try { localStorage.setItem(LS, JSON.stringify(items)); } catch (e) {}", "")
rep("    store.textContent = HOWTO + 'Comments stay in this browser (the page has no shared store here)';\n"
    "    try { items = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { items = {}; }",
    "    store.textContent = HOWTO + 'This is a demo: nothing is saved, a reload brings the page back as it was';\n"
    "    items = " + js(comments) + ";")
rep("  if (!window.claude || !window.claude.use) { local(); return; }", "  local(); return;")
# closed suggestions: start from the copied state, keep changes in memory
marks = {m['item']: m for m in fetch('marks').values() if m.get('item')}
rep("    else try { localStorage.setItem(LSM, JSON.stringify(marks)); } catch (e) {}\n", "")
rep("    try { marks = JSON.parse(localStorage.getItem(LSM) || '{}'); } catch (e) { marks = {}; }",
    "    marks = " + js(marks) + ";")

# say what it is, at the top of the page
m = re.search(r'<h1[^>]*>.*?</h1>', s, re.S)
note = ('\n<p class="demo-note" title="A copy of the page with its comments, made %s. It has no store behind it">'
        'Demo copy: click anything. Nothing is saved and nothing reaches a session; '
        'a reload brings the page back as it was</p>') % __import__('time').strftime('%Y-%m-%d')
s = s[:m.end()] + note + s[m.end():]
rep('</style>', '  .demo-note { font: 12px var(--mono); color: var(--muted); border: 1px dashed var(--line, #ccc); '
    'border-radius: 6px; padding: 6px 10px; margin: 8px 0 18px }\n</style>', s.count('</style>'))
open(dst + '/index.html', 'w').write(s)
if os.path.isdir(src + '/patches'):
    shutil.copytree(src + '/patches', dst + '/patches', dirs_exist_ok=True)
print(demo, len(comments), 'comments', len(patches), 'patch states')
