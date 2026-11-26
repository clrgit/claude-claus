# The Markdown of a section file (NN-name.md), rendered to the HTML fragment
# that claus_pages expects: it starts with <h2 id="...">, and an h3 stands at
# the start of a line. Standard library only. What it knows:
#   ## Title {#id}          h2; without {#id} the id is the file name
#   ### Title               h3
#   - item                  list (an item indented by two more spaces nests)
#   | a | b |               table, the first row the header, in <div class="tw">
#   ```                     code block, <pre>
#   > **Title**: text       <div class="note">
#   **Suggestions** text    <p class="sug">, also **Recommended**
#   **Decided** text        <p class="decided">
#   (?) text, (y/n) text    <p class="ask">, <p class="ask yesno">
#   <...                    a block whose first line starts with < is HTML, as it is
# Inline: `code`, **bold**, *italic*, [text](url), {ok: chip}, {part: ..},
# {miss: ..}; HTML tags and entities pass through, other & < > are escaped
import html, re

DECIDED = 'The behaviour as it is decided, with what came out of the comments on this section'

def inline(s):
    keep = []
    def hold(x): keep.append(x); return '\0%d\0' % (len(keep) - 1)
    s = re.sub(r'`([^`]+)`', lambda m: hold('<code>%s</code>' % html.escape(m.group(1), quote=False)), s)
    s = re.sub(r'</?[A-Za-z][^<>]*>|&(?:#\d+|#x[0-9A-Fa-f]+|[A-Za-z]\w*);', lambda m: hold(m.group(0)), s)
    s = html.escape(s, quote=False)
    s = re.sub(r'\{(ok|part|miss): ([^{}]+)\}', r'<span class="chip \1">\2</span>', s)
    s = re.sub(r'\[([^\]]+)\]\(([^)\s]+)\)', lambda m: '<a href="%s">%s</a>' % (m.group(2).replace('"', '&quot;'), m.group(1)), s)
    s = re.sub(r'\*\*(?=\S)(.+?)(?<=\S)\*\*', r'<b>\1</b>', s)
    s = re.sub(r'(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])', r'<i>\1</i>', s)
    while '\0' in s: s = re.sub(r'\0(\d+)\0', lambda m: keep[int(m.group(1))], s)
    return s

def para(text):
    m = re.match(r'\((\?|y/n)\) ', text)
    if m: return '<p class="%s">%s</p>' % ('ask' if m.group(1) == '?' else 'ask yesno', inline(text[m.end():]))
    if re.match(r'\*\*(Suggestions|Recommended)\*\* ', text): return '<p class="sug">%s</p>' % inline(text)
    if text.startswith('**Decided** '): return '<p class="decided" title="%s">%s</p>' % (DECIDED, inline(text))
    return '<p>%s</p>' % inline(text)

def cells(line):
    line = line.strip()
    if line.startswith('|'): line = line[1:]
    if line.endswith('|') and not line.endswith('\\|'): line = line[:-1]
    return [c.strip().replace('\\|', '|') for c in re.split(r'(?<!\\)\|', line)]

def items(lines, depth=0):
    # the lines of a list: "- " at the indent of this level, deeper lines nest
    out, cur = [], None
    for l in lines:
        ind = len(l) - len(l.lstrip(' '))
        if ind <= depth and l.lstrip().startswith('- '):
            cur = [l.lstrip()[2:], []]; out.append(cur)
        elif cur and (cur[1] or l.lstrip().startswith('- ')): cur[1].append(l)
        elif cur: cur[0] += ' ' + l.strip()
    pad = '  ' * (depth // 2 + 1)
    rows = []
    for text, sub in out:
        inner = '\n' + items(sub, len(sub[0]) - len(sub[0].lstrip(' '))) + '\n' + pad if sub else ''
        rows.append('%s<li>%s%s</li>' % (pad, inline(text), inner))
    return '%s<ul>\n%s\n%s</ul>' % ('  ' * (depth // 2), '\n'.join(rows), '  ' * (depth // 2))

def render(text, sid):
    lines = text.split('\n'); out = []; i = 0
    starts = lambda l: re.match(r'(#{2,3} |```|- |\||> )', l)
    while i < len(lines):
        l = lines[i]
        if not l.strip(): i += 1; continue
        if l.startswith('```'):
            j = i + 1
            while j < len(lines) and not lines[j].startswith('```'): j += 1
            out.append('<pre>%s</pre>' % html.escape('\n'.join(lines[i + 1:j]), quote=False)); i = j + 1; continue
        if l.startswith('<'):
            j = i
            while j < len(lines) and lines[j].strip(): j += 1
            out.append('\n'.join(lines[i:j])); i = j; continue
        m = re.match(r'## (.*?)(?:\s*\{#([\w-]+)\})?\s*$', l)
        if m: out.append('<h2 id="%s">%s</h2>' % (m.group(2) or sid, inline(m.group(1)))); i += 1; continue
        if l.startswith('### '): out.append('<h3>%s</h3>' % inline(l[4:].strip())); i += 1; continue
        j = i
        if l.startswith('- '):
            while j < len(lines) and lines[j].strip() and (j == i or lines[j].startswith(' ') or lines[j].startswith('- ')): j += 1
            out.append(items(lines[i:j])); i = j; continue
        if l.startswith('|'):
            while j < len(lines) and lines[j].startswith('|'): j += 1
            rows = [cells(r) for r in lines[i:j] if not re.match(r'\|?[\s:|-]+$', r)]
            body = ['  <tr>%s</tr>' % ''.join('<%s>%s</%s>' % (t, inline(c), t) for c in r)
                    for n, r in enumerate(rows) for t in ['th' if n == 0 else 'td']]
            out.append('<div class="tw"><table>\n%s\n</table></div>' % '\n'.join(body)); i = j; continue
        if l.startswith('> '):
            while j < len(lines) and lines[j].startswith('>'): j += 1
            out.append('<div class="note">%s</div>' % inline(' '.join(x[1:].strip() for x in lines[i:j]))); i = j; continue
        while j < len(lines) and lines[j].strip() and (j == i or not starts(lines[j])): j += 1
        out.append(para(' '.join(x.strip() for x in lines[i:j]))); i = j
    return '\n'.join(out) + '\n'
