// Server-rendered pages. `html` escapes every value unless it came from `html`.
import { REPEATS, EVENT_REPEATS, COLORS, shiftMonth, addDays } from './rules.mjs';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const put = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(put).join('') : v === null || v === undefined || v === false ? '' : esc(v));
export const html = (parts, ...values) => new Safe(parts.reduce((out, p, i) => out + p + (i < values.length ? put(values[i]) : ''), ''));

const fmt = (ymd, opts) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
const longDay = (d) => fmt(d, { weekday: 'long', month: 'long', day: 'numeric' });
const clock = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`; };
function dueLabel(due, today) {
  if (due === today) return 'Today';
  if (due === addDays(today, 1)) return 'Tomorrow';
  if (due === addDays(today, -1)) return 'Yesterday';
  return fmt(due, { weekday: 'short', month: 'short', day: 'numeric' });
}
const options = (rows, selected, blank) => html`${blank !== undefined && html`<option value="">${blank}</option>`}${rows.map(([v, label]) => html`<option value="${v}"${String(v) === String(selected ?? '') ? new Safe(' selected') : ''}>${label}</option>`)}`;
const byId = (rows) => rows.map((r) => [r.id, r.name]);
const when = (test, attr) => (test ? new Safe(` ${attr}`) : '');

const NAV = [['/', 'Board'], ['/calendar', 'Calendar'], ['/points', 'Points'], ['/archive', 'Done']];

export function page({ title, body, ctx = {}, bare = false }) {
  const nav = [...NAV, ...(ctx.role === 'parent' ? [['/settings', 'Settings']] : [])];
  return `<!doctype html>\n${html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ${ctx.family || 'Family Board'}</title><meta name="robots" content="noindex"><meta name="theme-color" content="#232326">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/static/style.css"><script src="/static/app.js" defer></script></head>
<body class="${bare ? 'bare' : ''}"><a class="skip" href="#main">Skip to content</a>
${!bare && html`<header class="top"><div class="wrap bar"><a class="brand" href="/">${ctx.family}</a>
<nav aria-label="Pages">${nav.map(([href, label]) => html`<a href="${href}"${when(ctx.path === href, 'aria-current="page"')}>${label}</a>`)}</nav>
<form method="post" action="/logout"><button class="quiet">Log out</button></form></div></header>`}
<main id="main" class="wrap">${ctx.err && html`<p class="flash bad" role="alert">${ctx.err}</p>`}${ctx.msg && html`<p class="flash" role="status">${ctx.msg}${ctx.undo && html` <form method="post" action="/tasks/${ctx.undo}/reopen" class="inline"><button class="link">Undo</button></form>`}</p>`}
${body}</main></body></html>`}`;
}

// ---- First run and login
export const setupPage = (v, zones) => html`<section class="card narrow"><h1>Set up your board</h1>
<p>Type the setup code from the window where you started Family Board. It proves this is your computer.</p>
<form method="post" action="/setup" class="stack">
<label>Setup code<input name="code" required autocomplete="off" value="${v.code}"></label>
<label>Family name<input name="family" required maxlength="40" placeholder="The Garcias" value="${v.family}"></label>
<label>People, separated by commas<input name="people" required placeholder="Robin, Casey, June" value="${v.people}"></label>
<label>Timezone<select name="timezone">${options(zones.map((z) => [z, z.replaceAll('_', ' ')]), v.timezone)}</select></label>
<label>Family password<input type="password" name="password" required minlength="8" autocomplete="new-password"><small>For everyone. Opens the board.</small></label>
<label>Parent password<input type="password" name="parent" required minlength="8" autocomplete="new-password"><small>For grown-ups. Also opens Settings, backups and deleting.</small></label>
<button class="primary">Create the board</button></form></section>`;

export const loginPage = (next) => html`<section class="card narrow"><h1>Family Board</h1><form method="post" action="/login" class="stack">
<input type="hidden" name="next" value="${next}"><label>Password<input type="password" name="password" required autofocus autocomplete="current-password"></label>
<button class="primary">Open the board</button><small>Use the family password, or the parent password for settings.</small></form></section>`;

