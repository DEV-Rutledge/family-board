// Everything the board remembers, in one SQLite file (Node's built-in driver).
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  InputError, REPEATS, EVENT_REPEATS, COLORS, text, date, oneOf, whole, nextDue, todayIn, validZone,
  addDays, addMonths, daysInMonth, isMonth, weekStart, weekday,
} from './rules.mjs';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS lists (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, notes TEXT,
    list_id INTEGER NOT NULL REFERENCES lists(id), person_id INTEGER REFERENCES people(id),
    due TEXT, high INTEGER NOT NULL DEFAULT 0, repeat TEXT, repeat_day INTEGER, rotation TEXT,
    points INTEGER NOT NULL DEFAULT 0, added_by TEXT NOT NULL, created_at TEXT NOT NULL,
    done_on TEXT, done_at TEXT, done_by INTEGER REFERENCES people(id), done_note TEXT, done_via TEXT,
    spawned_from INTEGER);
  CREATE INDEX IF NOT EXISTS tasks_open ON tasks (done_on, due);
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, day TEXT NOT NULL, time TEXT,
    repeat TEXT, added_by TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS photos (month TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS agent_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, can_write INTEGER NOT NULL,
    key_hash TEXT NOT NULL UNIQUE, created_on TEXT NOT NULL, last_used TEXT);
