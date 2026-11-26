#!/usr/bin/env python3
# Write the section "Claude" of a review page: what the session has said to the
# user in the terminal (its own text, the lines the terminal shows with a fat
# bullet), newest first, each folded to one line with its date and with a check
# mark to tick it off; and an empty subsection "Activity".
#
#   python3 artifacts/styles/tools/session.py NAME TRANSCRIPT.jsonl     (in the project directory)
#
# The section stands between the markers <!--claude--> and <!--/claude-->, last
# in <main>; the menu gets the entries CLAUDE, Session and Activity. What comes
# from outside the session (the user's messages, task and monitor
# notifications, messages of other sessions, tool output) is not text of the
# assistant in the transcript and is left out by that.
# Run it when the page is revised: it is not kept current in between
import html, json, re, sys
from datetime import datetime

name, transcript = sys.argv[1], sys.argv[2]
page = 'artifacts/%s/index.html' % name

said = []
for line in open(transcript):
    try: e = json.loads(line)
    except Exception: continue
    if e.get('type') != 'assistant' or e.get('isSidechain'): continue
    for n, c in enumerate((e.get('message') or {}).get('content') or []):
        if isinstance(c, dict) and c.get('type') == 'text' and c.get('text', '').strip():
            said.append((e.get('timestamp') or '', '%s-%d' % (e.get('uuid'), n), c['text'].strip()))
seen, items = set(), []
for t, i, text in sorted(said):
    if (t[:16], text) in seen: continue          # the same text written twice in one minute
    seen.add((t[:16], text))
    items.append((t, i, text))
items.reverse()

def when(t):
    try: return datetime.fromisoformat(t.replace('Z', '+00:00')).astimezone().strftime('%Y-%m-%d %H:%M')
    except Exception: return t[:16]

def head(text):
    line = next(l for l in text.split('\n') if l.strip())
    line = re.sub(r'[*`#]+', '', line).strip()
    return line if len(line) <= 110 else line[:107].rstrip() + '…'

CHECK = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.2 8.6l3.1 3.1 6.5-7.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
rows = ''.join(
    '<details class="said" data-said="%s"><summary><span class="said-date">%s</span><span class="said-head">%s</span>'
    '<button type="button" class="said-wing" title="Mark this as read" aria-label="Mark this as read">%s</button></summary>'
    '<pre class="said-body">%s</pre></details>\n' % (i, when(t), html.escape(head(text)), CHECK, html.escape(text))
    for t, i, text in items)

section = '''<!--claude-->
<style>
  nav .t.claude { margin-top: 34px }
  .said { border-bottom: 1px solid var(--line); max-width: 96ch }
  .said summary { display: flex; align-items: center; gap: 10px; padding: 5px 0; cursor: pointer; list-style: none }
  .said summary::-webkit-details-marker { display: none }
  .said-date { flex: none; font: 12px var(--mono); color: var(--muted) }
  .said-head { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
  .said[open] .said-head { font-weight: 600 }
  .said-wing { flex: none; width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid var(--ok); background: var(--paper);
               color: var(--ok); cursor: pointer; padding: 0; display: inline-flex; align-items: center; justify-content: center }
  .said.read .said-wing { background: var(--ok); color: var(--paper) }
  .said.read .said-date, .said.read .said-head { opacity: .5 }
  .said-body { white-space: pre-wrap; font: 14px/1.5 inherit; font-family: inherit; margin: 2px 0 12px; padding: 10px 14px;
               background: var(--code-bg); border-radius: 6px; overflow-wrap: anywhere }
  #said-count { font: 12px var(--mono); color: var(--muted) }
</style>
<h2 id="claude">Claude</h2>
 <h3 id="claude-session">Session</h3>
<p class="src">What the session has written to the user in the terminal, newest first: @N@ pieces from @FROM@ to @TO@. A piece is
shown in full until its check mark ticks it off; a click on the line of a ticked one shows it again <span id="said-count"></span></p>
<div id="said-list">
@ROWS@</div>
 <h3 id="claude-activity">Activity</h3>
<p class="src">Empty for now. The claus server is to fill it from the transcript of the session, without the session spending a call on it</p>
<script>
// Session: the check mark of a piece ticks it off. Kept in the store, collection
// "said", one document per piece: {read: TIME or null}
(function () {
  var NAME = @NAME@, LS = 'said:' + NAME, state = {}, col = null;
  var rows = document.querySelectorAll('.said[data-said]');
  // A piece is open until it is ticked: it is opened or folded when its tick
  // changes, and left as the reader has it otherwise
  var was = {};
  function show() {
    var open = 0;
    Array.prototype.forEach.call(rows, function (r) {
      var id = r.dataset.said, on = !!(state[id] && state[id].read), b = r.querySelector('.said-wing');
      if (was[id] !== on) r.open = !on;
      was[id] = on;
      r.classList.toggle('read', on);
      b.title = on ? 'Read. Click to mark it as not read' : 'Mark this as read';
      b.setAttribute('aria-label', b.title);
      if (!on) open++;
    });
    document.getElementById('said-count').textContent = '(' + open + ' not ticked)';
  }
  Array.prototype.forEach.call(rows, function (r) {
    r.querySelector('.said-wing').onclick = function (ev) {
      ev.preventDefault();
      var id = r.dataset.said, on = !(state[id] && state[id].read);
      state[id] = { read: on ? new Date().toISOString() : null };
      if (col) col.doc(id).set(state[id]);
      else try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) {}
      show();
    };
  });
  function local() {
    try { state = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { state = {}; }
    show();
  }
  if (!window.claude || !window.claude.use) { local(); return; }
  window.claude.use('db').then(function (db) {
    if (!db) { local(); return; }
    col = db.collection('said');
    col.onSnapshot(function (snap) {
      state = {};
      snap.docs.forEach(function (d) { state[d.id] = d.data(); });
      show();
    });
  }, local);
})();
</script>
<!--/claude-->
'''.replace('@N@', str(len(items))).replace('@FROM@', when(items[-1][0])[:10]).replace('@TO@', when(items[0][0])[:10]) \
    .replace('@NAME@', json.dumps(name)).replace('@ROWS@', rows)

s = open(page).read()
if '<!--claude-->' in s:
    s = s[:s.index('<!--claude-->')] + s[s.index('<!--/claude-->') + len('<!--/claude-->\n'):]
i = s.index('</main>')
s = s[:i] + section + s[i:]

# the menu
# the menu: a second header, like the one of the page, set apart from the
# sections above it, with Session and Activity as entries like "Updates"
s = re.sub(r'  <a href="#claude[^\n]*\n|  <div class="t claude">[^\n]*\n', '', s)
j = s.index('</nav>')
s = s[:j] + ('  <div class="t claude">Claude</div>\n  <a href="#claude-session"><span>·</span>Session</a>\n'
             '  <a href="#claude-activity"><span>·</span>Activity</a>\n') + s[j:]
open(page, 'w').write(s)
print(name, len(items), 'pieces')
