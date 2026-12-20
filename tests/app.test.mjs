// Runs the real server on a spare port and talks to it over HTTP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { createThrottle } from '../src/auth.mjs';
import { fillDemo } from '../src/demo.mjs';

async function start(store, opts) {
  const server = createApp(store, opts).listen(0, '127.0.0.1');
  await new Promise((r) => { server.once('listening', r); });
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => { server.close(); server.closeAllConnections(); store.close(); } };
}
let store, app, family, parent;
const form = (data) => new URLSearchParams(data);
const call = (where, { cookie, body, headers = {}, method } = {}) => fetch(app.url + where, {
  method: method || (body ? 'POST' : 'GET'), body, redirect: 'manual', headers: { ...(cookie && { cookie }), ...headers },
});
async function login(password) {
  const res = await call('/login', { body: form({ password }) });
  assert.equal(res.status, 302);
  return res.headers.get('set-cookie').split(';')[0];
}
async function assistant(key) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  const use = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { error: Boolean(r.isError), text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) }; };
  return { client, use };
}

before(async () => {
  store = openStore(':memory:');
  await fillDemo(store, 'America/Chicago');
  app = await start(store, { throttle: createThrottle({ max: 1000 }) });
  family = await login('family-demo');
  parent = await login('parent-demo');
});
after(() => app.stop());

test('nothing is visible without logging in', async () => {
  for (const p of ['/', '/calendar', '/archive', '/points', '/settings', '/settings/backup', '/tasks/1', '/photo/2027-01']) {
    const r = await call(p);
    assert.equal(r.status, 302, p);
    assert.match(r.headers.get('location'), /^\/login\?next=/);
  }
  assert.equal((await call('/tasks', { body: form({ title: 'x' }) })).status, 401);
  assert.equal((await call('/', { cookie: 'family_board=made-up' })).status, 302);
});

test('the family password opens the board but not the parent-only parts', async () => {
  assert.equal((await call('/', { cookie: family })).status, 200);
  assert.equal((await call('/settings', { cookie: family })).status, 403);
  assert.equal((await call('/settings/backup', { cookie: family })).status, 403);
  const id = store.openTasks()[0].id;
  const eventId = store.addEvent({ title: 'Keep me', day: '2027-05-05' }).id;
  for (const p of [`/tasks/${id}/delete`, `/events/${eventId}/delete`, '/settings/keys', '/settings/password', '/settings/people']) {
    assert.equal((await call(p, { cookie: family, body: form({ name: 'x' }) })).status, 403, p);
  }
  assert.ok(store.task(id));
  assert.equal(store.keys().length, 0);
  assert.equal((await call('/settings', { cookie: parent })).status, 200);
});

test('add, finish, undo through the forms', async () => {
  await call('/tasks', { cookie: family, body: form({ title: 'Sweep the porch', list: '1', person: '3', points: '2' }) });
  const t = store.openTasks().find((x) => x.title === 'Sweep the porch');
  const r = await call(`/tasks/${t.id}/done`, { cookie: family, body: form({}) });
  assert.equal(r.headers.get('location'), `/?msg=done&id=${t.id}`);
  assert.ok(store.task(t.id).done_on);
  assert.match(await (await call(`/?msg=done&id=${t.id}`, { cookie: family })).text(), /Undo/);
  await call(`/tasks/${t.id}/reopen`, { cookie: family, body: form({}) });
  assert.equal(store.task(t.id).done_on, null);
  const bad = await call('/tasks', { cookie: family, body: form({ title: '' }) });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /can&#39;t be empty/);
});

test('text people type is shown as text, never run as code', async () => {
  const nasty = '<img src=x onerror=alert(1)>"\'</title><script>alert(2)</script>';
  const t = store.addTask({ title: nasty, notes: nasty, person: 'June' });
  store.addEvent({ title: nasty, day: store.today() });
  store.completeTask(store.addTask({ title: nasty }).id, { note: nasty });
  for (const p of ['/', `/tasks/${t.id}`, '/calendar', '/archive', `/archive?q=${encodeURIComponent(nasty)}`, `/login?next=${encodeURIComponent(nasty)}`]) {
    const r = await call(p, { cookie: parent });
    const page = await r.text();
    assert.ok(!page.includes('<img src=x') && !page.includes('<script>alert'), p);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'.*script-src 'self'/);
  }
  store.deleteTask(t.id);
});

