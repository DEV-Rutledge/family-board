// Dates, repeat rules and input checks. Pure functions, no storage.

export class InputError extends Error {}

export const REPEATS = {
  daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week', biweekly: 'Every 2 weeks',
  monthly: 'Every month', yearly: 'Every year',
};
export const EVENT_REPEATS = { weekly: 'Every week', yearly: 'Every year' };
export const COLORS = ['purple', 'blue', 'mint', 'amber', 'rose', 'slate'];

export function validZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return Boolean(tz); } catch { return false; }
}

// The family's local date, whatever timezone the computer is in.
export function todayIn(tz, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

const utc = (ymd) => new Date(`${ymd}T12:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);

export function isDate(v) {
  if (typeof v !== 'string' || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const d = utc(v);
  return !Number.isNaN(d.getTime()) && iso(d) === v;
}
export const isMonth = (v) => typeof v === 'string' && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(v);

export function addDays(ymd, n) { const d = utc(ymd); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
export const weekday = (ymd) => utc(ymd).getUTCDay();
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// Moves by whole months and keeps the original day of the month where it exists
// (Jan 31 -> Feb 28 -> Mar 31, not Mar 28).
export function addMonths(ymd, n, anchorDay = Number(ymd.slice(8))) {
  const [y, m] = ymd.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const day = Math.min(anchorDay, daysInMonth(ny, nm));
  return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export const shiftMonth = (month, n) => addMonths(`${month}-01`, n).slice(0, 7);
export const weekStart = (ymd) => addDays(ymd, -((weekday(ymd) + 6) % 7)); // Monday

// The next due date after finishing a repeating task. Missed occurrences are
// skipped, so a chore forgotten for two weeks comes back once, not 14 times.
export function nextDue(due, repeat, today, anchorDay = Number(due.slice(8))) {
  const step = {
    daily: (d) => addDays(d, 1),
    weekdays: (d) => { let n = addDays(d, 1); while ([0, 6].includes(weekday(n))) n = addDays(n, 1); return n; },
    weekly: (d) => addDays(d, 7),
    biweekly: (d) => addDays(d, 14),
    monthly: (d) => addMonths(d, 1, anchorDay),
    yearly: (d) => addMonths(d, 12, anchorDay),
  }[repeat];
  if (!step) throw new InputError('Unknown repeat rule.');
  let next = step(due);
  while (next < today) next = step(next);
  return next;
}

export function text(value, { field, max, required = false }) {
  // Control characters (except tab and newline) have no business in a chore.
  const s = String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (!s) { if (required) throw new InputError(`${field} can't be empty.`); return null; }
  if (s.length > max) throw new InputError(`${field} is too long (${max} characters at most).`);
  return s;
}
export function date(value, field = 'Date', required = false) {
  const s = String(value ?? '').trim();
  if (!s) { if (required) throw new InputError(`${field} is needed.`); return null; }
  if (!isDate(s)) throw new InputError(`${field} must be a real date, like 2027-01-15.`);
  return s;
}
export function oneOf(value, allowed, field) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  if (!allowed.includes(s)) throw new InputError(`${field} must be one of: ${allowed.join(', ')}.`);
  return s;
}
export function whole(value, { field, min, max }) {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new InputError(`${field} must be a whole number from ${min} to ${max}.`);
  return n;
}
