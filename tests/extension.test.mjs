// The Claude Desktop extension: unpack it, start it the way Claude Desktop
// would, and use the board through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { fillDemo } from '../src/demo.mjs';
import { buildExtension } from '../src/extension.mjs';

function unpack(zip) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-ext-'));
  const file = path.join(dir, 'x.zip');
  fs.writeFileSync(file, zip);
  // Windows ships a tar that reads zips; Linux and macOS have unzip.
  if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', file, '-C', dir]);
  else execFileSync('unzip', ['-q', file, '-d', dir]);
  return dir;
}

test('the extension unpacks, asks for a key instead of containing one, and works', async () => {
  const store = openStore(':memory:');
  await fillDemo(store, 'UTC');
  const server = createApp(store).listen(0, '127.0.0.1');
  await new Promise((r) => { server.once('listening', r); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const key = store.addKey({ name: 'Desktop', canWrite: true });
  const dir = unpack(buildExtension(url));
  const connect = async (env) => {
    const client = new Client({ name: 'desktop', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(dir, 'server', 'bridge.mjs')], env, stderr: 'ignore' }));
    return client;
  };
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.user_config.url.default, url);
    assert.equal(manifest.user_config.key.sensitive, true);
    assert.equal(manifest.user_config.key.default, undefined);

    const client = await connect({ FAMILY_BOARD_URL: url, FAMILY_BOARD_KEY: key });
    assert.equal((await client.listTools()).tools.length, 8);
    await Promise.all(['Buy stamps', 'Call the vet'].map((title) => client.callTool({ name: 'add_task', arguments: { title } })));
    assert.equal(store.openTasks().filter((t) => t.added_by === 'assistant: Desktop').length, 2);
    await client.close();

    await assert.rejects(connect({ FAMILY_BOARD_URL: url, FAMILY_BOARD_KEY: 'fb_wrong' }), /refused the key/);
    await assert.rejects(connect({ FAMILY_BOARD_URL: 'http://127.0.0.1:1', FAMILY_BOARD_KEY: key }), /Can't reach Family Board/);
  } finally {
    server.close(); server.closeAllConnections(); store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