// ---- Board
function taskFields(s, t = {}) {
  const turns = t.rotation ? JSON.parse(t.rotation) : [];
  return html`<label class="wide">Task<input name="title" required maxlength="200" value="${t.title}" placeholder="Take out the trash"></label>
<label>List<select name="list">${options(byId(s.lists), t.list_id)}</select></label>
<label>Who<select name="person">${options(byId(s.people), t.person_id, 'Anyone')}</select></label>
<label>Due<input type="date" name="due" value="${t.due}"></label>
<label>Repeats<select name="repeat">${options(Object.entries(REPEATS), t.repeat, 'Just once')}</select></label>
<details class="wide"${when(t.notes || t.points || turns.length || t.high, 'open')}><summary>Points, turns and notes</summary><div class="grid2">
<label>Points<input type="number" name="points" min="0" max="100" inputmode="numeric" value="${t.points || ''}"></label>
<label class="check"><input type="checkbox" name="high" value="1"${when(t.high, 'checked')}> Important</label>
<fieldset class="wide"><legend>Take turns (for repeating tasks)</legend>${s.people.map((p) => html`<label class="check"><input type="checkbox" name="rotation" value="${p.id}"${when(turns.includes(p.id), 'checked')}> ${p.name}</label>`)}</fieldset>
<label class="wide">Notes<textarea name="notes" maxlength="2000" rows="3">${t.notes}</textarea></label></div></details>`;
}

const taskCard = (t, s) => html`<li class="task${t.due && t.due < s.today ? ' over' : t.due === s.today ? ' today' : ''}">
<div><a class="t" href="/tasks/${t.id}">${t.title}</a>${t.notes && html`<p class="notes">${t.notes}</p>`}
<p class="meta">${t.due && html`<span class="chip due">${t.due < s.today && 'Overdue: '}${dueLabel(t.due, s.today)}</span>`}${t.high ? html`<span class="chip high">Important</span>` : ''}${t.person && html`<span class="chip c-${t.person_color}">${t.person}</span>`}${t.repeat && html`<span class="chip">${REPEATS[t.repeat]}</span>`}${t.points ? html`<span class="chip">${t.points} pts</span>` : ''}</p></div>
${t.person_id || !t.points
    ? html`<form method="post" action="/tasks/${t.id}/done"><button class="done" aria-label="Done: ${t.title}">✓</button></form>`
    : html`<a class="done" href="/tasks/${t.id}#finish" aria-label="Done: ${t.title} (choose who did it)">✓</a>`}</li>`;

export function boardPage(s) {
  return html`<div class="head"><h1>${longDay(s.today)}</h1>
<form method="get" action="/" class="filter"><label>Show<select name="who" data-autosubmit>${options(byId(s.people), s.who, 'Everyone')}</select></label><noscript><button>Show</button></noscript></form></div>
<details class="card add"${when(s.open, 'open')}><summary class="primary">Add a task</summary><form method="post" action="/tasks" class="grid2">${taskFields(s)}<button class="primary wide">Add it</button></form></details>
<div class="lists">${s.lists.map((l) => {
    const rows = s.tasks.filter((t) => t.list_id === l.id);
    return html`<section class="list l-${l.color}"><h2>${l.name} <span class="count">${rows.length}</span></h2>${rows.length ? html`<ul>${rows.map((t) => taskCard(t, s))}</ul>` : html`<p class="empty">Nothing here. Nice.</p>`}</section>`;
  })}</div>`;
}

export function taskPage(s, t) {
  if (t.done_on) {
    return html`<section class="card narrow"><h1>${t.title}</h1><p>Done ${longDay(t.done_on)}${t.done_by_name && ` by ${t.done_by_name}`}.</p>${t.done_note && html`<p class="notes">${t.done_note}</p>`}
<form method="post" action="/tasks/${t.id}/reopen"><button>Put it back on the board</button></form></section>`;
  }
  return html`<section class="card narrow" id="finish"><h1>${t.title}</h1><form method="post" action="/tasks/${t.id}/done" class="stack">
<label>Who did it?<select name="by"${when(t.points, 'required')}>${options(byId(s.people), t.person_id, 'Choose a person')}</select></label>
<label>Note (optional)<input name="note" maxlength="500" placeholder="Used the last trash bag"></label><button class="primary">Mark it done</button></form></section>
<section class="card narrow"><h2>Change it</h2><form method="post" action="/tasks/${t.id}" class="grid2">${taskFields(s, t)}<button class="primary wide">Save changes</button></form>
${s.role === 'parent' && html`<form method="post" action="/tasks/${t.id}/delete" data-confirm="Delete this task for good?"><button class="danger">Delete</button></form>`}</section>`;
}

