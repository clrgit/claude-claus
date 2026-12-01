# The usage page of the server (GET /_usage, also /_turns) and the summary and the outstanding commits on the
# index page (GET /). The token statistics come from the transcripts of the sessions of each task: the current
# one in .claus/sessions.json, the earlier ones under "Earlier sessions" in tasks/TASK/README.md, and the
# transcripts of their workers, which Claude Code keeps in SID/subagents/agent-ID.jsonl beside SID.jsonl (with
# agent-ID.meta.json, whose agentType names the kind of agent). Every assistant line of a transcript carries
# the usage of its API message; a message streamed in several content blocks is several lines with the same
# message id and the same usage, so each id is counted once. tasks/TASK/usage.json is a record of the counts as
# they were when the task was measured, one record per session and per transcript file, in buckets of an hour
# (UTC). It is written only while the setting "usage-log" of claus.json is true (default false; the link on the
# index page sets it, PUT /_setting/usage-log): then the counts survive a deleted transcript. Without it the
# counts of a transcript that is there are taken from the transcript and those of one that is gone from the
# record as it stands
import calendar, glob, html, json, os, re, subprocess, time
import claus_pages

KINDS = ('in', 'cache write', 'cache read', 'out')
FIELDS = ('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens')
WEEK = 7 * 86400
SID = r'[0-9a-f]{8}-[0-9a-f-]{27}'

# Figures in human units
def tokens(n):
    n = n or 0
    if n >= 1e9: return '%.2f G' % (n / 1e9)
    if n >= 1e6: return '%.1f M' % (n / 1e6)
    if n >= 1e3: return '%.1f K' % (n / 1e3)
    return '%d' % n

