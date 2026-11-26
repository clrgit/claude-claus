#!/usr/bin/env python3
# Proposed patches of a session, shown in its artifact (see "Patches" in
# .claude/rules/artifact-format.md). Run in artifacts/
#
#   patches.py build NAME    write NAME/patches/ID.diff from NAME/patches/patches.json
#                            and the work tree, and (re)write the Patches section,
#                            its CSS and its script in NAME/index.html
#   patches.py apply NAME    commit the patches the user has ticked in the published
#                            page, with the message as the user left it, and mark
#                            them committed in the store
#
# patches.json is a list of {"id", "message", "why", "parts": [{"file", "hunks"}]}
# where "hunks" is "all" or a list of strings; a hunk of `git diff FILE` is taken
# when it contains one of the strings. Paths are relative to the repository root
# A patch with "fixed": true has a diff written by hand (ID.diff, made against
# HEAD in a scratch worktree); build keeps it as long as it applies to the index
import sys, os, re, json, html, subprocess, ssl, urllib.request

ROOT = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True).stdout.strip()
API = 'https://shared.example/_api/%s/patches'

def git(*args, **kw):
    return subprocess.run(['git', '-C', ROOT] + list(args), capture_output=True, text=True, **kw)

def part_diff(part):
    # One line of context keeps changes that lie close together in hunks of their own
    d = git('diff', '-U1', '--', part['file']).stdout
    if not d: return ''
    if part.get('hunks', 'all') == 'all': return d
    head, *hunks = re.split(r'(?m)^(?=@@ )', d)
    keep = [h for h in hunks if any(m in h for m in part['hunks'])]
    return head + ''.join(keep) if keep else ''

CSS = '''  /* patches: proposed changes with a commit message and a tick to apply them */
  .patch { border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 6px; background: var(--paper);
           padding: 10px 14px; margin: 10px 0; max-width: 100ch }
  .patch-head { display: flex; align-items: center; gap: 10px }
  .patch-head input[type=checkbox] { width: 18px; height: 18px; accent-color: var(--ok); cursor: pointer; flex: none }
  .patch-msg { flex: 1; min-width: 0; font: 600 14px var(--mono); cursor: text; padding: 3px 6px; border-radius: 4px;
               border: 1px solid transparent; white-space: normal }
  .patch-msg:hover { border-color: var(--line) }
  input.patch-msg { border-color: var(--accent); background: var(--bg); color: var(--ink); outline: 0 }
  .patch-state { font: 12px var(--mono); color: var(--muted); white-space: nowrap }
  .patch.ticked { border-left-color: var(--part) }
  .patch.ticked .patch-state { color: var(--part) }
  .patch.done { border-left-color: var(--ok); opacity: .75 }
  .patch.done .patch-state { color: var(--ok) }
  .patch > p { margin: 6px 0 4px }
  .patch details { border: 0; padding: 0; background: none; margin: 4px 0 0 }
  .patch details > summary { font: 12px var(--mono); color: var(--muted); font-weight: 400 }
  .patch pre { max-height: 32em; overflow: auto }
'''

SCRIPT = '''<script>
// Patches: the commit message of a patch is edited by a click on it and saved
// as it is typed; the tick asks the session to commit the patch. Kept in the
// store, collection "patches", one document per patch: message, apply, committed
(function () {
  var NAME = %(name)s, LS = 'patches:' + NAME;
  var boxes = document.querySelectorAll('.patch[data-patch]');
  if (!boxes.length) return;
  var state = {}, col = null, editing = null;

  function put(id, change) {
    var d = {};
    for (var k in (state[id] || {})) d[k] = state[id][k];
    for (var c in change) d[c] = change[c];
    d.updatedAt = new Date().toISOString();
    state[id] = d;
    if (col) col.doc(id).set(d);
    else try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) {}
    render();
  }

  function render() {
    Array.prototype.forEach.call(boxes, function (box) {
      var id = box.getAttribute('data-patch'), d = state[id] || {};
      var msg = box.querySelector('.patch-msg'), tick = box.querySelector('input[type=checkbox]');
      var st = box.querySelector('.patch-state');
      if (editing !== id && msg.tagName !== 'INPUT') msg.textContent = d.message || msg.getAttribute('data-default');
      tick.checked = !!d.apply || !!d.committed;
      tick.disabled = !!d.committed;
      box.className = d.committed ? 'patch done' : d.apply ? 'patch ticked' : 'patch';
      st.textContent = d.committed ? 'committed as ' + d.committed : d.apply ? 'will be committed by the session' : '';
    });
  }

  Array.prototype.forEach.call(boxes, function (box) {
    var id = box.getAttribute('data-patch');
    box.querySelector('input[type=checkbox]').onchange = function () { put(id, { apply: this.checked }); };
    box.querySelector('.patch-msg').onclick = function () {
      var span = this;
      if ((state[id] || {}).committed || editing) return;
      var input = document.createElement('input');
      input.className = 'patch-msg';
      input.value = span.textContent;
      span.parentNode.replaceChild(input, span);
      editing = id;
      var timer = null;
      function save() { var v = input.value.trim(); if (v && v !== ((state[id] || {}).message || span.getAttribute('data-default'))) put(id, { message: v }); }
      function leave() {
        clearTimeout(timer);
        if (editing !== id) return;
        save();
        editing = null;
        span.textContent = input.value.trim() || span.getAttribute('data-default');
        input.parentNode.replaceChild(span, input);
        render();
      }
      input.oninput = function () { clearTimeout(timer); timer = setTimeout(save, 600); };
      input.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); leave(); } };
      input.onblur = leave;
      input.focus();
    };
  });

  function local() {
    try { state = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { state = {}; }
    render();
  }
  if (!window.claude || !window.claude.use) { local(); return; }
  window.claude.use('db').then(function (db) {
    if (!db) { local(); return; }
    col = db.collection('patches');
    col.onSnapshot(function (snap) {
      var next = {};
      snap.docs.forEach(function (d) { next[d.id] = d.data(); });
      if (editing && state[editing]) next[editing] = state[editing];
      state = next;
      render();
    });
  }, local);
})();
</script>
'''

