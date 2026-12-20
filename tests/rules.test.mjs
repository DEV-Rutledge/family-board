import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextDue, addMonths, isDate, todayIn, weekStart, text } from '../src/rules.mjs';
import { openStore } from '../src/store.mjs';
import { createThrottle, hashPassword, checkPassword } from '../src/auth.mjs';

// Wednesday, January 13, 2027, noon in Chicago.
const at = (iso = '2027-01-13T18:00:00Z') => { const clock = { now: new Date(iso) }; return clock; };
function board(clock = at()) {
  const s = openStore(':memory:', { now: () => clock.now });
  s.setTimezone('America/Chicago');
  for (const name of ['Robin', 'June', 'Nico']) s.addPerson({ name });
  for (const name of ['Home', 'School']) s.addList({ name });
  return s;
}

test('dates: real dates only, and the family timezone decides what "today" is', () => {
  assert.ok(isDate('2028-02-29'));
  for (const bad of ['2027-02-29', '2027-13-01', '2027-1-1', '', null, '2027-01-01x']) assert.equal(isDate(bad), false, String(bad));
  const lateEvening = new Date('2027-01-14T03:30:00Z');
  assert.equal(todayIn('America/Chicago', lateEvening), '2027-01-13');
  assert.equal(todayIn('UTC', lateEvening), '2027-01-14');
  assert.equal(weekStart('2027-01-17'), '2027-01-11', 'Sunday belongs to the week that began Monday');
});

test('repeats: every rule, month ends, leap days and missed rounds', () => {
  const t = '2027-01-13';
  assert.equal(nextDue(t, 'daily', t), '2027-01-14');
  assert.equal(nextDue('2027-01-15', 'weekdays', t), '2027-01-18', 'Friday goes to Monday');
  assert.equal(nextDue(t, 'weekly', t), '2027-01-20');
  assert.equal(nextDue(t, 'biweekly', t), '2027-01-27');
  assert.equal(nextDue('2027-01-31', 'monthly', t, 31), '2027-02-28');
  assert.equal(nextDue('2027-02-28', 'monthly', t, 31), '2027-03-31', 'comes back to the 31st');
  assert.equal(nextDue('2028-02-29', 'yearly', t, 29), '2029-02-28');
  assert.equal(nextDue('2026-12-01', 'daily', t), t, 'a missed daily chore comes back once, today');
  assert.equal(addMonths('2027-12-15', 1), '2028-01-15');
});

test('a repeating chore takes turns, and undo removes the round it made', () => {
  const s = board();
  const first = s.addTask({ title: 'Trash', person: 'June', due: '2027-01-13', repeat: 'weekly', rotation: ['June', 'Nico'], points: 5 });
  const r = s.completeTask(first.id);
  assert.equal(r.task.done_by_name, 'June');
  assert.equal(r.next.person, 'Nico');
  assert.equal(r.next.due, '2027-01-20');
  assert.equal(s.completeTask(first.id).already, true, 'a double tap does nothing');
  assert.equal(s.openTasks().length, 1);
  s.reopenTask(first.id);
  assert.deepEqual(s.openTasks().map((t) => t.id), [first.id]);
  const second = s.completeTask(s.completeTask(first.id).next.id);
  assert.equal(second.next.person, 'June');
  assert.throws(() => s.reopenTask(first.id), /already done/);
});

test('a monthly chore on the 31st stays on the 31st through February, even after an edit', () => {
  const clock = at('2027-01-31T18:00:00Z');
  const s = board(clock);
  const feb = s.completeTask(s.addTask({ title: 'Filter', due: '2027-01-31', repeat: 'monthly' }).id).next;
  assert.equal(feb.due, '2027-02-28');
  s.updateTask(feb.id, { title: 'Furnace filter' });
  clock.now = new Date('2027-02-28T18:00:00Z');
  assert.equal(s.completeTask(feb.id).next.due, '2027-03-31');
});