def span(s):
    s = int(abs(s))
    if s < 60: return '<1 min'
    if s < 3600: return '%d min' % (s // 60)
    if s < 48 * 3600: return '%d h %d min' % (s // 3600, s % 3600 // 60) if s < 10 * 3600 else '%d h' % (s // 3600)
    return '%d d %d h' % (s // 86400, s % 86400 // 3600)

def ago(t): return '%s ago' % span(time.time() - t) if t <= time.time() else 'in %s' % span(t - time.time())
def local(t): return time.strftime('%Y-%m-%d %H:%M', time.localtime(t))
def pct(a, b): return '%d %%' % round(100 * a / b) if b else '-'
def esc(s): return html.escape(str(s))
def utc(s):
    try: return calendar.timegm(time.strptime(s[:19], '%Y-%m-%dT%H:%M:%S'))
    except (ValueError, TypeError): return None

# The subscription, from .claus/usage.log: a line 'TIME session 17% (resets Nov 27, 4:19pm) week 11% (...)'
def resets_at(text, logged):
    # 'Nov 28, 1:59am' or '4:19pm' (local time of the machine, the zone the log was made in) -> seconds, or None
    text = text.strip()
    m = re.match(r'^(?:([A-Z][a-z]{2})\s+(\d{1,2}),?\s*)?(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m))?$', text, re.I)
    if not m or not (m.group(1) or m.group(3)): return None
    lt = time.localtime(logged)
    try: mon = time.strptime(m.group(1), '%b').tm_mon if m.group(1) else lt.tm_mon
    except ValueError: return None
    day = int(m.group(2)) if m.group(1) else lt.tm_mday
    hour = int(m.group(3) or 0) % 12 + (12 if (m.group(5) or '').lower() == 'pm' else 0); mi = int(m.group(4) or 0)
    for year in (lt.tm_year, lt.tm_year + 1):
        t = time.mktime((year, mon, day, hour, mi, 0, 0, 0, -1))
        if t > logged - 86400: return t
    return None

def usage_log(project):
    # [(time, {limit: (percent, reset time or None, reset text)})], oldest first; lines that failed are left out
    out = []
    try: lines = open(os.path.join(project, '.claus', 'usage.log'), encoding='utf-8').read().splitlines()
    except OSError: return out
    for l in lines:
        t = utc(l.split(' ', 1)[0]) if l.strip() else None
        if t is None: continue
        lim = {}
        for m in re.finditer(r'(session|week(?:-\S+)?) (\d+(?:\.\d+)?)%(?: \(resets ([^)]*)\))?', l):
            lim[m.group(1)] = (float(m.group(2)), resets_at(m.group(3), t) if m.group(3) else None, m.group(3) or '')
        if lim: out.append((t, lim))
    return out

def reset_time(project):
    # the moment "since the last reset" counts from, and what it is: the last weekly reset of the subscription
    # (all models) by the usage log, the time it gives less a week until it is past; without one, a week ago.
    # This reading of "the last reset" is not confirmed by the user: change it here
    log = usage_log(project)
    for t, lim in reversed(log):
        r = (lim.get('week') or (None, None))[1]
        if r is None: continue
        r -= WEEK
        while r > time.time(): r -= WEEK
        while r + WEEK <= time.time(): r += WEEK
        return r, 'the last weekly reset of the subscription, %s (by the usage log of %s)' % (local(r), local(t))
    t = time.time() - WEEK
    return t, 'the last 7 days, since %s: the usage log gives no reset time' % local(t)

# The token counts of the tasks
def sessions(project):
    # task -> [(session id, 'current' or 'earlier')]
    cur = {}
    try:
        for k, v in json.load(open(os.path.join(project, '.claus', 'sessions.json'))).items():
            i = v.get('id') if isinstance(v, dict) else v
            if isinstance(i, str): cur[k] = i
    except (OSError, ValueError, AttributeError): pass
    out = {}
    for readme in sorted(glob.glob(os.path.join(project, 'tasks', '*', 'README.md'))):
        task = os.path.basename(os.path.dirname(readme)); l = []
        if task in cur: l.append((cur[task], 'current'))
        try: text = open(readme, encoding='utf-8').read()
        except OSError: text = ''
        part = text.split('## Earlier sessions', 1)[1] if '## Earlier sessions' in text else ''
        for i in re.findall(r'^- .*?\bsession (%s)' % SID, part, re.M):
            if i not in [x for x, _ in l]: l.append((i, 'earlier'))
        out[task] = l
    return out

def scan(f):
    # {hour: {model: [in, cache write, cache read, out, requests]}} of one transcript, each message id once
    hours, seen = {}, set()
    for line in open(f, encoding='utf-8', errors='replace'):
        if '"usage"' not in line: continue
        try: e = json.loads(line)
        except ValueError: continue
        m = e.get('message') if isinstance(e, dict) else None
        if e.get('type') != 'assistant' or not isinstance(m, dict) or not m.get('id') or m['id'] in seen: continue
        model = str(m.get('model') or '')
        u = m.get('usage') if isinstance(m.get('usage'), dict) else {}
        if not model.startswith('claude'): continue           # '<synthetic>': messages the harness wrote, no usage
        seen.add(m['id'])
        t = utc(str(e.get('timestamp') or ''))
        h = time.strftime('%Y-%m-%dT%H', time.gmtime(t)) if t else 'unknown'
        v = hours.setdefault(h, {}).setdefault(model, [0, 0, 0, 0, 0])
        for n, k in enumerate(FIELDS): v[n] += u.get(k, 0) or 0
        v[4] += 1
    return hours

def agent(meta):
    try: return json.load(open(meta, encoding='utf-8')).get('agentType') or 'agent'
    except (OSError, ValueError, AttributeError): return 'agent'

SCANNED = {}

def setting(project, key='usage-log'):
    # a true/false setting of the project in claus.json, false when it is not there
    try: return json.load(open(os.path.join(project, 'claus.json'), encoding='utf-8')).get(key) is True
    except (OSError, ValueError, AttributeError): return False

def set_setting(project, value, key='usage-log', task=None):
    # task: the value of the task, under "tasks" (a false "stopped" is taken out, and an empty task with it)
    f = os.path.join(project, 'claus.json')
    try: conf = json.load(open(f, encoding='utf-8'))
    except (OSError, ValueError): conf = {}
    if not isinstance(conf, dict): conf = {}
    if task is None: conf[key] = bool(value)
    else:
        tasks = conf.get('tasks') if isinstance(conf.get('tasks'), dict) else {}
        t = tasks.get(task) if isinstance(tasks.get(task), dict) else {}
        if value or key != 'stopped': t[key] = bool(value)
        else: t.pop(key, None)
        if t: tasks[task] = t
        else: tasks.pop(task, None)
        if tasks: conf['tasks'] = tasks
        else: conf.pop('tasks', None)
        if not conf and not os.path.exists(f): return bool(value)
    with open(f + '.tmp', 'w', encoding='utf-8') as o: json.dump(conf, o, indent=1); o.write('\n')
    os.replace(f + '.tmp', f)
    return bool(value)

def stopped(project, task):
    # a stopped task ("stopped": true under tasks.TASK in claus.json): the server runs no turn of it
    try: conf = json.load(open(os.path.join(project, 'claus.json'), encoding='utf-8'))
    except (OSError, ValueError): return False
    try: return conf['tasks'][task]['stopped'] is True
    except (KeyError, TypeError): return False

def refresh(project, task, sids):
    # the record of the task (tasks/TASK/usage.json) with the counts of the transcripts that are there; written
    # to the file only while the setting usage-log is on
    path = os.path.join(project, 'tasks', task, 'usage.json')
    try: rec = json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError): rec = {}
    if not isinstance(rec.get('sessions'), dict): rec = {'sessions': {}}
    changed = False
    for sid, state in sids:
        main = claus_pages.transcript_file(project, sid)
        s = rec['sessions'].setdefault(sid, {'files': {}})
        if s.get('state') != state: s['state'] = state; changed = True
        files = [('main', main, 'session', '')]
        for f in sorted(glob.glob(os.path.join(os.path.dirname(main), sid, 'subagents', '*.jsonl'))):
            files.append(('subagents/' + os.path.basename(f), f, 'workers', agent(f[:-6] + '.meta.json')))
        for key, f, role, kind in files:
            try: st = os.stat(f)
            except OSError: continue
            r = s['files'].get(key) or {}
            if r.get('size') == st.st_size and r.get('mtime') == st.st_mtime: continue
            k = (st.st_size, st.st_mtime)
            if SCANNED.get(f, (None,))[0] != k:       # read once per state of the file while the server runs
                try: SCANNED[f] = (k, scan(f))
                except OSError: continue
            hours = SCANNED[f][1]
            s['files'][key] = {'size': st.st_size, 'mtime': st.st_mtime, 'role': role, 'agent': kind, 'hours': hours}
            changed = True
        if changed:
            tot = {}
            for r in s['files'].values():
                v = tot.setdefault(r['role'], [0, 0, 0, 0, 0])
                for ms in r['hours'].values():
                    for x in ms.values(): v[:] = [a + b for a, b in zip(v, x)]
            s['totals'] = tot
    if changed and setting(project):
        rec['about'] = ('Tokens used by the sessions of the task and their workers, per transcript file and per hour (UTC): '
                        'model -> [input, cache write, cache read, output, requests]. Written by the claus server from the '
                        'transcripts while the setting usage-log is on; the record of a transcript that is gone is kept')
        try:
            with open(path + '.tmp', 'w', encoding='utf-8') as f: json.dump(rec, f, indent=1, sort_keys=True)
            os.replace(path + '.tmp', path)
        except OSError: pass
    return rec

def rows(project):
    # every count as (task, session, state, role, agent, model, hour start in seconds, [in, cw, cr, out, requests])
    out = []
    for task, sids in sessions(project).items():
        rec = refresh(project, task, sids)
        for sid, s in rec['sessions'].items():
            for r in s.get('files', {}).values():
                for h, ms in r.get('hours', {}).items():
                    t = utc(h + ':00:00') or 0
                    for model, v in ms.items(): out.append((task, sid, s.get('state', ''), r['role'], r.get('agent', ''), model, t, v))
    return out

def total(v): return sum(v[:4])

def group(rs, key, since=None):
    out = {}
    for r in rs:
        if since is not None and r[6] + 3600 <= since: continue
        v = out.setdefault(key(r), [0, 0, 0, 0, 0])
        v[:] = [a + b for a, b in zip(v, r[7])]
    return out

# The parts of the pages
STYLE = '''<style>
  .index-wrap h2 { font-size: 20px; margin: 34px 0 6px }
  .index-wrap h3 { font-size: 16px; margin: 22px 0 2px }
  .expl { font-size: 13.5px; color: var(--muted); margin: 0 0 4px; max-width: 90ch }
  td.n .sub, th .sub { display: block; font-size: 12px; color: var(--muted) }
  th.n { text-align: right }
  td.grp { font: 600 11.5px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--muted); background: var(--code-bg) }
  .bar { display: inline-block; height: 7px; background: var(--accent); border-radius: 2px; vertical-align: 1px; margin-right: 6px }
  .summary p { margin: 4px 0; font-size: 14.5px }
  .summary b { font-variant-numeric: tabular-nums }
  details.files summary { cursor: pointer; color: var(--muted); font-size: 13px }
  details.files code { display: block; white-space: nowrap; background: none; padding: 0 }
</style>'''

def table(head, body, expl, left=1):
    return ('<p class="expl">%s</p><div class="tw"><table>\n<tr>%s</tr>\n%s\n</table></div>\n'
            % (esc(expl), ''.join('<th%s>%s</th>' % (' class="n"' if i >= left and h[:1] != '!' else '', h.lstrip('!')) for i, h in enumerate(head)), '\n'.join(body)))

def num(text, sub=''): return '<td class="n">%s%s</td>' % (text, '<span class="sub">%s</span>' % sub if sub else '')

def bar(share): return '<span class="bar" style="width:%dpx"></span>' % max(1, round(60 * share)) if share > 0 else ''

def compare(rs, since, key, label, expl, order=None):
    # one row per key: since the reset and all-time, total with share and the kinds
    now_, all_ = group(rs, key, since), group(rs, key)
    tn, ta = sum(map(total, now_.values())), sum(map(total, all_.values()))
    keys = sorted(all_, key=order or (lambda k: -total(all_[k])))
    body = []
    for k in keys:
        a, n = all_[k], now_.get(k, [0] * 5)
        body.append('<tr><td>%s</td>%s%s%s</tr>' % (
            esc(k), num(bar(total(n) / tn if tn else 0) + tokens(total(n)), pct(total(n), tn)),
            num(bar(total(a) / ta if ta else 0) + tokens(total(a)), pct(total(a), ta)),
            num(' · '.join(tokens(x) for x in a[:4]), '%d requests' % a[4])))
    body.append('<tr><td><b>All</b></td>%s%s%s</tr>' % (num('<b>%s</b>' % tokens(tn)), num('<b>%s</b>' % tokens(ta)),
                num(' · '.join(tokens(sum(v[i] for v in all_.values())) for i in range(4)), '%d requests' % sum(v[4] for v in all_.values()))))
    return table([label, 'Since the reset<span class="sub">share</span>', 'All-time<span class="sub">share</span>',
                  'All-time by kind<span class="sub">in · cache write · cache read · out</span>'], body, expl)

def subscription(project):
    log = usage_log(project)
    if not log: return '<p class="expl">The usage log .claus/usage.log has no entries: the server writes one at a write to the store, once a day</p>'
    t, lim = log[-1]
    body = ['<tr><td>%s</td>%s<td>%s</td></tr>' % (esc(limit_name(k)), num(bar(p / 100) + '%g %%' % p),
            esc('%s, %s' % (local(r), ago(r)) if r else text or '-')) for k, (p, r, text) in lim.items()]
    out = table(['Limit', 'Used', 'Resets'], body, 'What claude /usage said %s (%s): the share of each limit of the subscription used, '
                'and when it starts again' % (ago(t), local(t)))
    kinds = []
    for _, l in log:
        for k in l:
            if k not in kinds: kinds.append(k)
    body = ['<tr><td>%s</td>%s</tr>' % (esc(local(t)), ''.join(num('%g %%' % l[k][0] if k in l else '-') for k in kinds))
            for t, l in reversed(log[-14:])]
    return out + table(['Logged'] + [esc(limit_name(k)) for k in kinds], body,
                       'How the limits moved: the last %d entries of the usage log, newest first; the log gets an entry a day at most' % min(14, len(log)))

def limit_name(k):
    return {'session': 'Session (5 h)', 'week': 'Week, all models'}.get(k, 'Week, ' + k[5:] if k.startswith('week-') else k)

def turns_log(project):
    # [{time, task, ..., denied}] of .claus/turns.log, oldest first
    out = []
    try: lines = open(os.path.join(project, '.claus', 'turns.log'), encoding='utf-8').read().splitlines()
    except OSError: return out
    for l in lines:
        head, _, denied = l.partition(' denied: ')
        w = head.split()
        if not w or utc(w[0]) is None: continue
        d = {'time': utc(w[0]), 'denied': denied}
        i = 1
        while i + 1 < len(w):
            d[w[i]] = w[i + 1]; i += 2
        out.append(d)
    return out

def turns(project):
    log = turns_log(project)
    if not log: return '<p class="expl">The server has run no turn: .claus/turns.log is empty</p>'
    def n(d, k):
        v = d.get(k, '')
        return int(v) if v.isdigit() else None
    body = []
    for d in reversed(log[-100:]):
        req = d.get('requests', '-') + (' + %s by workers' % d['agent-requests'] if d.get('agent-requests') else '')
        kinds = [n(d, k) for k in ('in', 'cache-write', 'cache-read', 'out')]
        tok = '%s<span class="sub">%s</span>' % (tokens(sum(k or 0 for k in kinds)), ' · '.join('-' if k is None else tokens(k) for k in kinds)) \
            if any(k is not None for k in kinds) else '-'
        res = ['exit %s' % d.get('exit', '?'), '%s s' % d.get('seconds', '?')]
        un = [x for x in d.get('unhandled', '').split(',') if x]
        if un: res.append('<span title="%s">%d unanswered</span>' % (esc(', '.join(un)), len(un)))
        if d['denied']: res.append('<span title="%s">calls refused</span>' % esc('Refused: ' + d['denied'][:600]))
        cost = esc(d.get('cost', '-'))
        if 'session-cost' in d: cost += '<span class="sub">session %s</span>' % esc(d['session-cost'])
        body.append('<tr><td>%s<span class="sub">%s</span></td><td>%s<span class="sub">%s</span></td>%s%s<td class="n">%s</td>%s<td>%s</td></tr>' % (
            esc(local(d['time'])), esc(ago(d['time'])), esc(d.get('task', '?')), esc(d.get('session', '')[:8]),
            num(esc(d.get('comments', '-'))), num(esc(req), esc('%s turns' % d['turns']) if 'turns' in d else ''), tok,
            num(cost), ', '.join(res)))
    return table(['When', 'Task', 'Comments', 'Requests', 'Tokens<span class="sub">in · cache write · cache read · out</span>',
                  'Cost<span class="sub">of the turn alone</span>', '!Result'], body,
                 'The turns the server ran for a task without a terminal (.claus/turns.log), newest first: the comments handed '
                 'over, the API requests and the tokens of the turn, its cost by claude -p, and how it ended')

def stats(project, rs, since, what):
    if not rs: return '<p class="expl">No transcript of a session of a task was found, and no tasks/TASK/usage.json</p>'
    out = '<p class="expl">Since the reset counts from %s. Counted from the transcripts of the sessions of each task and of ' \
          'their workers, each API request once, by the hour; a transcript that is gone counts as tasks/TASK/usage.json ' \
          'recorded it; the file is written only while the token-use log is on (the index page). Cache reads are cheap per token but dominate the counts</p>' % esc(what)
    out += '<h3>By task</h3>' + compare(rs, since, lambda r: r[0], 'Task', 'Tokens of every kind used by the sessions of each task and their workers')
    out += '<h3>Session and workers</h3>' + compare(rs, since, lambda r: 'session' if r[3] == 'session' else 'workers (%s)' % r[4], 'Who',
                                                    'The session of a task against the agents it started (workers), by agent type')
    out += compare(rs, since, lambda r: '%s, %s' % (r[0], 'session' if r[3] == 'session' else 'workers'), 'Task, who',
                   'The same, per task', order=lambda k: k)
    out += '<h3>By model</h3>' + compare(rs, since, lambda r: r[5], 'Model', 'The model that answered the request')
    kn = {}; ka = {}
    for r in rs:
        for i, k in enumerate(KINDS):
            ka[k] = ka.get(k, 0) + r[7][i]
            if r[6] + 3600 > since: kn[k] = kn.get(k, 0) + r[7][i]
    tn, ta = sum(kn.values()), sum(ka.values())
    body = ['<tr><td>%s</td>%s%s</tr>' % (k, num(bar(kn.get(k, 0) / tn if tn else 0) + tokens(kn.get(k, 0)), pct(kn.get(k, 0), tn)),
                                         num(bar(ka[k] / ta if ta else 0) + tokens(ka[k]), pct(ka[k], ta))) for k in KINDS]
    out += '<h3>By kind of token</h3>' + table(['Kind', 'Since the reset<span class="sub">share</span>', 'All-time<span class="sub">share</span>'], body,
                                               'Input not cached, written to the cache, read from the cache, and output (with thinking)')
    days = group(rs, lambda r: time.strftime('%Y-%m-%d', time.localtime(r[6])))
    split = group(rs, lambda r: (time.strftime('%Y-%m-%d', time.localtime(r[6])), r[3]))
    top = max((total(v) for v in days.values()), default=0)
    body = ['<tr><td>%s</td>%s%s%s</tr>' % (d, num(bar(total(days[d]) / top if top else 0) + tokens(total(days[d]))),
                                           num(tokens(total(split.get((d, 'session'), [0] * 5)))), num(tokens(total(split.get((d, 'workers'), [0] * 5)))))
            for d in sorted(days, reverse=True)[:14]]
    out += '<h3>By day</h3>' + table(['Day', 'Tokens', 'Session', 'Workers'], body, 'The last 14 days with tokens, newest first, by local time')
    ss = group(rs, lambda r: (r[0], r[1], r[2])); sn = group(rs, lambda r: (r[0], r[1], r[2]), since)
    first = {}; last = {}
    for r in rs: k = (r[0], r[1], r[2]); first[k] = min(first.get(k, r[6]), r[6]); last[k] = max(last.get(k, 0), r[6])
    body = []
    for k in sorted(ss, key=lambda k: -last[k]):
        here = os.path.isfile(claus_pages.transcript_file(project, k[1]))
        body.append('<tr><td>%s<span class="sub">%s</span></td><td><code>%s</code><span class="sub">%s%s</span></td>%s%s%s</tr>' % (
            esc(k[0]), esc(k[2]), esc(k[1][:8]), esc('%s to %s' % (local(first[k])[5:], local(last[k] + 3600)[5:])),
            '' if here else ', transcript gone', num(tokens(total(sn.get(k, [0] * 5)))), num(tokens(total(ss[k]))), num('%d' % ss[k][4])))
    out += '<h3>By session</h3>' + table(['Task', 'Session<span class="sub">hours with requests</span>', 'Since the reset', 'All-time', 'Requests'],
                                         body, 'Each session of a task with its workers, the latest first')
    return out

def page(project):
    import claus_server
    rs = rows(project); since, what = reset_time(project)
    ref = open(claus_pages.TEMPLATE, encoding='utf-8').read()
    style = ref[ref.index('<style>'):ref.index('</style>') + 8]
    name = esc(os.path.basename(project))
    body = ('<h2 id="subscription">Subscription</h2>\n%s<h2 id="tokens">Tokens</h2>\n%s<h2 id="turns">Turns of the server</h2>\n%s'
            % (subscription(project), stats(project, rs, since, what), turns(project)))
    return ('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>%s usage</title>\n%s\n%s\n%s\n</head><body>\n<div class="index-wrap"><main>\n<div class="eyebrow"><a href="/">%s</a></div>\n'
            '<h1>Usage</h1>\n%s\n<p class="foot"><a href="/">Tasks</a> · <a href="/_usage?raw">usage.log</a> · <a href="/_turns?raw">turns.log</a></p>\n'
            '</main></div>\n</body></html>\n' % (name, style, claus_server.INDEX_STYLE, STYLE, name, body))

def summary(project):
    # the lines of the index page above the links: the subscription, and the tokens since the reset and all-time
    out = []
    log = usage_log(project)
    if log:
        t, lim = log[-1]
        parts = ['%s <b>%g %%</b>%s' % (esc(limit_name(k)), p, esc(', resets %s' % ago(r)) if r and r > time.time() else '')
                 for k, (p, r, _) in lim.items()]
        out.append('Subscription: %s <span class="sub">(%s)</span>' % ('; '.join(parts), esc('as of ' + ago(t))))
    try: rs = rows(project)
    except Exception as e: rs = []; out.append('Tokens: %s' % esc(repr(e)))
    if rs:
        since, what = reset_time(project)
        def line(label, s):
            g = group(rs, lambda r: r[0], s); w = group(rs, lambda r: r[3], s); t = sum(map(total, g.values()))
            if not t: return '%s: none' % label
            top = max(g, key=lambda k: total(g[k]))
            return '%s: <b>%s</b> tokens, most by %s (%s), workers %s' % (
                label, tokens(t), esc(top), pct(total(g[top]), t), pct(total(w.get('workers', [0] * 5)), t))
        out.append(line('Since the reset (%s)' % ('weekly, ' + ago(since) if 'weekly' in what else 'none logged, the last 7 days'), since))
        out.append(line('All-time', None))
    if not out: return ''
    return '<div class="summary">%s<p class="foot"><a href="/_usage">Usage, tokens and turns</a></p></div>' % ''.join('<p>%s</p>' % l for l in out)

# Outstanding commits: what git says is not committed, by where it belongs
def git(project, *args):
    try:
        p = subprocess.run(('git', '-C', project) + args, capture_output=True, timeout=5, stdin=subprocess.DEVNULL)
        return p.stdout.decode('utf-8', 'replace') if p.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired): return None

PROGRAM = ('bin', 'lib', 'template', 'plugin')

def where(path):
    p = path.split('/')
    if p[0] == 'tasks' and len(p) > 2: return 'tasks/%s/' % p[1]
    if p[0] in PROGRAM: return 'program'
    return 'other'

def commits(project):
    top = git(project, 'rev-parse', '--show-toplevel')
    if top is None or os.path.realpath(top.strip()) != os.path.realpath(project): return ''
    st = git(project, 'status', '--porcelain', '-z', '--untracked-files=all')
    if st is None: return ''
    files = {}
    ent = st.split('\0'); i = 0
    while i < len(ent):
        e = ent[i]; i += 1
        if len(e) < 4: continue
        code, path = e[:2], e[3:]
        if code[0] in 'RC': i += 1                     # the old name follows a rename
        files[path] = [code.strip() or '?', 0, 0]
    for l in (git(project, 'diff', '--numstat', 'HEAD') or '').splitlines():
        a, r, p = (l.split('\t') + ['', '', ''])[:3]
        if p in files: files[p][1:] = [int(a) if a.isdigit() else 0, int(r) if r.isdigit() else 0]
    for p, v in files.items():
        if v[0] == '??':
            try:
                if os.path.getsize(os.path.join(project, p)) < 4 << 20: v[1] = open(os.path.join(project, p), 'rb').read().count(b'\n')
            except OSError: pass
    groups = {}
    for p, v in files.items(): groups.setdefault(where(p), []).append((p, v))
    order = sorted(groups, key=lambda g: (g == 'other', g == 'program', g))
    body = []
    for g in order:
        fs = sorted(groups[g]); a = sum(v[1] for _, v in fs); r = sum(v[2] for _, v in fs)
        name = 'the program (%s)' % ', '.join(x + '/' for x in PROGRAM) if g == 'program' else 'other files' if g == 'other' else g
        det = '<details class="files" data-g="%s"><summary>' % esc(g) + '%d files</summary>%s</details>' % (len(fs), ''.join(
            '<code title="%s">%s %s <span class="sub" style="display:inline">+%d −%d</span></code>' % (
                esc({'M': 'changed', '??': 'not tracked', 'A': 'added', 'D': 'deleted', 'R': 'renamed'}.get(v[0], v[0])),
                esc(v[0]), esc(p), v[1], v[2]) for p, v in fs))
        body.append('<tr><td>%s</td><td>%s</td>%s</tr>' % (esc(name), det, num('+%d −%d' % (a, r))))
    last = (git(project, 'log', '-1', '--format=%h%x00%s%x00%ct') or '').strip().split('\0')
    lc = ('<p class="expl">Last commit: <code>%s</code> %s, %s</p>' % (esc(last[0]), esc(last[1]), esc(ago(int(last[2]))))
          if len(last) == 3 and last[2].isdigit() else '')
    if not body: return '<h2>Outstanding commits</h2><p class="expl">Nothing that is not committed</p>' + lc
    return ('<h2>Outstanding commits</h2>' + table(['Belongs to', 'Files', 'Lines<span class="sub">added, removed</span>'], body,
            'What git status shows as not committed, changed or not tracked, by where it belongs; untracked files count all their lines as added', left=2)
            + lc)

# the index page replaces its part #live every 15 s: this keeps a list of files open that the user opened
KEEP = '''<script>(function () {
  var open = {}, live = document.getElementById('live');
  document.addEventListener('toggle', function (e) { var d = e.target; if (d.dataset && d.dataset.g) open[d.dataset.g] = d.open; }, true);
  if (live) new MutationObserver(function () {
    live.querySelectorAll('details[data-g]').forEach(function (d) { if (open[d.dataset.g] && !d.open) d.open = true; });
  }).observe(live, {childList: true});
})();</script>'''

# The two factors of the cost of a session: the size of its context and the number of its calls
CONTEXTS = {}                                         # transcript -> (size, mtime, context tokens, time)

def context(f):
    # input + cache write + cache read of the latest assistant message of the main chain, read from the end
    try: st = os.stat(f)
    except OSError: return None
    c = CONTEXTS.get(f)
    if c and c[:2] == (st.st_size, st.st_mtime): return c[2:]
    found, chunk = None, 1 << 20
    with open(f, 'rb') as fh:
        while found is None:
            start = max(0, st.st_size - chunk); fh.seek(start)
            lines = fh.read(st.st_size - start).split(b'\n')
            if start: lines = lines[1:]                   # the first line of the window may be cut
            for line in reversed(lines):
                if b'"usage"' not in line: continue
                try: e = json.loads(line)
                except ValueError: continue
                m = e.get('message') if isinstance(e, dict) else None
                if e.get('type') != 'assistant' or e.get('isSidechain') or not isinstance(m, dict): continue
                if not str(m.get('model') or '').startswith('claude') or not isinstance(m.get('usage'), dict): continue
                u = m['usage']
                found = (sum(u.get(k, 0) or 0 for k in FIELDS[:3]), utc(str(e.get('timestamp') or '')))
                break
            if found is None and not start: found = (None, None)
            chunk *= 4
    CONTEXTS[f] = (st.st_size, st.st_mtime) + found
    return found if found[0] is not None else None

def cost_factors(project):
    # per session of every task: its latest context and its calls (its own; its workers' as a second figure)
    body = []
    for task, sids in sessions(project).items():
        rec = refresh(project, task, sids)
        for sid, state in sids:
            s = rec['sessions'].get(sid, {}); tot = s.get('totals', {})
            c = context(claus_pages.transcript_file(project, sid))
            own, work = tot.get('session', [0] * 5)[4], tot.get('workers', [0] * 5)[4]
            body.append((c[1] if c and c[1] else 0, '<tr><td>%s<span class="sub">%s</span></td><td><code>%s</code></td>%s%s</tr>' % (
                esc(task), esc(state), esc(sid[:8]),
                num(tokens(c[0]) if c else '-', esc('at ' + local(c[1])[5:]) if c and c[1] else ''),
                num('%d' % own, esc('workers %d' % work) if work else ''))))
    if not body: return ''
    body.sort(key=lambda b: -b[0])
    return table(['Task', 'Session', 'Context<span class="sub">latest call</span>', 'Calls<span class="sub">workers</span>'],
                 [b[1] for b in body], 'The two factors of the cost of each session: the size of its context at its latest call '
                 '(input, cache write and cache read) and the number of its calls, the latest first', left=2)

def log_switch(project):
    # the line of the index page that shows and sets the setting usage-log
    on = setting(project)
    return ('<p class="expl">Token-use log: <b>%s</b> · <a href="#" title="While it is on the server keeps the counts of every task in '
            'tasks/TASK/usage.json, so they survive a deleted transcript; the files change at nearly every turn. Off: the files '
            'are read and not written. The setting is usage-log in claus.json" onclick="fetch(\'/_setting/usage-log\','
            '{method:\'PUT\',headers:{\'Content-Type\':\'application/json\'},body:JSON.stringify({value:%s})})'
            '.then(function(){location.reload()});return false">turn %s</a></p>'
            % ('on' if on else 'off', 'false' if on else 'true', 'off' if on else 'on'))

def index_part(project):
    # what the index page shows above its links; a fault here does not stop the index page
    out = STYLE + KEEP
    for f in (summary, log_switch, cost_factors, commits):
        try: out += f(project)
        except Exception as e: out += '<p class="expl">%s: %s</p>' % (f.__name__, esc(repr(e)))
    return out