// ---- Calendar, points, done
export function calendarPage(s) {
  const name = fmt(`${s.month}-01`, { month: 'long' });
  const busy = s.days.filter((d) => d.inMonth && (d.events.length || d.tasks.length));
  const item = (d, withTools) => html`${d.events.map((e) => html`<li class="ev"><span>${e.time && html`<b>${clock(e.time)}</b> `}${e.title}</span>${withTools && s.role === 'parent' && html`<form method="post" action="/events/${e.id}/delete" class="inline" data-confirm="Remove this event${e.repeat ? ' and all its repeats' : ''}?"><button class="link" aria-label="Remove ${e.title}">Remove</button></form>`}</li>`)}${d.tasks.map((t) => html`<li class="due-item"><a href="/tasks/${t.id}">${t.title}</a></li>`)}`;
  return html`<section class="cal"><div class="photo m${Number(s.month.slice(5))}">${s.hasPhoto && html`<img src="/photo/${s.month}" alt="Family photo for ${name}">`}
<h1>${name} <span>${s.month.slice(0, 4)}</span></h1>
<div class="photo-tools"><label class="btn" data-photo="${s.month}"><input type="file" accept="image/*">${s.hasPhoto ? 'Change photo' : 'Add a photo'}</label>${s.hasPhoto && html`<form method="post" action="/photo/${s.month}/delete"><button>Remove</button></form>`}</div></div>
<div class="monthbar"><a class="btn" href="/calendar?month=${shiftMonth(s.month, -1)}" aria-label="Previous month">←</a><a class="btn" href="/calendar">This month</a><a class="btn" href="/calendar?month=${shiftMonth(s.month, 1)}" aria-label="Next month">→</a></div>
<div class="gridwrap"><table><thead><tr>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => html`<th scope="col">${d}</th>`)}</tr></thead><tbody>
${Array.from({ length: s.days.length / 7 }, (_, w) => html`<tr>${s.days.slice(w * 7, w * 7 + 7).map((d) => html`<td class="${d.inMonth ? '' : 'out'}${d.day === s.today ? ' now' : ''}"><span class="num">${Number(d.day.slice(8))}</span><ul>${item(d)}</ul></td>`)}</tr>`)}</tbody></table></div></section>
<div class="cols"><section class="card"><h2>In ${name}</h2>${busy.length ? html`<dl class="agenda">${busy.map((d) => html`<dt>${fmt(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}</dt><dd><ul>${item(d, true)}</ul></dd>`)}</dl>` : html`<p class="empty">Nothing planned yet.</p>`}</section>
<section class="card"><h2>Add an event</h2><form method="post" action="/events" class="stack"><label>What<input name="title" required maxlength="120" placeholder="Dentist"></label>
<label>Day<input type="date" name="day" required value="${s.today.startsWith(s.month) ? s.today : `${s.month}-01`}"></label><label>Time (optional)<input type="time" name="time"></label>
<label>Repeats<select name="repeat">${options(Object.entries(EVENT_REPEATS), '', 'Just once')}</select></label><button class="primary">Add it</button></form></section></div>`;
}

export function pointsPage(rows) {
  const best = Math.max(1, ...rows.map((r) => r.week));
  return html`<div class="head"><h1>Chore points</h1><p>The week starts fresh every Monday.</p></div><section class="card"><ul class="points">${rows.map((r) => html`<li><span class="chip c-${r.color}">${r.name}</span>
<meter min="0" max="${best}" value="${r.week}" aria-label="${r.name} this week">${r.week}</meter><strong>${r.week}</strong><small>${r.done_week} done this week · ${r.total} points all time</small></li>`)}</ul></section>`;
}

