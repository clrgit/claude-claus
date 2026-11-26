# Number the subsections (h3) of an artifact. Run in artifacts/:
#   python3 styles/tools/number.py NAME            keep the numbers, placeholders for new ones
#   python3 styles/tools/number.py NAME --renumber  number all again, 1 2 3 (a reload)
# A subsection is an <h3> that starts a line, under an <h2> with a number in
# <span class="num">. Its number is the attribute data-n, shown by CSS in front
# of the heading, so the text of the heading (and with it the id of a comment
# on it) is unchanged. A heading that carries its number in its text ("8.1
# Global state", or "1. In place?" for item 1 of its section) is left as it is
# and counted.
# Without --renumber no number changes: a subsection without a number gets a
# placeholder, the number of the subsection before it and a letter (3.2a, 3.2b;
# 3.0a before the first), marked data-new. --renumber replaces everything by
# 1, 2, 3 in order. Only when the user asks for the page to be reloaded
import re, sys
name = sys.argv[1]; renumber = '--renumber' in sys.argv
CSS = '''  h3[data-n]::before { content: attr(data-n); font: 13px var(--mono); color: var(--accent); margin-right: 9px }
  h3[data-new]::before { color: var(--part); font-style: italic }
'''
NEW = 'A new subsection: it has a placeholder number until the page is renumbered'
p = name + '/index.html'; s = open(p).read()
if 'h3[data-n]::before' not in s:
    m = '  /* comments: a pencil'; assert s.count(m) == 1
    s = s.replace(m, CSS + m)
lines = s.split('\n'); sec = None; last = None; letter = 0; count = 0; out = []
for i, line in enumerate(lines):
    m = re.match(r'<h2 id="[^"]*"><span class="num">([^<]*)</span>', line)
    if m:
        sec = m.group(1) if m.group(1).isdigit() else None; last = 0; letter = 0; count = 0
        continue
    m = re.match(r'<h3((?: [^>]*)?)>(.*)', line)
    if not m or sec is None: continue
    attrs, rest = m.group(1), m.group(2)
    if re.match(r'%s\.\d+\.\d+ ' % re.escape(sec), rest):       # a third level, "6.4.1 Title": not a subsection
        clean = re.sub(r' data-n="[^"]*"| data-new| title="%s"' % re.escape(NEW), '', attrs)
        if clean != attrs: lines[i] = '<h3%s>%s' % (clean, rest)
        continue
    count += 1
    t = re.match(r'(?:%s\.(\d+) |(\d+)\. )' % re.escape(sec), rest)   # number in the text: "8.1 Title", "1. Title"
    if t:
        last = int(t.group(1) or t.group(2)); letter = 0
        clean = re.sub(r' data-n="[^"]*"| data-new| title="%s"' % re.escape(NEW), '', attrs)
        if clean != attrs: lines[i] = '<h3%s>%s' % (clean, rest)
        continue
    d = re.search(r' data-n="([^"]*)"', attrs)
    if d and not renumber:
        k = re.match(r'%s\.(\d+)([a-z]*)$' % re.escape(sec), d.group(1))
        if k:
            if k.group(2): letter = max(letter, ord(k.group(2)[-1]) - 96) if int(k.group(1)) == last else 1
            else: letter = 0
            last = int(k.group(1)); continue
    attrs = re.sub(r' data-n="[^"]*"| data-new| title="%s"' % re.escape(NEW), '', attrs)
    if renumber:
        last = count; letter = 0; n = '%s.%d' % (sec, last); attrs += ' data-n="%s"' % n
    else:
        letter += 1; n = '%s.%d%s' % (sec, last, chr(96 + letter))
        attrs += ' data-n="%s" data-new title="%s"' % (n, NEW)
    lines[i] = '<h3%s>%s' % (attrs, rest); out.append(n)
open(p, 'w').write('\n'.join(lines)); print(name, 'numbered:', ' '.join(out) or 'nothing new')