test('requests from other websites are refused', async () => {
  for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await call('/tasks', { cookie: family, body: form({ title: 'planted' }), headers })).status, 403);
  }
  assert.ok(!store.openTasks().some((t) => t.title === 'planted'));
  assert.equal((await call('/logout', { cookie: 'x=1', body: form({}), headers: { origin: app.url } })).status, 401);
});

test('login never sends people to another site', async () => {
  for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)', '/%0d%0aX: y/ z']) {
    const r = await call('/login', { body: form({ password: 'family-demo', next }) });
    assert.equal(r.headers.get('location'), '/', next);
  }
  assert.equal((await call('/login', { body: form({ password: 'family-demo', next: '/calendar?month=2027-01' }) })).headers.get('location'), '/calendar?month=2027-01');
});

test('wrong passwords get throttled, and a family login does not reset the count', async () => {
  const s = openStore(':memory:');
  await fillDemo(s, 'UTC');
  const b = await start(s);
  const go = (password) => fetch(`${b.url}/login`, { method: 'POST', body: form({ password }), redirect: 'manual' }).then((r) => r.status);
  try {
    for (let i = 0; i < 9; i++) assert.equal(await go('nope-nope'), 401);
    assert.equal(await go('family-demo'), 302);
    assert.equal(await go('nope-nope'), 401);
    assert.equal(await go('nope-nope'), 429);
    assert.equal(await go('parent-demo'), 429);
  } finally { b.stop(); }
});

test('cookies are locked down, log out works, and a password change logs others out', async () => {
  const r = await call('/login', { body: form({ password: 'family-demo' }) });
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  const mine = r.headers.get('set-cookie').split(';')[0];
  await call('/logout', { cookie: mine, body: form({}) });
  assert.equal((await call('/', { cookie: mine })).status, 302);

  const other = await login('family-demo');
  const wrong = await call('/settings/password', { cookie: parent, body: form({ which: 'family', current: 'nope-nope', password: 'brand-new-one' }) });
  assert.equal(wrong.status, 400);
  const same = await call('/settings/password', { cookie: parent, body: form({ which: 'family', current: 'parent-demo', password: 'parent-demo' }) });
  assert.match(await same.text(), /two different/);
  const ok = await call('/settings/password', { cookie: parent, body: form({ which: 'family', current: 'parent-demo', password: 'brand-new-one' }) });
  assert.equal(ok.status, 302);
  assert.equal((await call('/', { cookie: other })).status, 302);
  family = await login('brand-new-one');
});

test('photos: real images only, up to 4 MB, served with their real type', async () => {
  const jpeg = Buffer.concat([Buffer.from('ffd8ffe000104a4649460001', 'hex'), Buffer.alloc(50)]);
  const put = (body, m = '2027-03') => call(`/photo/${m}`, { cookie: family, body, headers: { 'content-type': 'image/jpeg' } }).then((r) => r.status);
  assert.equal(await put(jpeg), 204);
  const r = await call('/photo/2027-03', { cookie: family });
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await put(Buffer.from('<svg onload=alert(1)>')), 400);
  assert.equal(await put(Buffer.alloc(5 * 1024 * 1024)), 413);
  assert.equal(await put(jpeg, '2027-99'), 400);
});

test('setup needs the code from the window, and only works once', async () => {
  const s = openStore(':memory:');
  const b = await start(s, { setupCode: 'abcd1234' });
  const go = (over = {}) => fetch(`${b.url}/setup`, {
    method: 'POST', redirect: 'manual',
    body: form({ code: 'abcd1234', family: 'The Maples', people: 'Robin, June', timezone: 'America/Chicago', password: 'family-pass', parent: 'parent-pass', ...over }),
  });
  try {
    assert.equal((await fetch(`${b.url}/`, { redirect: 'manual' })).headers.get('location'), '/setup');
    assert.equal((await fetch(`${b.url}/mcp`, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await go({ code: 'wrong' })).status, 403);
    assert.equal((await go({ parent: 'family-pass' })).status, 400);
    assert.equal((await go({ password: 'short' })).status, 400);
    assert.equal(s.setting('parent_password'), null);
    assert.equal((await go()).headers.get('location'), '/?msg=ready');
    assert.deepEqual(s.people().map((p) => p.name), ['Robin', 'June']);
    assert.equal((await go({ family: 'Takeover' })).headers.get('location'), '/');
    assert.equal(s.setting('family'), 'The Maples');
  } finally { b.stop(); }
});

test('assistants: no key, no entry; a look-only key cannot change anything', async () => {
  for (const headers of [{}, { authorization: 'Bearer fb_wrong' }, { authorization: `Bearer ${parent.split('=')[1]}` }]) {
    assert.equal((await call('/mcp', { body: '{}', headers: { ...headers, 'content-type': 'application/json' } })).status, 401);
  }
  const { client, use } = await assistant(store.addKey({ name: 'Viewer', canWrite: false }));
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ['find_done', 'get_board', 'get_calendar']);
  const board = await use('get_board');
  assert.ok(board.data.open_tasks.length > 3);
  assert.ok(!/password|key_hash/.test(board.text));
  const before = store.openTasks().length;
  assert.equal((await use('add_task', { title: 'sneaky' }).catch(() => ({ error: true }))).error, true);
  assert.equal(store.openTasks().length, before);
  await client.close();
});