def build(name):
    spec = json.load(open(name + '/patches/patches.json'))
    blocks = []
    for p in spec:
        path = '%s/patches/%s.diff' % (name, p['id'])
        if p.get('fixed'):
            # A diff made by hand, for a change that shares a hunk with another
            # session's uncommitted work: kept as it is while it still applies
            diff = open(path).read() if os.path.exists(path) else ''
            if diff and git('apply', '--cached', '--check', os.path.abspath(path)).returncode != 0: diff = ''
        else:
            diff = ''.join(part_diff(x) for x in p['parts'])
        if not diff:
            if os.path.exists(path): os.remove(path)
            continue
        open(path, 'w').write(diff)
        files = sorted(set(x['file'] for x in p['parts']))
        added = sum(1 for l in diff.splitlines() if l.startswith('+') and not l.startswith('+++'))
        removed = sum(1 for l in diff.splitlines() if l.startswith('-') and not l.startswith('---'))
        blocks.append('''<div class="patch" data-patch="%s">
<div class="patch-head"><input type="checkbox" title="Tick to have the session commit this patch"><span class="patch-msg" data-default="%s" title="Click to edit the commit message">%s</span><span class="patch-state"></span></div>
<p>%s</p>
<details><summary>%s, +%d &minus;%d</summary>
<pre><code>%s</code></pre></details>
</div>''' % (p['id'], html.escape(p['message'], quote=True), html.escape(p['message']), p['why'],
             html.escape(', '.join(files)), added, removed, html.escape(diff.rstrip('\n'))))
    f = name + '/index.html'; s = open(f).read()
    a, b = '<!--patches-->', '<!--/patches-->'
    assert a in s and b in s, 'the page needs the markers %s and %s inside its Patches section' % (a, b)
    body = '\n'.join(blocks) if blocks else '<p>No patches are waiting</p>'
    s = s[:s.index(a) + len(a)] + '\n' + body + '\n' + s[s.index(b):]
    if '/* patches:' in s:
        i = s.index('  /* patches:'); j = s.index('  /* comments:', i) if '  /* comments:' in s[i:] else s.index('</style>', i)
        s = s[:i] + CSS + s[j:]
    else:
        i = s.index('  /* comments:') if '  /* comments:' in s else s.index('</style>')
        s = s[:i] + CSS + s[i:]
    script = SCRIPT % {'name': json.dumps(name)}
    if '// Patches: the commit message' in s:
        i = s.rindex('<script>', 0, s.index('// Patches: the commit message')); j = s.index('</script>', i) + len('</script>\n')
        s = s[:i] + script + s[j:]
    else:
        i = s.rindex('<script>')          # before the comment script, which stays last
        s = s[:i] + script + s[i:]
    open(f, 'w').write(s)
    print(name, len(blocks), 'patches')

def apply(name):
    ctx = ssl._create_unverified_context()
    docs = {x['id']: (x.get('data') or x) for x in json.load(urllib.request.urlopen(API % name, context=ctx))['docs']}
    spec = {p['id']: p for p in json.load(open(name + '/patches/patches.json'))}
    for pid, d in docs.items():
        if not d.get('apply') or d.get('committed') or pid not in spec: continue
        path = os.path.abspath('%s/patches/%s.diff' % (name, pid))
        message = (d.get('message') or spec[pid]['message']).strip()
        if git('diff', '--cached', '--quiet').returncode != 0:
            sys.exit('the index is not empty, commit or unstage first')
        r = git('apply', '--cached', path)
        if r.returncode != 0:
            print(pid, 'does not apply:', r.stderr.strip()[:300]); continue
        r = git('commit', '-q', '-m', message)
        if r.returncode != 0:
            git('reset', '-q'); print(pid, 'commit failed:', r.stderr.strip()[:300]); continue
        sha = git('rev-parse', '--short', 'HEAD').stdout.strip()
        body = json.dumps({'committed': sha, 'message': message})
        subprocess.run(['curl', '-sk', '-o', '/dev/null', '-X', 'PATCH', '-H', 'Content-Type: application/json',
                        '--data-binary', body, (API % name) + '/' + pid])
        print(pid, 'committed as', sha, '|', message)

if __name__ == '__main__':
    {'build': build, 'apply': apply}[sys.argv[1]](sys.argv[2])