test('points: go to who did it, and the week starts Monday', () => {
  const clock = at('2027-01-10T18:00:00Z');
  const s = board(clock);
  s.completeTask(s.addTask({ title: 'Dishes', points: 4 }).id, { by: 'June' });
  clock.now = new Date('2027-01-11T18:00:00Z');
  s.completeTask(s.addTask({ title: 'Dishes', points: 3, person: 'Nico' }).id, { by: 'June' });
  const june = s.points().find((p) => p.name === 'June');
  assert.deepEqual([june.week, june.total, june.done_week], [3, 7, 1]);
});

test('bad input is refused with a plain message', () => {
  const s = board();
  for (const [input, re] of [
    [{ title: '  ' }, /can't be empty/], [{ title: 'x'.repeat(201) }, /too long/], [{ title: 'a', due: '2027-02-30' }, /real date/],
    [{ title: 'a', person: 'Nobody' }, /No person called/], [{ title: 'a', list: '99' }, /No list called/], [{ title: 'a', repeat: 'hourly' }, /Repeat must/],
    [{ title: 'a', points: '-5' }, /whole number/], [{ title: 'a', points: '1.5' }, /whole number/],
    [{ title: 'a', repeat: 'daily', rotation: ['June'] }, /two people/], [{ title: 'a', rotation: ['June', 'Nico'] }, /repeats/],
  ]) assert.throws(() => s.addTask(input), re, JSON.stringify(input));
  assert.equal(s.openTasks().length, 0);
  assert.equal(text('a\u0000b\u001bc', { field: 'x', max: 9 }), 'abc');
});

test('removing a person keeps their history and unassigns open tasks', () => {
  const s = board();
  const nico = s.people().find((p) => p.name === 'Nico').id;
  const done = s.addTask({ title: 'Old', person: 'Nico' });
  s.completeTask(done.id);
  const open = s.addTask({ title: 'Trash', person: 'Nico', repeat: 'daily', rotation: ['June', 'Nico'] });
  s.removePerson(nico);
  assert.equal(s.task(done.id).done_by_name, 'Nico');
  assert.equal(s.task(open.id).person, null);
  assert.equal(s.task(open.id).rotation, null);
  s.addPerson({ name: 'nico' });
  assert.equal(s.people().filter((p) => p.name === 'Nico').length, 1, 'adding them again restores them');
});

test('calendar: weekly and yearly events repeat, and never before they start', () => {
  const s = board();
  s.addEvent({ title: 'Dinner', day: '2027-01-10', time: '17:30', repeat: 'weekly' });
  s.addEvent({ title: 'Birthday', day: '2024-02-29', repeat: 'yearly' });
  const jan = s.month('2027-01').flatMap((d) => d.events.map((e) => e.day));
  assert.deepEqual(jan, ['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31']);
  assert.ok(s.month('2027-02').find((d) => d.day === '2027-02-28').events.some((e) => e.title === 'Birthday'));
  assert.ok(s.month('2028-02').find((d) => d.day === '2028-02-29').events.some((e) => e.title === 'Birthday'));
  assert.equal(s.month('2026-12').flatMap((d) => d.events).length, 0);
  assert.throws(() => s.addEvent({ title: 'x', day: '2027-01-01', time: '25:00' }), /17:30/);
});

test('search treats % and _ as plain characters', () => {
  const s = board();
  s.completeTask(s.addTask({ title: 'Paint 100%' }).id);
  s.completeTask(s.addTask({ title: 'Paint 100 chairs' }).id);
  assert.deepEqual(s.doneTasks({ q: '100%' }).map((t) => t.title), ['Paint 100%']);
});

test('passwords are salted and slow-hashed; short ones are refused', async () => {
  const [a, b] = [await hashPassword('correct horse'), await hashPassword('correct horse')];
  assert.notEqual(a, b);
  assert.ok(await checkPassword('correct horse', a));
  assert.equal(await checkPassword('wrong horse', a), false);
  assert.equal(await checkPassword(undefined, a), false);
  await assert.rejects(hashPassword('short'), /at least 8/);
});

test('throttle: blocks after the limit and opens again later', () => {
  let t = 0;
  const g = createThrottle({ max: 3, windowMs: 100, now: () => t });
  assert.deepEqual([1, 2, 3, 4].map(() => g.take('a')), [true, true, true, false]);
  assert.ok(g.take('b'));
  t = 101;
  assert.ok(g.take('a'));
});
