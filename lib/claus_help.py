# The documentation of claus as pages, GET /_help/ (the list) and /_help/NAME.md
# (one document): README.md and doc/*.md of claus (claus_paths.docs), not of the
# project. A document is ordinary Markdown; it is rendered with claus_md, after
# its headings are turned into <hN id="..."> lines here, and its links to the
# other documents are made to lead to /_help/. It has the style of a page
# (template/review.html) and a menu of its ## headings, and nothing of a page's
# scripts: no comments, no numbers, no sync bar, no Claude section
import glob, html, os, posixpath, re
import claus_md, claus_paths

# name, title in the list, one line on it, in the order of the list
KNOWN = [('README.md', 'README', 'What claus is, how it is installed and run'),
         ('user-guide.md', 'User guide', 'Setting up a project, writing a page, and every mark of a page for its reader'),
         ('commands.md', 'The commands', 'Every command of claus, as a man page'),
         ('implementation.md', 'Implementation', 'How claus works, for someone who changes it')]
FILE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_-]*\.md$')

STYLE = '''<style>
  main h4 { font-size: 16px; margin: 22px 0 6px }
  main h4 code { font-size: 15px }
  nav .t.help-back { margin-top: 34px }
  .help-list td:first-child { white-space: nowrap }
  .nolink { font-family: var(--mono); font-size: 14px }
</style>'''

def documents():
    # {name: path} of the documents that exist: README.md and every NAME.md of the doc directory
    readme, d = claus_paths.docs()
    out = {'README.md': readme} if os.path.isfile(readme) else {}
    for f in sorted(glob.glob(os.path.join(d, '*.md'))):
        if FILE.match(os.path.basename(f)) and os.path.basename(f) != 'README.md': out[os.path.basename(f)] = f
    return out

def slug(text, seen):
    # the id of a heading as GitHub makes it: lower case, punctuation dropped, blanks to -
    s = re.sub(r'[^\w\- ]', '', re.sub(r'<[^>]+>', '', html.unescape(text)).strip().lower()).replace(' ', '-')
    n = seen.get(s, 0); seen[s] = n + 1
    return s if not n else '%s-%d' % (s, n)

def link(name, href, text):
    # a link of document NAME: to another document -> /_help/, to a file that is not one -> plain text
    href = html.unescape(href)
    if re.match(r'^([a-z]+:|#|/)', href): return '<a href="%s">%s</a>' % (html.escape(href), text)
    path, _, frag = href.partition('#')
    base = '' if name == 'README.md' else 'doc'
    p = posixpath.normpath(posixpath.join(base, path))
    target = 'README.md' if p == 'README.md' else p[4:] if p.startswith('doc/') and '/' not in p[4:] else None
    if target and target in documents():
        return '<a href="/_help/%s%s">%s</a>' % (target, '#' + html.escape(frag) if frag else '', text)
    return '<span class="nolink" title="%s: a file of claus, not one of its documents">%s</span>' % (html.escape(p), text)

def body(name, text):
    # (title, HTML of the body, [(id, title) of the ## headings])
    lines, out, seen, toc, title, fence = text.split('\n'), [], {}, [], None, False
    for l in lines:
        if l.startswith('```'): fence = not fence
        m = None if fence else re.match(r'(#{1,6}) +(.*?)(?:\s*\{#([\w-]+)\})?\s*$', l)
        if not m: out.append(l); continue
        level, t = len(m.group(1)), claus_md.inline(m.group(2))
        if level == 1 and title is None: title = t; continue
        i = m.group(3) or slug(t, seen)
        if level == 2: toc.append((i, t))
        out += ['', '<h%d id="%s">%s</h%d>' % (min(level, 6), i, t, min(level, 6)), '']
    h = claus_md.render('\n'.join(out), 'doc')
    h = re.sub(r'<a href="([^"]*)">(.*?)</a>', lambda m: link(name, m.group(1), m.group(2)), h)
    return title or html.escape(name), h, toc

def page(title, nav, main):
    ref = open(claus_paths.template('review.html'), encoding='utf-8').read()
    style = ref[ref.index('<style>'):ref.index('</style>') + 8]
    return ('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n'
            '<title>%s</title>\n%s\n%s\n</head><body>\n<div class="wrap">\n<nav>\n%s\n</nav>\n\n<main>\n%s\n</main>\n</div>\n</body></html>\n'
            % (re.sub(r'<[^>]+>', '', title), style, STYLE, '\n'.join(nav), main))

BACK = ['  <div class="t help-back">Help</div>', '  <a href="/_help/" title="The list of the documents of claus">Documents</a>',
        '  <a href="/" title="The index page: the tasks of the project and their pages">Tasks</a>']

def index():
    docs, known = documents(), [k[0] for k in KNOWN]
    rows = ['<tr><td><a href="/_help/%s">%s</a></td><td>%s</td></tr>' % (n, html.escape(t), html.escape(s)) for n, t, s in KNOWN if n in docs]
    for n in docs:
        if n not in known: rows.append('<tr><td><a href="/_help/%s">%s</a></td><td></td></tr>' % (n, body(n, open(docs[n], encoding='utf-8').read())[0]))
    main = ('<div class="eyebrow"><a href="/" title="To the list of the pages">claus</a></div>\n<h1>Help</h1>\n'
            '<p class="lede">The documentation of claus</p>\n<div class="tw"><table class="help-list">\n<tr><th>Document</th><th>What it is about</th></tr>\n%s\n</table></div>'
            % '\n'.join(rows))
    return page('claus help', ['  <div class="t">Help</div>', '  <a href="/" title="The index page: the tasks of the project and their pages">Tasks</a>'], main)

def document(name):
    # the page of document NAME, or None when it is not one of the documents
    docs = documents()
    if not FILE.match(name) or name not in docs: return None
    title, h, toc = body(name, open(docs[name], encoding='utf-8').read())
    nav = ['  <div class="t">%s</div>' % title] + ['  <a href="#%s">%s</a>' % (i, re.sub(r'<[^>]+>', '', t)) for i, t in toc] + BACK
    main = ('<div class="eyebrow"><a href="/_help/" title="To the list of the documents of claus">claus help</a></div>\n'
            '<h1>%s</h1>\n%s' % (title, h))
    return page(title, nav, main)
