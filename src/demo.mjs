// Made-up sample data for --demo, the browser tests and the screenshot.
import { hashPassword } from './auth.mjs';
import { addDays, weekStart } from './rules.mjs';

export async function fillDemo(store, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const [family, parent] = [await hashPassword('family-demo'), await hashPassword('parent-demo')];
  store.setTimezone(zone);
  store.setSetting('family', 'The Maple House');
  store.setSetting('family_password', family);
  store.setSetting('parent_password', parent);
  for (const [name, color] of [['Robin', 'purple'], ['Casey', 'blue'], ['June', 'amber'], ['Nico', 'mint']]) store.addPerson({ name, color });
  for (const [name, color] of [['Home', 'purple'], ['Errands', 'blue'], ['School', 'mint']]) store.addList({ name, color });

  const d = (n) => addDays(store.today(), n);
  const add = (title, list, person, due, more = {}) => store.addTask({ title, list, person, due, ...more });
  add('Clean the gutters', 'Home', 'Robin', d(-2), { high: true });
  add('Feed the chickens', 'Home', 'June', d(0), { repeat: 'daily', points: 3, rotation: ['June', 'Nico'] });
  add('Take out the trash', 'Home', 'Nico', d(1), { repeat: 'weekly', points: 5, rotation: ['June', 'Nico'] });
  add('Change the furnace filter', 'Home', null, d(12), { repeat: 'monthly', notes: 'Size 16x25x1. Spares are in the garage.' });
  add('Pick up the library books', 'Errands', 'Casey', d(0));
  add('Grocery run', 'Errands', null, d(2), { points: 10, notes: 'Milk, eggs, apples, dog food' });
  add('Sign the field trip form', 'School', 'Robin', d(1), { high: true });
  add('Spelling words', 'School', 'June', d(3), { points: 4 });
  for (const [title, person, points, note] of [
    ['Walk the dog', 'Nico', 6], ['Set the table', 'June', 4], ['Fix the gate latch', 'Robin', 8, 'Needed a longer screw'], ['Water the garden', 'Nico', 3],
  ]) store.completeTask(store.addTask({ title, person, points }).id, { by: person, note });

  store.addEvent({ title: 'Family dinner', day: addDays(weekStart(d(0)), -1), time: '17:30', repeat: 'weekly' });
  store.addEvent({ title: 'Dentist: June', day: d(4), time: '09:15' });
  store.addEvent({ title: "Casey's birthday", day: d(6), repeat: 'yearly' });
}
