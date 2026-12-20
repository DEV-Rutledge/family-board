// Uses the board in a real browser at phone and computer size.
// Run: npx playwright install chromium, then npm run e2e. Screenshots go to e2e/out/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { fillDemo } from '../src/demo.mjs';

const out = new URL('./out/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
const serve = async (store, opts) => {
  const server = createApp(store, opts).listen(0, '127.0.0.1');
  await new Promise((r) => { server.once('listening', r); });
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => { server.close(); server.closeAllConnections(); store.close(); } };
};

// Measured in the page: sideways scroll, small tap targets and weak text contrast.
function audit() {
  const problems = [];
  if (document.documentElement.scrollWidth > window.innerWidth) problems.push(`scrolls sideways (${document.documentElement.scrollWidth}px)`);
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden'; };
  for (const el of document.querySelectorAll('button, .btn, nav a, select, input:not([type=checkbox]):not([type=file]), summary')) {
    if (!shown(el)) continue;
    const h = el.getBoundingClientRect().height;
    if (h < 43.5) problems.push(`small target ${Math.round(h)}px: ${(el.textContent || el.name).trim().slice(0, 30)}`);
  }
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((x) => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((t, x, i) => t + x * [0.2126, 0.7152, 0.0722][i], 0);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (!walker.currentNode.textContent.trim() || !shown(el) || el.closest('.photo, .skip, option, script, noscript')) continue;
    const style = getComputedStyle(el);
    if (parseFloat(style.fontSize) < 1) continue;
    let bg = el;
    while (bg && (rgb(getComputedStyle(bg).backgroundColor)[3] ?? 1) === 0) bg = bg.parentElement;
    const [a, b] = [lum(rgb(style.color)), lum(rgb(bg ? getComputedStyle(bg).backgroundColor : 'rgb(255,255,255)'))];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 4.5) problems.push(`contrast ${ratio.toFixed(2)}: ${walker.currentNode.textContent.trim().slice(0, 30)}`);
  }
  return [...new Set(problems)];
}

const browser = await chromium.launch();
const problems = [];
try {
  for (const [label, width, height] of [['phone', 390, 844], ['computer', 1280, 860]]) {
    const store = openStore(':memory:');
    await fillDemo(store);
    const app = await serve(store);
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`${label} console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${label} error: ${e.message}`));
    page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith(app.url)) problems.push(`${label} outside request: ${r.url()}`); });
    const look = async (name) => {
      for (const p of await page.evaluate(audit)) problems.push(`${label} ${name}: ${p}`);
      await page.screenshot({ path: new URL(`${name}-${width}.png`, out).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage: true });
    };

    await page.goto(app.url);
    await look('login');
    await page.getByLabel('Password').fill('parent-demo');
    await page.getByRole('button', { name: 'Open the board' }).click();
    await page.getByRole('heading', { name: 'Home' }).waitFor();
    await look('board');

    // Add a task, finish it, undo it.
    await page.getByText('Add a task').click();
    await page.getByLabel('Task', { exact: true }).fill('Wash the truck');
    await page.locator('form.grid2 select[name=person]').selectOption({ label: 'Nico' });
    await page.getByText('Points, turns and notes').click();
    await look('add-task');
    await page.getByRole('button', { name: 'Add it' }).click();
    await page.getByRole('link', { name: 'Wash the truck', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Done: Wash the truck' }).click();
    await page.getByText('Done!').waitFor();
    assert.equal(await page.getByRole('link', { name: 'Wash the truck', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('link', { name: 'Wash the truck', exact: true }).waitFor();

    // A task with points and nobody assigned asks who did it.
    await page.getByRole('link', { name: /Done: Grocery run/ }).click();
    await page.getByLabel('Who did it?').selectOption({ label: 'Casey' });
    await look('task');
    await page.getByRole('button', { name: 'Mark it done' }).click();
    await page.getByRole('link', { name: 'Points' }).click();
    assert.match(await page.locator('.points li', { hasText: 'Casey' }).textContent(), /10/);
    await look('points');

    // Filter by person (needs the small script).
    await page.getByRole('link', { name: 'Board' }).click();
    await page.getByLabel('Show').selectOption({ label: 'June' });
    await page.waitForURL(/who=/);
    assert.equal(await page.getByRole('link', { name: 'Clean the gutters', exact: true }).count(), 0);

    // Calendar: add an event and a photo, then flip a month.
    await page.getByRole('link', { name: 'Calendar' }).click();
    await page.getByLabel('What').fill('Piano lesson');
    await page.getByRole('button', { name: 'Add it' }).click();
    await page.locator('.agenda').getByText('Piano lesson').waitFor();
    const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1000; const g = c.getContext('2d'); const f = g.createLinearGradient(0, 0, 0, 1000); f.addColorStop(0, '#8fc8ff'); f.addColorStop(0.6, '#f7d9a8'); f.addColorStop(0.61, '#5f9b5c'); f.addColorStop(1, '#2f6b3f'); g.fillStyle = f; g.fillRect(0, 0, 2400, 1000); return c.toDataURL('image/png').split(',')[1]; });
    await page.locator('[data-photo] input').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.locator('.photo img').waitFor();
    assert.equal(await page.locator('.photo img').evaluate((i) => i.decode().then(() => i.naturalWidth)), 1800, 'photo is shrunk before upload');
    await look('calendar');
    await page.getByRole('link', { name: 'Next month' }).click();
    await page.getByRole('link', { name: 'Done' }).click();
    await look('archive');

    // Make an assistant key.
    await page.getByRole('link', { name: 'Settings' }).click();
    await look('settings');
    await page.getByPlaceholder('Claude on my laptop').fill('Claude');
    await page.getByRole('button', { name: 'Make a key' }).click();
    assert.match(await page.locator('.newkey').textContent(), /fb_[\w-]{43}/);
    assert.deepEqual(await page.evaluate(audit), []);
    app.stop();

    // First run.
    const fresh = await serve(openStore(':memory:'), { setupCode: 'abcd1234' });
    const p2 = await (await browser.newContext({ viewport: { width, height } })).newPage();
    await p2.goto(fresh.url);
    for (const x of await p2.evaluate(audit)) problems.push(`${label} setup: ${x}`);
    await p2.screenshot({ path: new URL(`setup-${width}.png`, out).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage: true });
    await p2.getByLabel('Setup code').fill('abcd1234');
    await p2.getByLabel('Family name').fill('The Maples');
    await p2.getByLabel(/People/).fill('Robin, June');
    await p2.getByLabel(/Family password/).fill('family-pass');
    await p2.getByLabel(/Parent password/).fill('parent-pass');
    await p2.getByRole('button', { name: 'Create the board' }).click();
    await p2.getByText('Your board is ready').waitFor();
    fresh.stop();
    console.log(`${label} (${width}px): flow finished`);
  }
} finally { await browser.close(); }
if (problems.length) { console.error(`\n${problems.length} problem(s):\n- ${[...new Set(problems)].join('\n- ')}`); process.exit(1); }
console.log('No console errors, outside requests, sideways scroll, small targets or weak contrast.');