export const archivePage = (rows, q) => html`<div class="head"><h1>Done</h1><form method="get" action="/archive" class="filter"><label>Search<input type="search" name="q" value="${q}" placeholder="furnace filter"></label><button>Search</button></form></div>
<section class="card">${rows.length ? html`<ul class="archive">${rows.map((t) => html`<li><div><a class="t" href="/tasks/${t.id}">${t.title}</a>${t.done_note && html`<p class="notes">${t.done_note}</p>`}<small>${fmt(t.done_on, { month: 'short', day: 'numeric', year: 'numeric' })}${t.done_by_name && ` · ${t.done_by_name}`} · ${t.list}${t.done_via !== 'board' && ` · ${t.done_via}`}</small></div>
<form method="post" action="/tasks/${t.id}/reopen"><button aria-label="Reopen ${t.title}">Reopen</button></form></li>`)}</ul>` : html`<p class="empty">${q ? 'No finished task matches that.' : 'Finished tasks land here.'}</p>`}</section>`;

// ---- Settings (parents)
const named = (kind, rows) => html`<ul class="rows">${rows.map((r) => html`<li><span class="chip c-${r.color}">${r.name}</span><form method="post" action="/settings/${kind}/${r.id}/delete" data-confirm="Remove ${r.name}?"><button class="danger" aria-label="Remove ${r.name}">Remove</button></form></li>`)}</ul>
<form method="post" action="/settings/${kind}" class="line"><label>Name<input name="name" required maxlength="40"></label><label>Color<select name="color">${options(COLORS.map((c) => [c, c[0].toUpperCase() + c.slice(1)]))}</select></label><button>Add</button></form>`;

export const settingsPage = (s) => html`<h1>Settings</h1><div class="cols">
<section class="card"><h2>People</h2>${named('people', s.people)}</section><section class="card"><h2>Lists</h2>${named('lists', s.lists)}</section>
<section class="card wide"><h2>AI assistants</h2><p>Connect the AI you already use. Give each assistant its own key. It can never delete anything, open Settings or download a backup.</p>
${s.newKey && html`<div class="newkey" role="status"><p><strong>Copy this key now.</strong> It won't be shown again.</p><code>${s.newKey}</code><p><strong>Claude Desktop:</strong> download the extension, double-click it, choose Install, and paste the key.</p><div><a class="btn" href="/settings/family-board.mcpb">Download for Claude Desktop</a></div><p><strong>Claude Code:</strong> run this.</p><code>claude mcp add --transport http family-board ${s.origin}/mcp --header "Authorization: Bearer ${s.newKey}"</code><p><strong>Other AI tools:</strong> add an MCP server at ${s.origin}/mcp and send the key as a Bearer token.</p></div>`}
${s.keys.length ? html`<ul class="rows">${s.keys.map((k) => html`<li><span><strong>${k.name}</strong> <small>${k.can_write ? 'Can add and finish tasks' : 'Can only look'} · ${k.last_used ? `last used ${k.last_used}` : 'not used yet'}</small></span><form method="post" action="/settings/keys/${k.id}/delete" data-confirm="Turn off this key?"><button class="danger" aria-label="Turn off ${k.name}">Turn off</button></form></li>`)}</ul>` : ''}
<form method="post" action="/settings/keys" class="line"><label>Name<input name="name" required maxlength="40" placeholder="Claude on my laptop"></label><label>It can<select name="access"><option value="read">Only look</option><option value="write">Add and finish tasks</option></select></label><button>Make a key</button></form></section>
<section class="card"><h2>Family</h2><form method="post" action="/settings/family" class="stack"><label>Family name<input name="family" required maxlength="40" value="${s.family}"></label><label>Timezone<select name="timezone">${options(s.zones.map((z) => [z, z.replaceAll('_', ' ')]), s.zone)}</select></label><button>Save</button></form></section>
<section class="card"><h2>Passwords</h2><form method="post" action="/settings/password" class="stack"><label>Change the<select name="which"><option value="family">Family password</option><option value="parent">Parent password</option></select></label><label>Your parent password now<input type="password" name="current" required autocomplete="current-password"></label><label>New password<input type="password" name="password" required minlength="8" autocomplete="new-password"></label><button>Change it</button><small>Everyone using the old one is logged out.</small></form></section>
<section class="card"><h2>Backup</h2><p>One file with your tasks, calendar and photos. Keep it somewhere private.</p><a class="btn" href="/settings/backup">Download a backup</a></section></div>`;

export const messagePage = (title, text) => html`<section class="card narrow"><h1>${title}</h1><p>${text}</p><a class="btn" href="/">Back to the board</a></section>`;
