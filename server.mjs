// Starts Family Board. Options:
//   --lan    let phones and tablets on your home network open it
//   --demo   a throwaway board with made-up sample data
import os from 'node:os';
import { openStore } from './src/store.mjs';
import { createApp } from './src/app.mjs';
import { fillDemo } from './src/demo.mjs';

const has = (flag) => process.argv.includes(flag);
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || (has('--lan') ? '0.0.0.0' : '127.0.0.1');
const store = openStore(has('--demo') ? ':memory:' : process.env.DB_PATH || 'data/family-board.db');
if (has('--demo')) await fillDemo(store);
const app = createApp(store, { trustProxy: process.env.TRUST_PROXY === '1' });

const server = app.listen(port, host, (err) => {
  if (err) {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is Family Board already running?` : err);
    process.exit(1);
  }
  console.log(`\nFamily Board is running.\n  On this computer: http://localhost:${port}`);
  if (host === '0.0.0.0') {
    for (const a of Object.values(os.networkInterfaces()).flat()) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  On your home wifi: http://${a.address}:${port}`);
    }
  }
  if (has('--demo')) console.log('\n  Demo passwords: family-demo (everyone), parent-demo (settings).\n  Nothing is saved when you stop it.');
  else if (!store.setting('parent_password')) console.log(`\n  Setup code: ${app.locals.setupCode}`);
  console.log('\nPress Ctrl+C to stop.\n');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { server.close(); server.closeAllConnections(); store.close(); process.exit(0); });
}
