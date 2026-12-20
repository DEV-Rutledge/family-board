// The web app: pages, forms and the /mcp endpoint for assistants.
import express from 'express';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { InputError, text, isMonth, validZone } from './rules.mjs';
import { hashPassword, checkPassword, sameText, createThrottle } from './auth.mjs';
import { buildMcpServer } from './mcp.mjs';
import { buildExtension } from './extension.mjs';
import * as v from './views.mjs';

const COOKIE = 'family_board';
const ZONES = [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC'])];
const CSP = "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const MESSAGES = {
  ready: 'Your board is ready. Add your first task.', added: 'Added.', saved: 'Saved.', done: 'Done!', reopened: 'Back on the board.',
  deleted: 'Deleted.', event: 'On the calendar.', removed: 'Removed.',
};

const readCookie = (req) => (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || null;
// Only paths on this site: "//evil.example" and "/\evil.example" are refused.
const localPath = (p) => (typeof p === 'string' && /^\/(?![/\\])[\w\-/?=&.%]*$/.test(p) ? p : '/');

export function createApp(store, { setupCode = crypto.randomBytes(4).toString('hex'), trustProxy = false, throttle = createThrottle() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', 1);
  app.locals.setupCode = setupCode;
  const ready = () => Boolean(store.setting('parent_password'));

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store',
    });
    // Forms and assistant calls from other websites are refused.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin');
      const site = req.get('sec-fetch-site');
      let ok = !site || site === 'same-origin' || site === 'none';
      if (origin) { try { ok = new URL(origin).host === req.get('host'); } catch { ok = false; } }
      if (!ok) return res.status(403).type('text').send('That request came from another website, so it was refused.');
    }
    return next();
  });
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  app.use('/static', express.static(fileURLToPath(new URL('../public', import.meta.url)), {
    dotfiles: 'deny', index: false, cacheControl: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  }));

  // ---- Assistants. The key is checked before the body is read.
  app.post('/mcp', (req, res, next) => {
    const bearer = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1];
    const key = ready() ? store.keyFor(bearer) : null;
    if (key) { req.agentKey = key; return next(); }
    if (!throttle.take(`mcp:${req.ip}`)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
    return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'A valid assistant key is needed.' });
  }, express.json({ limit: '64kb' }), async (req, res) => {
    const server = buildMcpServer(store, req.agentKey);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Use POST.' }));

  // ---- Pages
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  const send = (req, res, title, body, { status = 200, bare = false, err = null } = {}) => res.status(status).type('html').send(v.page({
    title, body, bare,
    ctx: {
      path: req.path, role: req.role, family: store.setting('family'), err,
      msg: typeof req.query.msg === 'string' && Object.hasOwn(MESSAGES, req.query.msg) ? MESSAGES[req.query.msg] : null,
      undo: req.query.msg === 'done' && /^\d{1,12}$/.test(req.query.id) ? req.query.id : null,
    },
  }));
  const setCookie = (req, res, role) => {
    const s = store.startSession(role);
    res.cookie(COOKIE, s.token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: s.maxAge, path: '/' });
  };

  app.use((req, res, next) => (ready() || req.path === '/setup' ? next() : res.redirect('/setup')));
  app.get('/setup', (req, res) => {
    if (ready()) return res.redirect('/');
    return send(req, res, 'Set up', v.setupPage({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, ZONES), { bare: true });
  });
  app.post('/setup', async (req, res) => {
    if (ready()) return res.redirect('/');
    const b = req.body || {};
    const again = (err, status = 400) => send(req, res, 'Set up', v.setupPage(b, ZONES), { bare: true, status, err });
    if (!sameText(String(b.code ?? '').trim(), setupCode)) {
      if (!throttle.take(`setup:${req.ip}`)) return again('Too many tries. Wait 15 minutes.', 429);
      return again("That setup code doesn't match. Look in the window where you started Family Board.", 403);
    }
    try {
      const family = text(b.family, { field: 'Family name', max: 40, required: true });
      const names = String(b.people || '').split(',').map((n) => n.trim()).filter(Boolean);
      if (!names.length) throw new InputError('Add at least one person.');
      if (b.password === b.parent) throw new InputError('Pick two different passwords.');
      if (!validZone(b.timezone)) throw new InputError('Pick a timezone from the list.');
      const [password, parent] = [await hashPassword(b.password), await hashPassword(b.parent)];
      if (ready()) return res.redirect('/');
      store.tx(() => {
        store.setTimezone(b.timezone);
        for (const name of names.slice(0, 20)) store.addPerson({ name });
        for (const name of ['Home', 'Errands', 'School']) store.addList({ name });
        store.setSetting('family', family);
        store.setSetting('family_password', password);
        store.setSetting('parent_password', parent);
      });
      setCookie(req, res, 'parent');
      return res.redirect('/?msg=ready');
    } catch (e) {
      if (e instanceof InputError) return again(e.message);
      throw e;
    }
  });

  app.get('/login', (req, res) => send(req, res, 'Log in', v.loginPage(localPath(req.query.next)), { bare: true }));
  app.post('/login', async (req, res) => {
    const next = localPath(req.body?.next);
    const fail = (status, err) => send(req, res, 'Log in', v.loginPage(next), { bare: true, status, err });
    if (!throttle.take(`login:${req.ip}`)) return fail(429, 'Too many tries. Wait 15 minutes, then try again.');
    const isParent = await checkPassword(req.body?.password, store.setting('parent_password'));
    const isFamily = !isParent && await checkPassword(req.body?.password, store.setting('family_password'));
    if (!isParent && !isFamily) return fail(401, "That password isn't right.");
    // Only a parent login clears the count. Otherwise someone who knows the
    // family password could reset it between guesses at the parent one.
    if (isParent) throttle.clear(`login:${req.ip}`);
    else throttle.giveBack(`login:${req.ip}`);
    setCookie(req, res, isParent ? 'parent' : 'family');
    return res.redirect(next);
  });

  app.use((req, res, next) => {
    req.role = store.sessionRole(readCookie(req));
    if (req.role) return next();
    if (req.method !== 'GET') return res.status(401).type('text').send('Log in first.');
    return res.redirect(`/login?next=${encodeURIComponent(localPath(req.originalUrl))}`);
  });
  const parent = (req, res, next) => {
    if (req.role === 'parent') return next();
    return send(req, res, 'Parents only', v.messagePage('Parents only', 'Log out, then log in with the parent password.'), { status: 403 });
  };
  app.post('/logout', (req, res) => {
    store.endSession(readCookie(req));
    res.clearCookie(COOKIE, { path: '/' });
    res.redirect('/login');
  });

  const state = (req) => ({ today: store.today(), people: store.people(), lists: store.lists(), role: req.role });
  app.get('/', (req, res) => {
    const who = store.people().find((p) => String(p.id) === req.query.who)?.id;
    const tasks = store.openTasks().filter((t) => !who || t.person_id === who);
    send(req, res, 'Board', v.boardPage({ ...state(req), tasks, who }));
  });
  app.post('/tasks', (req, res) => { store.addTask(req.body ?? {}); res.redirect('/?msg=added'); });
  app.get('/tasks/:id', (req, res) => {
    const t = store.task(req.params.id);
    if (!t) throw new InputError('That task no longer exists.');
    send(req, res, t.title, v.taskPage(state(req), t));
  });
  app.post('/tasks/:id', (req, res) => {
    // Browsers don't send unticked boxes, so fill in their "off" values.
    store.updateTask(req.params.id, { high: '', rotation: [], ...req.body });
    res.redirect('/?msg=saved');
  });
  app.post('/tasks/:id/done', (req, res) => {
    const r = store.completeTask(req.params.id, { by: req.body?.by, note: req.body?.note });
    res.redirect(`/?msg=done&id=${r.task.id}`);
  });
  app.post('/tasks/:id/reopen', (req, res) => { store.reopenTask(req.params.id); res.redirect('/?msg=reopened'); });
  app.post('/tasks/:id/delete', parent, (req, res) => { store.deleteTask(req.params.id); res.redirect('/?msg=deleted'); });

  app.get('/calendar', (req, res) => {
    const month = isMonth(req.query.month) ? req.query.month : store.today().slice(0, 7);
    send(req, res, 'Calendar', v.calendarPage({ ...state(req), month, days: store.month(month), hasPhoto: store.hasPhoto(month) }));
  });
  app.post('/events', (req, res) => {
    const e = store.addEvent(req.body ?? {});
    res.redirect(`/calendar?month=${e.day.slice(0, 7)}&msg=event`);
  });
  app.post('/events/:id/delete', parent, (req, res) => { store.deleteEvent(req.params.id); res.redirect('/calendar?msg=removed'); });
  app.get('/photo/:month', (req, res) => {
    const p = store.photo(req.params.month);
    return p ? res.type(p.mime).send(Buffer.from(p.data)) : res.status(404).end();
  });
  app.post('/photo/:month', express.raw({ type: () => true, limit: '4mb' }), (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new InputError('Choose a photo first.');
    store.setPhoto(req.params.month, req.body);
    res.status(204).end();
  });
  app.post('/photo/:month/delete', (req, res) => {
    store.deletePhoto(req.params.month);
    res.redirect(isMonth(req.params.month) ? `/calendar?month=${req.params.month}` : '/calendar');
  });

  app.get('/points', (req, res) => send(req, res, 'Points', v.pointsPage(store.points())));
  app.get('/archive', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    send(req, res, 'Done', v.archivePage(store.doneTasks({ q }), q));
  });

  // ---- Settings (parents)
  app.use('/settings', parent);
  const settings = (req, res, extra = {}) => send(req, res, 'Settings', v.settingsPage({
    ...state(req), keys: store.keys(), family: store.setting('family'), zone: store.zone(), zones: ZONES,
    origin: `${req.protocol}://${req.get('host')}`, ...extra,
  }));
  app.get('/settings', (req, res) => settings(req, res));
  app.post('/settings/people', (req, res) => { store.addPerson(req.body ?? {}); res.redirect('/settings?msg=saved'); });
  app.post('/settings/lists', (req, res) => { store.addList(req.body ?? {}); res.redirect('/settings?msg=saved'); });
  app.post('/settings/people/:id/delete', (req, res) => { store.removePerson(Number(req.params.id)); res.redirect('/settings?msg=removed'); });
  app.post('/settings/lists/:id/delete', (req, res) => { store.removeList(Number(req.params.id)); res.redirect('/settings?msg=removed'); });
  app.post('/settings/family', (req, res) => {
    const family = text(req.body?.family, { field: 'Family name', max: 40, required: true });
    store.setTimezone(req.body?.timezone);
    store.setSetting('family', family);
    res.redirect('/settings?msg=saved');
  });
  app.post('/settings/keys', (req, res) => {
    // Shown once, in this response only. Never stored or put in a web address.
    const newKey = store.addKey({ name: req.body?.name, canWrite: req.body?.access === 'write' });
    settings(req, res, { newKey });
  });
  app.post('/settings/keys/:id/delete', (req, res) => { store.revokeKey(req.params.id); res.redirect('/settings?msg=removed'); });
  app.post('/settings/password', async (req, res) => {
    if (!throttle.take(`login:${req.ip}`)) throw new InputError('Too many tries. Wait 15 minutes.');
    if (!(await checkPassword(req.body?.current, store.setting('parent_password')))) throw new InputError("The current parent password isn't right.");
    throttle.clear(`login:${req.ip}`);
    const which = req.body.which === 'parent' ? 'parent' : 'family';
    const other = store.setting(which === 'parent' ? 'family_password' : 'parent_password');
    if (await checkPassword(req.body.password, other)) throw new InputError('Pick two different passwords.');
    store.setSetting(`${which}_password`, await hashPassword(req.body.password));
    store.endSessions(which);
    if (which === 'parent') setCookie(req, res, 'parent');
    res.redirect('/settings?msg=saved');
  });
  app.get('/settings/family-board.mcpb', (req, res) => res.attachment('family-board.mcpb').type('application/octet-stream').send(buildExtension(`${req.protocol}://${req.get('host')}`)));
  app.get('/settings/backup', (req, res) => res.attachment(`family-board-${store.today()}.db`).type('application/octet-stream').send(store.backup()));

  app.use((req, res) => send(req, res, 'Not found', v.messagePage('Not found', "That page doesn't exist."), { status: 404 }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const known = err instanceof InputError;
    const status = known ? 400 : err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    const why = known ? err.message : status === 413 ? 'That file is too big.'
      : status < 500 ? "The board couldn't read that." : 'The board hit a problem. The details are in the window where it runs.';
    if (req.path === '/mcp' || req.path.startsWith('/photo/')) return res.status(status).json({ error: why });
    return send(req, res, 'Something went wrong', v.messagePage("That didn't work", why), { status, bare: !req.role });
  });
  return app;
}
