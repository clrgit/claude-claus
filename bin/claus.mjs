#!/usr/bin/env node
// The claus command: open a session in a folder, stop a project's sessions, make, stop and
// start tasks, against the running claus server (the user service of the claude-claus rpm).
//   claus [dir] [-m model] [-t task] [--new] [-p prompt] [--no-open]
//   claus stop [dir]
//   claus task NAME [--stop | --start] [dir]
//   claus url
import { spawn } from 'node:child_process';
import path from 'node:path';

const USAGE = `Usage:
  claus [dir] [options]          open a session in dir (default: the current folder)
  claus stop [dir]               close every session of the project in dir (and below)
  claus task NAME [dir]          make the task NAME (tasks/NAME/), leaving existing files alone
  claus task NAME --stop|--start stop or start the task: a stopped task gets nothing
                                      by itself (comments, refreshes, questions from other tasks)
  claus url                      print the address of the UI

Options when opening:
  -m, --model MODEL    opus, sonnet, haiku, fable, ... (default: your default model)
  -t, --task NAME      a session of this task: its open session is shown if there is
                       one (as claus start), and a stopped task is started again
      --new            always a new session, also when one of the task is open
  -p, --prompt TEXT    send this as the first message
      --no-open        don't open a browser, even if none has the UI open
  -h, --help           show this help

A folder named like a command is opened with a path: claus ./stop

Env: CLAUS_URL (default http://127.0.0.1:4317, or PORT)`;

const base = (process.env.CLAUS_URL ?? process.env.CLAUDE_WEB_URL ?? `http://127.0.0.1:${process.env.PORT ?? 4317}`).replace(/\/$/, '');

function fail(msg) {
  console.error(`claus: ${msg}`);
  process.exit(1);
}

async function call(method, route, body) {
  let res;
  try {
    res = await fetch(`${base}${route}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    fail(`no claus server at ${base}. Start it with \`systemctl --user start claus\` (installed), or \`npm run dev\` / \`npm start\` in the repository.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(data.error ?? `server answered ${res.status}`);
  return data;
}

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}

switch (args[0]) {
  case 'stop':
    await stop(args.slice(1));
    break;
  case 'task':
    await task(args.slice(1));
    break;
  case 'url':
    console.log((await call('GET', '/api/url')).url);
    break;
  default:
    await open(args);
}

async function stop(rest) {
  if (rest.length > 1 || rest.some((a) => a.startsWith('-'))) fail(`stop takes one folder at most\n\n${USAGE}`);
  const cwd = path.resolve(rest[0] ?? '.');
  const { closed } = await call('POST', '/api/stop', { cwd });
  if (!closed.length) return console.log(`No session of ${cwd} is open`);
  for (const s of closed) console.log(`Closed ${s.task ? `task ${s.task}` : s.title} (${s.status})${s.cwd !== cwd ? ` in ${s.cwd}` : ''}`);
}

async function task(rest) {
  let name = null;
  let dir = '.';
  let stopped;
  for (const a of rest) {
    if (a === '--stop') stopped = true;
    else if (a === '--start') stopped = false;
    else if (a.startsWith('-')) fail(`Unknown option: ${a}\n\n${USAGE}`);
    else if (name === null) name = a;
    else dir = a;
  }
  if (!name) fail(`task needs a name\n\n${USAGE}`);
  const cwd = path.resolve(dir);
  const r = await call('POST', '/api/task', { cwd, task: name, stopped });
  if (stopped === undefined) console.log(r.created ? `Made task ${name}: ${r.dir}` : `Task ${name} is there: ${r.dir}${r.stopped ? ' (stopped)' : ''}`);
  else console.log(`Task ${name} is ${r.stopped ? 'stopped: nothing reaches its session by itself until it is started' : 'started'}`);
}

async function open(rest) {
  const opts = { cwd: process.cwd(), open: true };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const value = () => {
      const v = rest[++i];
      if (v === undefined) fail(`${a} needs a value`);
      return v;
    };
    if (a === '-m' || a === '--model') opts.model = value();
    else if (a === '-t' || a === '--task') opts.task = value();
    else if (a === '-p' || a === '--prompt') opts.prompt = value();
    else if (a === '--new') opts.new = true;
    else if (a === '--no-open') opts.open = false;
    else if (a.startsWith('-')) fail(`Unknown option: ${a}\n\n${USAGE}`);
    else opts.cwd = path.resolve(a);
  }
  const body = await call('POST', '/api/open', { cwd: opts.cwd, model: opts.model, task: opts.task, prompt: opts.prompt, new: !!opts.new });

  if (body.started) console.log(`Task ${opts.task} was stopped: started it again`);
  console.log(`${body.reused ? 'Showing the open session' : 'Opened session'} in ${opts.cwd}${opts.task ? ` (task ${opts.task})` : ''}`);
  if (body.clients > 0) {
    console.log('Showing it in the open claus tab.');
  } else if (opts.open) {
    const [cmd, ...cmdArgs] =
      process.platform === 'darwin' ? ['open', body.url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', body.url] : ['xdg-open', body.url];
    spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Open ${body.url}`)).unref();
  } else {
    console.log(body.url);
  }
}