`;
const TASK_SELECT = `SELECT t.*, l.name AS list, l.color AS list_color, p.name AS person, p.color AS person_color,
  d.name AS done_by_name FROM tasks t JOIN lists l ON l.id = t.list_id
  LEFT JOIN people p ON p.id = t.person_id LEFT JOIN people d ON d.id = t.done_by`;

export const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

export function openStore(file, { now = () => new Date() } = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  const setting = (k) => get('SELECT value FROM settings WHERE key = ?', k)?.value ?? null;
  const setSetting = (k, v) => run('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, String(v));
  const zone = () => setting('timezone') || 'UTC';
  const today = () => todayIn(zone(), now());

  // ---- People and lists
  const people = () => all('SELECT * FROM people WHERE active = 1 ORDER BY id');
  const lists = () => all('SELECT * FROM lists WHERE active = 1 ORDER BY id');
  function addNamed(table, label, { name, color }) {
    const n = text(name, { field: `${label} name`, max: 40, required: true });
    const c = oneOf(color, COLORS, 'Color') || COLORS[get(`SELECT count(*) AS n FROM ${table}`).n % COLORS.length];
    const same = all(`SELECT * FROM ${table}`).find((r) => r.name.toLowerCase() === n.toLowerCase());
    if (same?.active) throw new InputError(`There is already a ${label.toLowerCase()} called ${same.name}.`);
    if (same) { run(`UPDATE ${table} SET active = 1, color = ? WHERE id = ?`, c, same.id); return same.id; }
    return Number(run(`INSERT INTO ${table} (name, color) VALUES (?, ?)`, n, c).lastInsertRowid);
  }
  const addPerson = (p) => addNamed('people', 'Person', p);
  const addList = (l) => addNamed('lists', 'List', l);
  function removePerson(id) {
    tx(() => {
      run('UPDATE people SET active = 0 WHERE id = ?', id);
      run('UPDATE tasks SET person_id = NULL WHERE person_id = ? AND done_on IS NULL', id);
      for (const t of all('SELECT id, rotation FROM tasks WHERE rotation IS NOT NULL AND done_on IS NULL')) {
        const left = JSON.parse(t.rotation).filter((x) => x !== id);
        run('UPDATE tasks SET rotation = ? WHERE id = ?', left.length > 1 ? JSON.stringify(left) : null, t.id);
      }
    });
  }
  function removeList(id) {
    if (get('SELECT 1 AS x FROM tasks WHERE list_id = ? AND done_on IS NULL', id)) throw new InputError('Finish or move the tasks on that list first.');
    if (lists().length < 2) throw new InputError('Keep at least one list.');
    run('UPDATE lists SET active = 0 WHERE id = ?', id);
  }
  function pick(rows, value, label) {
    if (value === null || value === undefined || value === '') return null;
    const hit = rows.find((r) => String(r.id) === String(value)) || rows.find((r) => r.name.toLowerCase() === String(value).trim().toLowerCase());
    if (!hit) throw new InputError(`No ${label} called "${String(value).slice(0, 40)}". Choose from: ${rows.map((r) => r.name).join(', ') || 'none yet'}.`);
    return hit.id;
  }

  // ---- Tasks
  function taskFields(input) {
    const f = {
      title: text(input.title, { field: 'Task', max: 200, required: true }),
      notes: text(input.notes, { field: 'Notes', max: 2000 }),
      list_id: pick(lists(), input.list, 'list') ?? lists()[0]?.id,
      person_id: pick(people(), input.person, 'person'),
      due: date(input.due, 'Due date'),
      high: input.high ? 1 : 0,
      repeat: oneOf(input.repeat, Object.keys(REPEATS), 'Repeat'),
      points: whole(input.points, { field: 'Points', min: 0, max: 100 }),
    };
    const turns = [...new Set([input.rotation ?? []].flat().filter((x) => x !== '').map((x) => pick(people(), x, 'person')))];
    if (turns.length === 1) throw new InputError('Taking turns needs at least two people.');
    if (turns.length && !f.repeat) throw new InputError('Taking turns only works on a task that repeats.');
    f.rotation = turns.length ? JSON.stringify(turns) : null;
    if (turns.length && !turns.includes(f.person_id)) f.person_id = turns[0];
    if (f.repeat && !f.due) f.due = today();
    f.repeat_day = f.repeat ? Number(f.due.slice(8)) : null;
    return f;
  }
  const insertTask = (f, by, from = null) => Number(run(
    `INSERT INTO tasks (title, notes, list_id, person_id, due, high, repeat, repeat_day, rotation, points, added_by, created_at, spawned_from)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    f.title, f.notes, f.list_id, f.person_id, f.due, f.high, f.repeat, f.repeat_day, f.rotation, f.points, by, now().toISOString(), from).lastInsertRowid);

  const task = (id) => get(`${TASK_SELECT} WHERE t.id = ?`, Number(id) || 0) || null;
  function mustTask(id) { const t = task(id); if (!t) throw new InputError('That task no longer exists.'); return t; }
  const addTask = (input, by = 'family') => task(insertTask(taskFields(input), by));
  function updateTask(id, input) {
    const t = mustTask(id);
    if (t.done_on) throw new InputError('That task is already done. Reopen it to change it.');
    const f = taskFields({
      title: t.title, notes: t.notes, list: t.list_id, person: t.person_id, due: t.due, high: t.high, repeat: t.repeat,
      points: t.points, rotation: t.rotation ? JSON.parse(t.rotation) : [], ...input,
    });
    if (f.repeat && f.due === t.due && t.repeat_day) f.repeat_day = t.repeat_day;
    run(`UPDATE tasks SET title = ?, notes = ?, list_id = ?, person_id = ?, due = ?, high = ?, repeat = ?, repeat_day = ?, rotation = ?, points = ? WHERE id = ?`,
      f.title, f.notes, f.list_id, f.person_id, f.due, f.high, f.repeat, f.repeat_day, f.rotation, f.points, t.id);
    return task(t.id);
  }
  function completeTask(id, { by, note, via = 'board' } = {}) {
    const person = pick(people(), by, 'person');
    const doneNote = text(note, { field: 'Note', max: 500 });
    return tx(() => {
      const t = mustTask(id);
      if (t.done_on) return { task: t, next: null, already: true };
      run('UPDATE tasks SET done_on = ?, done_at = ?, done_by = ?, done_note = ?, done_via = ? WHERE id = ?',
        today(), now().toISOString(), person ?? t.person_id, doneNote, via, t.id);
      let next = null;
      if (t.repeat) {
        const turns = t.rotation ? JSON.parse(t.rotation) : null;
        const who = turns ? turns[(turns.indexOf(t.person_id) + 1) % turns.length] : t.person_id;
        next = task(insertTask({ ...t, person_id: who, due: nextDue(t.due, t.repeat, today(), t.repeat_day) }, t.added_by, t.id));
      }
      return { task: task(t.id), next, already: false };
    });
  }
  // Undo. The follow-up a repeating task created goes away, so it doesn't double up.
  function reopenTask(id) {
    return tx(() => {
      const t = mustTask(id);
      if (!t.done_on) return t;
      const next = get('SELECT id, done_on FROM tasks WHERE spawned_from = ?', t.id);
      if (next?.done_on) throw new InputError('A later round of this chore is already done, so this one stays finished.');
      if (next) run('DELETE FROM tasks WHERE id = ?', next.id);
      run('UPDATE tasks SET done_on = NULL, done_at = NULL, done_by = NULL, done_note = NULL, done_via = NULL WHERE id = ?', t.id);
      return task(t.id);
    });
  }
  const deleteTask = (id) => { mustTask(id); run('DELETE FROM tasks WHERE id = ?', Number(id)); };
  const openTasks = () => all(`${TASK_SELECT} WHERE t.done_on IS NULL ORDER BY t.due IS NULL, t.due, t.high DESC, t.id`);
  function doneTasks({ q = '', limit = 100 } = {}) {
    const like = `%${String(q).slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
    return all(`${TASK_SELECT} WHERE t.done_on IS NOT NULL AND (t.title LIKE ? ESCAPE '\\' OR t.done_note LIKE ? ESCAPE '\\')
      ORDER BY t.done_at DESC, t.id DESC LIMIT ?`, like, like, limit);
  }
  function points() {
    const monday = weekStart(today());
    return all(`SELECT p.id, p.name, p.color,
        COALESCE(SUM(CASE WHEN t.done_on >= ? THEN t.points END), 0) AS week,
        COALESCE(SUM(t.points), 0) AS total, COUNT(CASE WHEN t.done_on >= ? THEN 1 END) AS done_week
      FROM people p LEFT JOIN tasks t ON t.done_by = p.id AND t.done_on IS NOT NULL
      WHERE p.active = 1 GROUP BY p.id ORDER BY week DESC, total DESC, p.id`, monday, monday);
  }

  // ---- Calendar
  function addEvent(input, by = 'family') {
    const time = String(input.time ?? '').trim() || null;
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new InputError('Time must look like 17:30.');
    const id = run('INSERT INTO events (title, day, time, repeat, added_by) VALUES (?, ?, ?, ?, ?)',
      text(input.title, { field: 'Event', max: 120, required: true }), date(input.day, 'Day', true), time,
      oneOf(input.repeat, Object.keys(EVENT_REPEATS), 'Repeat'), by).lastInsertRowid;
    return get('SELECT * FROM events WHERE id = ?', id);
  }
  const deleteEvent = (id) => run('DELETE FROM events WHERE id = ?', Number(id) || 0);
  function eventsBetween(from, to) {
    const out = [];
    for (const e of all('SELECT * FROM events WHERE day <= ?', to)) {
      if (!e.repeat) { if (e.day >= from) out.push(e); continue; }
      if (e.repeat === 'weekly') {
        let d = addDays(from, (weekday(e.day) - weekday(from) + 7) % 7);
        for (; d <= to; d = addDays(d, 7)) if (d >= e.day) out.push({ ...e, day: d });
      } else {
        for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
          const d = addMonths(e.day, (y - Number(e.day.slice(0, 4))) * 12);
          if (d >= from && d <= to && d >= e.day) out.push({ ...e, day: d });
        }
      }
    }
    return out.sort((a, b) => a.day.localeCompare(b.day) || (a.time || '').localeCompare(b.time || ''));
  }
  function month(m) {
    if (!isMonth(m)) throw new InputError('Month must look like 2027-01.');
    const first = `${m}-01`;
    const last = `${m}-${daysInMonth(...m.split('-').map(Number))}`;
    const from = addDays(first, -weekday(first));
    const to = addDays(last, 6 - weekday(last));
    const events = eventsBetween(from, to);
    const due = all(`${TASK_SELECT} WHERE t.done_on IS NULL AND t.due BETWEEN ? AND ? ORDER BY t.id`, from, to);
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      days.push({ day: d, inMonth: d.startsWith(m), events: events.filter((e) => e.day === d), tasks: due.filter((t) => t.due === d) });
    }
    return days;
  }
  // Photo type comes from the bytes, never from what the browser claims.
  function setPhoto(m, data) {
    if (!isMonth(m)) throw new InputError('Month must look like 2027-01.');
    const hex = data.subarray(0, 12).toString('hex');
    const mime = hex.startsWith('ffd8ff') ? 'image/jpeg' : hex.startsWith('89504e470d0a1a0a') ? 'image/png'
      : hex.startsWith('52494646') && hex.slice(16, 24) === '57454250' ? 'image/webp' : null;
    if (!mime) throw new InputError('That file is not a JPEG, PNG or WebP photo.');
    run('INSERT INTO photos VALUES (?, ?, ?) ON CONFLICT (month) DO UPDATE SET mime = excluded.mime, data = excluded.data', m, mime, data);
  }
  const photo = (m) => get('SELECT mime, data FROM photos WHERE month = ?', m) || null;
  const hasPhoto = (m) => Boolean(get('SELECT 1 AS x FROM photos WHERE month = ?', m));
  const deletePhoto = (m) => run('DELETE FROM photos WHERE month = ?', m);

  // ---- Sessions and assistant keys: only hashes are stored
  const SESSION_MS = 60 * 86400000;
  function startSession(role) {
    const token = crypto.randomBytes(32).toString('base64url');
    run('DELETE FROM sessions WHERE expires < ?', now().getTime());
    run('INSERT INTO sessions VALUES (?, ?, ?)', sha256(token), role, now().getTime() + SESSION_MS);
    return { token, maxAge: SESSION_MS };
  }
  const sessionRole = (token) => (token ? get('SELECT role FROM sessions WHERE token_hash = ? AND expires > ?', sha256(token), now().getTime())?.role ?? null : null);
  const endSession = (token) => run('DELETE FROM sessions WHERE token_hash = ?', sha256(token || ''));
  const endSessions = (role) => run('DELETE FROM sessions WHERE role = ?', role);

  function addKey({ name, canWrite }) {
    const n = text(name, { field: 'Key name', max: 40, required: true });
    const key = `fb_${crypto.randomBytes(32).toString('base64url')}`;
    run('INSERT INTO agent_keys (name, can_write, key_hash, created_on) VALUES (?, ?, ?, ?)', n, canWrite ? 1 : 0, sha256(key), today());
    return key;
  }
  function keyFor(key) {
    const row = key ? get('SELECT * FROM agent_keys WHERE key_hash = ?', sha256(key)) : null;
    if (row && row.last_used !== today()) run('UPDATE agent_keys SET last_used = ? WHERE id = ?', today(), row.id);
    return row || null;
  }
  const keys = () => all('SELECT id, name, can_write, created_on, last_used FROM agent_keys ORDER BY id');
  const revokeKey = (id) => run('DELETE FROM agent_keys WHERE id = ?', Number(id) || 0);

  function setTimezone(tz) {
    if (!validZone(tz)) throw new InputError('Pick a timezone from the list, like America/Chicago.');
    setSetting('timezone', tz);
  }
  // A consistent copy, safe to take while the board is in use. Logins and
  // assistant keys are left out, so a lost backup can't open the board.
  function backup() {
    const tmp = path.join(os.tmpdir(), `family-board-${crypto.randomUUID()}.db`);
    try {
      db.prepare('VACUUM INTO ?').run(tmp);
      const copy = new DatabaseSync(tmp);
      copy.exec('DELETE FROM sessions; DELETE FROM agent_keys; PRAGMA journal_mode = DELETE; VACUUM;');
      copy.close();
      return fs.readFileSync(tmp);
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  return {
    setting, setSetting, setTimezone, today, zone, tx, people, lists, addPerson, addList, removePerson, removeList,
    task, addTask, updateTask, completeTask, reopenTask, deleteTask, openTasks, doneTasks, points,
    addEvent, deleteEvent, eventsBetween, month, setPhoto, photo, hasPhoto, deletePhoto,
    startSession, sessionRole, endSession, endSessions, addKey, keyFor, keys, revokeKey, backup, close: () => db.close(),
  };
}