test('assistants: a full key can add, change, finish and undo, but there is no way to delete', async () => {
  const { client, use } = await assistant(store.addKey({ name: 'Helper', canWrite: true }));
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.deepEqual(names.sort(), ['add_event', 'add_task', 'complete_task', 'find_done', 'get_board', 'get_calendar', 'reopen_task', 'update_task']);
  const { id } = (await use('add_task', { title: 'Buy stamps', list: 'errands', person: 'robin', important: true })).data.added;
  assert.equal(store.task(id).added_by, 'assistant: Helper');
  const changed = (await use('update_task', { id, due: '2027-06-01' })).data.updated;
  assert.deepEqual([changed.title, changed.for, changed.important, changed.due], ['Buy stamps', 'Robin', true, '2027-06-01'], 'other fields stay');
  await use('complete_task', { id, done_by: 'Casey', note: 'Got two books' });
  assert.equal(store.task(id).done_by_name, 'Casey');
  assert.equal((await use('find_done', { query: 'stamps' })).data[0].done_note, 'Got two books');
  await use('reopen_task', { id });
  assert.equal(store.task(id).done_on, null);
  const oops = await use('add_task', { title: 'x', person: 'Stranger' });
  assert.ok(oops.error && /Choose from: Robin/.test(oops.text));
  const ev = await use('add_event', { title: 'Recital', day: '2027-06-02', time: '18:00' });
  assert.equal(ev.error, false);
  assert.equal((await use('get_calendar', { from: '2027-06-01', days: 3 })).data.events.filter((e) => e.title === 'Recital').length, 1);
  await client.close();
});

test('a key is shown once, stored only as a hash, and stops working when turned off', async () => {
  const page = await (await call('/settings/keys', { cookie: parent, body: form({ name: 'Laptop', access: 'write' }) })).text();
  const key = /fb_[\w-]{43}/.exec(page)[0];
  assert.ok(!(await (await call('/settings', { cookie: parent })).text()).includes(key));
  const { client, use } = await assistant(key);
  assert.ok((await use('get_board')).data.today);
  await client.close();
  await call(`/settings/keys/${store.keys().find((k) => k.name === 'Laptop').id}/delete`, { cookie: parent, body: form({}) });
  await assert.rejects(assistant(key));
});

test('a backup is a working copy without logins or assistant keys', async () => {
  const r = await call('/settings/backup', { cookie: parent });
  assert.match(r.headers.get('content-disposition'), /family-board-\d{4}-\d\d-\d\d\.db/);
  const file = path.join(os.tmpdir(), `fb-test-${process.pid}.db`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  const copy = new DatabaseSync(file);
  try {
    const count = (t) => copy.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
    assert.ok(count('tasks') > 5);
    assert.deepEqual([count('sessions'), count('agent_keys')], [0, 0]);
  } finally { copy.close(); }
  const again = openStore(file);
  assert.equal(again.setting('family'), 'The Maple House');
  again.close();
  fs.rmSync(file);
});

test('no page loads anything from another website', async () => {
  for (const p of ['/', '/calendar', '/points', '/archive', '/settings', '/static/style.css', '/static/app.js']) {
    const body = await (await call(p, { cookie: parent })).text();
    assert.ok(!/(?:src|href|url\()\s*=?\s*["'(]?https?:/i.test(body), p);
  }
});
